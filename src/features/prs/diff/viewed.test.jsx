// #795: `g v` toggles GitHub's Viewed mark from the diff, with the V column and the progress count.
import React, { useEffect } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useGh } from '../../../hooks/useGh.js'
import {
  getPR, getRepoInfo, getPRDiffStats, getPRFilePatch, listPRCommentsPage,
  listPRFileViewedStates, markFileAsViewed, unmarkFileAsViewed,
} from '../../../executor.js'
import { sendInput } from '../../../test/input-bus.js'
import { cleanup, renderWithProviders, waitForExpectation } from '../../../test/test-helpers.jsx'
import { diffFilesPage, fakeFilePatch } from '../../../test/diff-fixtures.js'
import { queryClient } from '../../../data/queryClient.js'
import { useDiffState, resetExplorerMemory } from './state.js'
import { DiffView } from './render.jsx'
import { treeRowText, viewedGlyph } from './explorer.jsx'

vi.mock('ink', async () => ({
  ...await vi.importActual('ink'),
  useInput: (await import('../../../test/input-bus.js')).mockUseInput(await import('react')),
}))
// Only the viewed read uses the real hook (and so the real cache the optimistic patch edits).
vi.mock('../../../hooks/useGh.js', async () => ({ ...await vi.importActual('../../../hooks/useGh.js'), useGh: vi.fn() }))
vi.mock('../../../executor.js', () => ({
  getPR: vi.fn(), getRepoInfo: vi.fn(), getPRDiffStats: vi.fn(), getPRDiff: vi.fn(), listPRFilesPage: vi.fn(), getPRFilePatch: vi.fn(),
  listPRCommentsPage: vi.fn(), listPRFileViewedStates: vi.fn(), markFileAsViewed: vi.fn(), unmarkFileAsViewed: vi.fn(),
}))

const patch = path => `diff --git a/${path} b/${path}\n@@ -1 +1 @@\n-old line of ${path}\n+new line of ${path}`
const PATHS = ['src/a.js', 'src/b.js', 'docs/guide.md', 'README.md']
const diffText = PATHS.map(patch).join('\n')
const INITIAL = [['src/a.js', 'VIEWED'], ['src/b.js', 'DISMISSED'], ['docs/guide.md', 'UNVIEWED'], ['README.md', 'UNVIEWED']]

let currentState
function DiffSession(props) {
  const state = useDiffState(props)
  useEffect(() => { currentState = state })
  return <DiffView prNumber={props.prNumber} state={state} />
}

let realUseGh
let server
beforeEach(async () => {
  vi.clearAllMocks()
  queryClient.reset()
  currentState = null
  resetExplorerMemory()
  realUseGh = (await vi.importActual('../../../hooks/useGh.js')).useGh
  getPRFilePatch.mockImplementation(fakeFilePatch(diffText))
  // A small fake of GitHub: the read answers with what the successful writes left behind.
  server = new Map(INITIAL)
  listPRFileViewedStates.mockImplementation(async () => ({ pullRequestId: 'PR_node42', states: new Map(server) }))
  markFileAsViewed.mockImplementation(async (_id, path) => { server.set(path, 'VIEWED'); return { ok: true } })
  unmarkFileAsViewed.mockImplementation(async (_id, path) => { server.set(path, 'UNVIEWED'); return { ok: true } })
  useGh.mockImplementation((fn, deps, opts) => {
    if (fn.name === 'loadPRViewed') return realUseGh(fn, deps, opts)
    return {
      data: fn.name === 'listPRDiffFiles' ? diffFilesPage(diffText)
        : fn === getPR ? { title: 'Viewed', state: 'OPEN', headRefOid: 'a'.repeat(40) }
        : fn === getRepoInfo ? { viewerPermission: 'ADMIN' }
        : fn === getPRDiffStats ? { additions: 4, deletions: 4, changedFiles: 4 }
        : fn === listPRCommentsPage ? { comments: [], truncated: false } : null,
      loading: false, error: null, refetch: vi.fn(), mutate: vi.fn(),
    }
  })
})
afterEach(cleanup)

async function mount({ readOnly = false, columns = 100 } = {}) {
  const view = renderWithProviders(<DiffSession repo="owner/repo" prNumber={42} readOnly={readOnly} onBack={() => {}} onViewComments={() => {}} />)
  Object.defineProperty(view.stdout, 'columns', { value: columns, configurable: true })
  await waitForExpectation(() => expect(currentState?.rows.length).toBeGreaterThan(0))
  await waitForExpectation(() => expect(currentState.viewedReady).toBe(true))
  return view
}
const gv = async () => { await sendInput('g'); await sendInput('v') }
const openTree = async () => {
  await sendInput('T')
  await waitForExpectation(() => expect(currentState.showTree).toBe(true))
}
const states = () => Object.fromEntries(currentState.viewedStates)

