import React, { act, useEffect } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { explorerMode } from '../../../test/explorer-config.js'
import { contextFooterHints } from '../../../ui/actions.js'
import { useGh } from '../../../hooks/useGh.js'
import { getPR, getRepoInfo, getPRDiffStats, getPRFilePatch, listPRCommentsPage } from '../../../executor.js'
import { firstActionKey } from '../../../config/actions.js'
import { sendInput } from '../../../test/input-bus.js'
import { cleanup, renderWithProviders, waitForExpectation } from '../../../test/test-helpers.jsx'
import { diffFilesPage, fakeFilePatch } from '../../../test/diff-fixtures.js'
import { useDiffState, resetExplorerMemory } from './state.js'
import { DiffView } from './render.jsx'
import { dispatchExplorerAction, explorerAvailable } from '../../../shell/explorerChords.js'
import { liveScope } from '../../../keyscope.js'
import { TREE_MIN, DIFF_MIN, SPLIT_MIN_COLUMNS, AUTO_OPEN_MIN_COLUMNS, explorerOpensByDefault, defaultTreeWidth, explorerLayout, treeTop } from './explorer-layout.js'

// `mountWidth` makes the very first render see this many columns: the diff decides to open at mount.
const mountWidth = vi.hoisted(() => ({ columns: null }))
vi.mock('ink', async () => {
  const actual = await vi.importActual('ink')
  const widened = new WeakMap()
  return {
    ...actual,
    useStdout: () => {
      const real = actual.useStdout()
      if (!mountWidth.columns) return real
      if (!widened.has(real.stdout)) widened.set(real.stdout, new Proxy(real.stdout, { get: (t, k) => (k === 'columns' && mountWidth.columns ? mountWidth.columns : Reflect.get(t, k)) }))
      return { ...real, stdout: widened.get(real.stdout) }
    },
    useInput: (await import('../../../test/input-bus.js')).mockUseInput(await import('react')),
  }
})
vi.mock('../../../config.js', async orig => (await import('../../../test/explorer-config.js')).withExplorerMode(await orig()))
vi.mock('../../../hooks/useGh.js', () => ({ useGh: vi.fn() }))
vi.mock('../../../executor.js', () => ({
  getPR: vi.fn(), getRepoInfo: vi.fn(), getPRDiffStats: vi.fn(), getPRDiff: vi.fn(), listPRFilesPage: vi.fn(), getPRFilePatch: vi.fn(),
  listPRCommentsPage: vi.fn(),
}))

const patch = path => `diff --git a/${path} b/${path}\n@@ -1 +1 @@\n-old line of ${path}\n+new line of ${path}`
const diffOf = paths => paths.map(patch).join('\n')
const PATHS = ['src/features/prs/a.js', 'src/features/prs/b.js', 'docs/guide.md', 'README.md']

let currentState
let diffText
function DiffSession(props) {
  const state = useDiffState(props)
  useEffect(() => { currentState = state })
  return <DiffView prNumber={props.prNumber} state={state} />
}

function setColumns(view, columns) {
  Object.defineProperty(view.stdout, 'columns', { value: columns, configurable: true })
}
async function resizeTo(view, columns) {
  setColumns(view, columns)
  await act(async () => { view.stdout.emit('resize') })
  await waitForExpectation(() => expect(currentState.columns).toBe(columns))
}

function mount(paths = PATHS, columns = 100) {
  diffText = diffOf(paths)
  getPRFilePatch.mockImplementation(fakeFilePatch(diffText))
  const view = renderWithProviders(<DiffSession repo="owner/repo" prNumber={42} onBack={() => {}} onViewComments={() => {}} />)
  if (columns !== 100) setColumns(view, columns)
  return view
}

const press = key => sendInput(firstActionKey(key))
const tab = () => sendInput('', { tab: true })

beforeEach(() => {
  vi.clearAllMocks()
  currentState = null
  explorerMode.value = 'closed'
  mountWidth.columns = null
  resetExplorerMemory()
  useGh.mockImplementation(fn => ({
    data: fn.name === 'listPRDiffFiles' ? diffFilesPage(diffText)
      : fn === getPR ? { title: 'Explorer', state: 'OPEN', headRefOid: 'a'.repeat(40) }
      : fn === getRepoInfo ? { viewerPermission: 'ADMIN' }
      : fn === getPRDiffStats ? { additions: 4, deletions: 4, changedFiles: 4 }
      : fn === listPRCommentsPage ? { comments: [], truncated: false } : null,
    loading: false, error: null, refetch: vi.fn(), mutate: vi.fn(),
  }))
})
afterEach(cleanup)

async function openExplorer(paths, columns) {
  const view = mount(paths, columns)
  await waitForExpectation(() => expect(currentState?.rows.length).toBeGreaterThan(0))
  if (!currentState.showTree) await press('diff.tree') // a remembered open state already shows it
  await waitForExpectation(() => expect(currentState.showTree).toBe(true))
  return view
}

describe('explorer layout (pure)', () => {
  it('starts at 26 cells at 80 columns and 42 at 120, and never squeezes either side', () => {
    expect(defaultTreeWidth(80)).toBe(26)
    expect(defaultTreeWidth(120)).toBe(42)
    expect(explorerLayout({ columns: 80, focus: 'tree', preferred: null })).toMatchObject({ split: true, treeWidth: 26, patchWidth: 53 })
    for (let columns = SPLIT_MIN_COLUMNS; columns <= 200; columns++) {
      for (const preferred of [null, 1, 20, 60, 500]) {
        const l = explorerLayout({ columns, focus: 'tree', preferred })
        expect(l.treeWidth).toBeGreaterThanOrEqual(TREE_MIN)
        expect(l.patchWidth).toBeGreaterThanOrEqual(DIFF_MIN)
        expect(l.treeWidth + 1 + l.patchWidth).toBe(columns)
      }
    }
  })

  it('shows only the focused side below 61 columns', () => {
    expect(explorerLayout({ columns: 60, focus: 'tree', preferred: 30 })).toEqual({ split: false, showTree: true, showPatch: false, treeWidth: 60, patchWidth: 0 })
    expect(explorerLayout({ columns: 60, focus: 'patch', preferred: 30 })).toEqual({ split: false, showTree: false, showPatch: true, treeWidth: 0, patchWidth: 60 })
    expect(explorerLayout({ columns: 61, focus: 'patch', preferred: 30 }).split).toBe(true)
  })

  it('keeps the cursor on screen and the previous top when it can', () => {
    expect(treeTop(5, 0, 10, 100)).toBe(0)
    expect(treeTop(12, 0, 10, 100)).toBe(3)
    expect(treeTop(4, 8, 10, 100)).toBe(4)
    expect(treeTop(99, 0, 10, 100)).toBe(90)
  })
})