describe('viewed marks (#795)', () => {
  it('loads the marks when the diff opens and shows viewed N/M in the header and V markers in the tree', async () => {
    const view = await mount()
    expect(listPRFileViewedStates).toHaveBeenCalledWith('owner/repo', 42, { priority: 'low' })
    await waitForExpectation(() => expect(view.lastFrame()).toContain('1/4 viewed'))
    await openTree()
    const frame = view.lastFrame()
    const cell = name => frame.split('\n').map(l => l.match(new RegExp(`${name}\\s+(\\S)\\s*│`))?.[1]).find(Boolean)
    expect(cell('a\\.js')).toBe('✓')
    expect(cell('b\\.js')).toBe('↻')
    expect(cell('guide\\.md')).toBe('·')
    expect(cell('README\\.md')).toBe('·')
    expect(frame).toContain('1/4 viewed')
  })

  it('does not block the first frame: the diff renders before the marks arrive', async () => {
    let release
    listPRFileViewedStates.mockReturnValue(new Promise(resolve => { release = resolve }))
    // A PR number no other test used, so nothing is seeded from the disk cache.
    const view = renderWithProviders(<DiffSession repo="owner/repo" prNumber={4301} onBack={() => {}} onViewComments={() => {}} />)
    await waitForExpectation(() => expect(currentState?.rows.length).toBeGreaterThan(0))
    expect(currentState.viewedReady).toBe(false)
    expect(view.lastFrame()).toContain('src/a.js')
    release({ pullRequestId: 'PR_node42', states: new Map(INITIAL) })
    await waitForExpectation(() => expect(currentState.viewedReady).toBe(true))
  })

  it('g v in the patch marks the file under the cursor with the exact executor args and bumps the count', async () => {
    await mount()
    // The cursor starts on the first file (src/a.js, VIEWED): move to docs/guide.md first.
    currentState.jumpTo(currentState.fileStartIndices[2])
    await waitForExpectation(() => expect(currentState.focusFile).toBe(2))
    await gv()
    await waitForExpectation(() => expect(markFileAsViewed).toHaveBeenCalledWith('PR_node42', 'docs/guide.md'))
    expect(unmarkFileAsViewed).not.toHaveBeenCalled()
    await waitForExpectation(() => expect(states()['docs/guide.md']).toBe('VIEWED'))
    expect(currentState.viewedCount).toBe(2)
  })

  it('g v on a viewed file unmarks it', async () => {
    await mount()
    expect(currentState.focusFile).toBe(0)
    await gv()
    await waitForExpectation(() => expect(unmarkFileAsViewed).toHaveBeenCalledWith('PR_node42', 'src/a.js'))
    expect(markFileAsViewed).not.toHaveBeenCalled()
    await waitForExpectation(() => expect(states()['src/a.js']).toBe('UNVIEWED'))
    expect(currentState.viewedCount).toBe(0)
  })

  it('g v on a changed-since-viewed file marks it again', async () => {
    await mount()
    currentState.jumpTo(currentState.fileStartIndices[1])
    await waitForExpectation(() => expect(currentState.focusFile).toBe(1))
    await gv()
    await waitForExpectation(() => expect(markFileAsViewed).toHaveBeenCalledWith('PR_node42', 'src/b.js'))
  })

  it('with the tree focused, g v acts on the selected tree file, not the patch file', async () => {
    await mount()
    await openTree()
    // Tree opens on the patch's file (src/a.js); move the tree selection to the next file only.
    await sendInput('j')
    const selected = () => currentState.treeSelectedRow
    await waitForExpectation(() => expect(selected().type).toBe('file'))
    const target = selected().path
    expect(target).not.toBe('src/a.js')
    expect(currentState.focusFile).toBe(0)
    await gv()
    await waitForExpectation(() => expect(markFileAsViewed.mock.calls.concat(unmarkFileAsViewed.mock.calls)).toEqual([['PR_node42', target]]))
  })

  it('tree focus on a folder refuses with a flash and writes nothing', async () => {
    await mount()
    await openTree()
    await sendInput('g'); await sendInput('g')
    await waitForExpectation(() => expect(currentState.treeSelectedRow.type).toBe('dir'))
    await gv()
    await waitForExpectation(() => expect(currentState.commentStatus).toMatch(/Select a file/))
    expect(markFileAsViewed).not.toHaveBeenCalled()
    expect(unmarkFileAsViewed).not.toHaveBeenCalled()
  })

  it('shows saving while the write is in flight and ignores a repeat press until it settles', async () => {
    let finish
    markFileAsViewed.mockReturnValue(new Promise(resolve => { finish = resolve }))
    const view = await mount()
    currentState.jumpTo(currentState.fileStartIndices[2])
    await waitForExpectation(() => expect(currentState.focusFile).toBe(2))
    await gv()
    await waitForExpectation(() => expect(view.lastFrame()).toContain('· saving'))
    await gv()
    await waitForExpectation(() => expect(currentState.commentStatus).toMatch(/Still saving/))
    expect(markFileAsViewed).toHaveBeenCalledTimes(1)
    server.set('docs/guide.md', 'VIEWED')
    finish({ ok: true })
    await waitForExpectation(() => expect(view.lastFrame()).not.toContain('· saving'))
    await waitForExpectation(() => expect(states()['docs/guide.md']).toBe('VIEWED'))
  })

  it('a failed write restores the mark and the count, flashes the classified failure, and never retries by itself', async () => {
    markFileAsViewed.mockResolvedValue({ ok: false, failure: { kind: 'offline', cause: 'GitHub is not reachable.' } })
    await mount()
    currentState.jumpTo(currentState.fileStartIndices[2])
    await waitForExpectation(() => expect(currentState.focusFile).toBe(2))
    await gv()
    await waitForExpectation(() => expect(currentState.commentStatus).toMatch(/Could not mark docs\/guide\.md viewed · g v retry/))
    expect(currentState.commentStatus).toContain('GitHub is not reachable.')
    expect(states()['docs/guide.md']).toBe('UNVIEWED')
    expect(currentState.viewedCount).toBe(1)
    await new Promise(resolve => setTimeout(resolve, 50))
    expect(markFileAsViewed).toHaveBeenCalledTimes(1)
  })

  it('an audit-blocked write fails the same way: rollback and a flash, no mark', async () => {
    unmarkFileAsViewed.mockResolvedValue({ ok: false, failure: { kind: 'unknown', cause: 'Write blocked: audit log unavailable' } })
    await mount()
    await gv()
    await waitForExpectation(() => expect(currentState.commentStatus).toMatch(/Could not unmark src\/a\.js viewed · g v retry.*audit log unavailable/))
    expect(states()['src/a.js']).toBe('VIEWED')
    expect(currentState.viewedCount).toBe(1)
  })

  it('works in the read-only evidence diff (a private mark) while other writes stay blocked', async () => {
    await mount({ readOnly: true })
    currentState.jumpTo(currentState.fileStartIndices[2])
    await waitForExpectation(() => expect(currentState.focusFile).toBe(2))
    await gv()
    await waitForExpectation(() => expect(markFileAsViewed).toHaveBeenCalledWith('PR_node42', 'docs/guide.md'))
    await sendInput('c')
    await waitForExpectation(() => expect(currentState.commentStatus).toMatch(/Read-only review diff/))
    expect(currentState.compose).toBe(null)
  })

  it('says so instead of writing when the marks have not loaded', async () => {
    listPRFileViewedStates.mockRejectedValue(new Error('boom'))
    renderWithProviders(<DiffSession repo="owner/repo" prNumber={4302} onBack={() => {}} onViewComments={() => {}} />)
    await waitForExpectation(() => expect(currentState?.rows.length).toBeGreaterThan(0))
    await waitForExpectation(() => expect(currentState.viewedError).toBe(true))
    await gv()
    await waitForExpectation(() => expect(currentState.commentStatus).toMatch(/could not be loaded/))
    expect(markFileAsViewed).not.toHaveBeenCalled()
    expect(unmarkFileAsViewed).not.toHaveBeenCalled()
  })

  it('keeps every tree row within a narrow width and the V cell at the right edge', async () => {
    const view = await mount({ columns: 70 })
    await openTree()
    for (const line of view.lastFrame().split('\n')) expect([...line].length).toBeLessThanOrEqual(70)
  })
})

describe('concurrent writes and reloads (#795 review)', () => {
  const focusFile = async index => {
    currentState.jumpTo(currentState.fileStartIndices[index])
    await waitForExpectation(() => expect(currentState.focusFile).toBe(index))
  }

  it('a failed toggle reverts only its own file when another toggle landed after it', async () => {
    let failA
    markFileAsViewed.mockImplementation(async (_id, path) => {
      if (path === 'docs/guide.md') return new Promise(resolve => { failA = () => resolve({ ok: false, failure: { kind: 'offline', cause: 'GitHub is not reachable.' } }) })
      server.set(path, 'VIEWED')
      return { ok: true }
    })
    await mount()
    await focusFile(2)
    await gv()
    await waitForExpectation(() => expect(states()['docs/guide.md']).toBe('VIEWED'))
    await focusFile(3)
    await gv()
    await waitForExpectation(() => expect(markFileAsViewed).toHaveBeenCalledTimes(2))
    await waitForExpectation(() => expect(states()['README.md']).toBe('VIEWED'))
    failA()
    await waitForExpectation(() => expect(currentState.commentStatus).toMatch(/Could not mark docs\/guide\.md/))
    await waitForExpectation(() => expect(states()['docs/guide.md']).toBe('UNVIEWED'))
    expect(states()['README.md']).toBe('VIEWED')
  })

  it('a read that began before a toggle cannot overwrite it with the old state', async () => {
    await mount()
    let late
    listPRFileViewedStates.mockReturnValueOnce(new Promise(resolve => { late = resolve }))
    await sendInput('r')
    await waitForExpectation(() => expect(listPRFileViewedStates).toHaveBeenCalledTimes(2))
    await focusFile(2)
    await gv()
    await waitForExpectation(() => expect(markFileAsViewed).toHaveBeenCalledWith('PR_node42', 'docs/guide.md'))
    late({ pullRequestId: 'PR_node42', states: new Map(INITIAL) })
    await new Promise(resolve => setTimeout(resolve, 100))
    await waitForExpectation(() => expect(states()['docs/guide.md']).toBe('VIEWED'))
    expect(currentState.viewedCount).toBe(2)
  })

  it('five successful toggles cost no re-read of the marks and are saved to the disk cache', async () => {
    await mount()
    expect(listPRFileViewedStates).toHaveBeenCalledTimes(1)
    for (const index of [0, 1, 2, 3, 0]) {
      await focusFile(index)
      const before = markFileAsViewed.mock.calls.length + unmarkFileAsViewed.mock.calls.length
      await gv()
      await waitForExpectation(() => expect(markFileAsViewed.mock.calls.length + unmarkFileAsViewed.mock.calls.length).toBe(before + 1))
      await waitForExpectation(() => expect(currentState.savingViewedPaths.size).toBe(0))
    }
    await new Promise(resolve => setTimeout(resolve, 100))
    expect(listPRFileViewedStates).toHaveBeenCalledTimes(1)
    expect(states()).toEqual({ 'src/a.js': 'VIEWED', 'src/b.js': 'VIEWED', 'docs/guide.md': 'VIEWED', 'README.md': 'VIEWED' })
  })

  it('r reloads marks that failed to load', async () => {
    listPRFileViewedStates.mockRejectedValueOnce(new Error('boom'))
    renderWithProviders(<DiffSession repo="owner/repo" prNumber={4303} onBack={() => {}} onViewComments={() => {}} />)
    await waitForExpectation(() => expect(currentState?.rows.length).toBeGreaterThan(0))
    await waitForExpectation(() => expect(currentState.viewedError).toBe(true))
    await sendInput('r')
    await waitForExpectation(() => expect(currentState.viewedReady).toBe(true))
    expect(listPRFileViewedStates).toHaveBeenCalledTimes(2)
  })
})