describe('explorer split', () => {
  it('T toggles a persistent split, opens focused on the current file and is not a modal scope', async () => {
    const view = await openExplorer()
    expect(view.lastFrame()).toContain('Files 4')
    expect(view.lastFrame()).toContain('│')
    expect(currentState.explorerFocus).toBe('tree')
    // The tree opens on the file under the patch cursor (a.js is the second tree row).
    expect(currentState.treeCursor).toBe(1)
    expect(liveScope()).toBe('view')
    expect(explorerAvailable()).toBe(true)
    await press('diff.tree')
    await waitForExpectation(() => expect(currentState.showTree).toBe(false))
    expect(view.lastFrame()).not.toContain('Files 4')
    expect(explorerAvailable()).toBe(false)
    expect(currentState.explorerFocus).toBe('patch')
  })

  it('unregisters the chord handler when the diff unmounts', async () => {
    const view = await openExplorer()
    expect(explorerAvailable()).toBe(true)
    await act(async () => { view.unmount() })
    expect(explorerAvailable()).toBe(false)
  })

  it('Tab, Ctrl+W h and Ctrl+W l move focus; j/k scroll only the focused side', async () => {
    await openExplorer()
    const patchCursor = currentState.cursor
    await sendInput('j')
    expect(currentState.treeCursor).toBe(2)
    expect(currentState.cursor).toBe(patchCursor)
    await tab()
    expect(currentState.explorerFocus).toBe('patch')
    await sendInput('j')
    expect(currentState.cursor).toBe(patchCursor + 1)
    expect(currentState.treeCursor).toBe(2)
    await tab()
    expect(currentState.explorerFocus).toBe('tree')
    await act(async () => { dispatchExplorerAction('go.explorer-right') })
    expect(currentState.explorerFocus).toBe('patch')
    await act(async () => { dispatchExplorerAction('go.explorer-left') })
    expect(currentState.explorerFocus).toBe('tree')
  })

  it('Enter opens the file in the patch and keeps tree focus; Esc returns to the patch', async () => {
    await openExplorer()
    await sendInput('G')
    expect(currentState.treeCursor).toBe(currentState.treeTotal - 1)
    await sendInput('', { return: true })
    expect(currentState.rows[currentState.cursor].filename).toBe('README.md')
    expect(currentState.explorerFocus).toBe('tree')
    await sendInput('', { escape: true })
    expect(currentState.explorerFocus).toBe('patch')
    expect(currentState.showTree).toBe(true)
  })

  it('Ctrl+W < and > resize by 2 cells within the limits and the width is remembered', async () => {
    const view = await openExplorer()
    const start = currentState.layout.treeWidth
    expect(start).toBe(defaultTreeWidth(100))
    await act(async () => { dispatchExplorerAction('go.explorer-grow') })
    expect(currentState.layout.treeWidth).toBe(start + 2)
    await act(async () => { dispatchExplorerAction('go.explorer-shrink') })
    await act(async () => { dispatchExplorerAction('go.explorer-shrink') })
    expect(currentState.layout.treeWidth).toBe(start - 2)
    for (let i = 0; i < 40; i++) await act(async () => { dispatchExplorerAction('go.explorer-shrink') })
    expect(currentState.layout.treeWidth).toBe(TREE_MIN)
    expect(currentState.layout.patchWidth).toBe(100 - TREE_MIN - 1)
    for (let i = 0; i < 60; i++) await act(async () => { dispatchExplorerAction('go.explorer-grow') })
    expect(currentState.layout.patchWidth).toBe(DIFF_MIN)
    expect(currentState.layout.treeWidth).toBe(100 - DIFF_MIN - 1)
    // Close, reopen: the preferred width is restored, and a fresh diff of the same session sees it too.
    await act(async () => { dispatchExplorerAction('go.explorer-shrink') })
    const width = currentState.layout.treeWidth
    await press('diff.tree')
    await press('diff.tree')
    expect(currentState.layout.treeWidth).toBe(width)
    await act(async () => { view.unmount() })
    await openExplorer()
    expect(currentState.layout.treeWidth).toBe(width)
  })

  it('draws every line within the terminal width in the split', async () => {
    const view = await openExplorer(['a/very/long/directory/name/that/keeps/going/and/going/index.js', ...PATHS])
    for (const line of view.lastFrame().split('\n')) expect([...line].length).toBeLessThanOrEqual(100)
    expect(view.lastFrame()).toContain('…')
  })

  it('shows only the focused side below 61 columns and keeps focus and position across resizes', async () => {
    const view = await openExplorer(PATHS, 100)
    await sendInput('j')
    await sendInput('j')
    const cursor = currentState.treeCursor
    await resizeTo(view, 60)
    expect(currentState.layout).toMatchObject({ split: false, showTree: true, showPatch: false })
    expect(view.lastFrame()).toContain('Files 4')
    expect(view.lastFrame()).not.toContain('new line of')
    for (const line of view.lastFrame().split('\n')) expect([...line].length).toBeLessThanOrEqual(60)
    // Chord resize does nothing without a split.
    await act(async () => { dispatchExplorerAction('go.explorer-grow') })
    expect(currentState.layout.treeWidth).toBe(60)
    await tab()
    expect(currentState.layout).toMatchObject({ showTree: false, showPatch: true })
    expect(view.lastFrame()).not.toContain('Files 4')
    expect(view.lastFrame()).toContain('new line of')
    await tab()
    await resizeTo(view, 100)
    expect(currentState.layout.split).toBe(true)
    expect(currentState.explorerFocus).toBe('tree')
    expect(currentState.treeCursor).toBe(cursor)
    expect(currentState.layout.treeWidth).toBe(defaultTreeWidth(100))
  })

  it('folds with Space, h, l, z and Z and keeps the folds when the file list refreshes', async () => {
    await openExplorer()
    const full = currentState.treeTotal
    expect(full).toBe(6)
    await sendInput('G')
    await sendInput('z')
    // Everything folded: the folder rows and the root file remain.
    expect(currentState.treeTotal).toBe(3)
    await sendInput('Z')
    expect(currentState.treeTotal).toBe(full)
    await sendInput('g'); await sendInput('g')
    expect(currentState.treeCursor).toBe(0)
    await sendInput(' ')
    expect(currentState.treeTotal).toBe(full - 2)
    await sendInput('l')
    expect(currentState.treeTotal).toBe(full)
    await sendInput('h')
    expect(currentState.treeTotal).toBe(full - 2)
    await sendInput('j')
    await sendInput('h')
    expect(currentState.treeTotal).toBe(full - 3)
    // A refreshed list (a new file inside a folded folder) rebuilds the tree; the folds stay.
    diffText = diffOf([...PATHS, 'src/features/prs/c.js'])
    await sendInput('k')
    expect(currentState.treeTotal).toBe(full - 3)
  })

  it('draws only a window of a long tree and keeps the cursor inside it', async () => {
    const paths = Array.from({ length: 300 }, (_, i) => `pkg/mod${String(i).padStart(3, '0')}.js`)
    const view = await openExplorer(paths)
    expect(currentState.treeTotal).toBe(301)
    expect(currentState.treeWindow.rows.length).toBeLessThanOrEqual(currentState.treeViewport)
    for (let i = 0; i < 150; i++) await sendInput('j')
    expect(currentState.treeCursor).toBe(151)
    const rows = currentState.treeWindow.rows
    expect(rows.length).toBeLessThanOrEqual(currentState.treeViewport)
    expect(rows.some(r => r.index === 151)).toBe(true)
    expect(view.lastFrame()).toContain('mod150.js')
    expect(view.lastFrame()).not.toContain('mod010.js')
  })

  it('sanitizes file names before drawing them', async () => {
    const view = await openExplorer(['src/ev\u001b[31mil.js', 'ok.js'])
    expect(view.lastFrame()).not.toContain('\u001b[31m')
  })
})

describe('explorer open by default', () => {
  async function mountAuto(columns = 100, paths = PATHS) {
    explorerMode.value = 'auto'
    mountWidth.columns = columns
    const view = mount(paths, 100)
    await waitForExpectation(() => expect(currentState?.rows.length).toBeGreaterThan(0))
    return view
  }

  it('decides from the mode and the width, reusing the split rule', () => {
    expect(AUTO_OPEN_MIN_COLUMNS).toBeGreaterThanOrEqual(SPLIT_MIN_COLUMNS)
    expect(explorerOpensByDefault('auto', AUTO_OPEN_MIN_COLUMNS)).toBe(true)
    expect(explorerOpensByDefault('auto', AUTO_OPEN_MIN_COLUMNS - 1)).toBe(false)
    expect(explorerOpensByDefault(undefined, 120)).toBe(true)
    expect(explorerOpensByDefault('open', 40)).toBe(true)
    expect(explorerOpensByDefault('closed', 200)).toBe(false)
  })

  it('auto opens the split at 120 columns with focus on the patch, so j/k still scroll the diff', async () => {
    const view = await mountAuto(120)
    await waitForExpectation(() => expect(currentState.showTree).toBe(true))
    expect(currentState.layout.split).toBe(true)
    expect(currentState.explorerFocus).toBe('patch')
    expect(view.lastFrame()).toContain('Files')
    await waitForExpectation(() => expect(currentState.treeCursor).toBe(1)) // the cursor sits on the file in view (row 0 is src/)
    const before = currentState.cursor
    await sendInput('j')
    expect(currentState.cursor).toBe(before + 1)
    expect(currentState.treeCursor).toBe(1)
  })

  it.each([80, 90])('auto stays closed at %i columns', async (columns) => {
    await mountAuto(columns)
    expect(currentState.showTree).toBe(false)
  })

  it('T closes it and the choice survives a remount, so the next PR respects it', async () => {
    const view = await mountAuto(120)
    expect(currentState.showTree).toBe(true)
    await press('diff.tree')
    await waitForExpectation(() => expect(currentState.showTree).toBe(false))
    await act(async () => { view.unmount() })
    await mountAuto(120)
    expect(currentState.showTree).toBe(false)
    await press('diff.tree')
    await waitForExpectation(() => expect(currentState.showTree).toBe(true))
  })

  it('"open" opens at any width (narrow terminals draw only the patch) and "closed" never does', async () => {
    explorerMode.value = 'open'
    mountWidth.columns = 50
    mount(PATHS, 100)
    await waitForExpectation(() => expect(currentState?.rows.length).toBeGreaterThan(0))
    expect(currentState.showTree).toBe(true)
    expect(currentState.layout).toMatchObject({ split: false, showTree: false, showPatch: true })
    await act(async () => { cleanup() })
    explorerMode.value = 'closed'
    mountWidth.columns = 200
    mount(PATHS, 100)
    await waitForExpectation(() => expect(currentState?.rows.length).toBeGreaterThan(0))
    expect(currentState.showTree).toBe(false)
  })

  it('shows the T tree hint in the diff footer', () => {
    const hint = contextFooterHints('prs', 'diff', {}).find(h => h.id === 'diff.tree')
    expect(hint).toMatchObject({ key: 'T' })
  })

  it('marks the focused side and keeps the tree cursor marker unfocused (not only colour)', async () => {
    explorerMode.value = 'auto'
    mountWidth.columns = 120
    const view = mount(PATHS, 100)
    await waitForExpectation(() => expect(currentState?.showTree).toBe(true))
    const lines = () => view.lastFrame().split('\n')
    expect(currentState.explorerFocus).toBe('patch')
    expect(lines().some(l => l.includes('[Diff]'))).toBe(true)
    expect(lines().some(l => l.includes('[Files'))).toBe(false)
    expect(lines().some(l => l.startsWith('▷') && l.includes('a.js'))).toBe(true) // idle cursor glyph, so ▶ means only the active cursor
    await tab()
    await waitForExpectation(() => expect(lines().some(l => l.includes('[Files'))).toBe(true))
    expect(lines().some(l => l.startsWith('▶') && l.includes('a.js'))).toBe(true)
    expect(lines().some(l => l.includes('[Diff]'))).toBe(false)
  })
})