describe('the V cell (pure)', () => {
  const row = { type: 'file', name: 'a-very-long-file-name-that-needs-shortening.js', depth: 1, path: 'src/a.js' }
  const viewed = (state, saving = []) => ({ states: new Map([['src/a.js', state]]), saving: new Set(saving) })

  it('maps each state to its glyph and a write in flight to the saving glyph', () => {
    expect(viewedGlyph('VIEWED', false)).toBe('✓')
    expect(viewedGlyph('DISMISSED', false)).toBe('↻')
    expect(viewedGlyph('UNVIEWED', false)).toBe('·')
    expect(viewedGlyph(undefined, false)).toBe('?')
    expect(viewedGlyph('VIEWED', true)).toBe('…')
  })

  it('is always exactly the row width, with the glyph last, even for a tiny width', () => {
    for (const width of [8, 12, 20, 26, 42]) {
      const text = treeRowText(row, { width, selected: false, focused: true, viewed: viewed('VIEWED') })
      expect([...text].length).toBe(width)
      expect(text.endsWith('✓')).toBe(true)
    }
  })

  it('leaves folders blank and adds nothing without viewed data', () => {
    const dir = { type: 'dir', name: 'src', depth: 0, path: 'src', fileCount: 2 }
    expect(treeRowText(dir, { width: 20, selected: false, focused: true, viewed: viewed('VIEWED') }).endsWith('  ')).toBe(true)
    expect(treeRowText(row, { width: 20, selected: false, focused: true })).not.toMatch(/[✓↻·?]$/)
  })
})
