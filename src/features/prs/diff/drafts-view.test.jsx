import React, { useEffect } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useGh } from '../../../hooks/useGh.js'
import { getPR, getRepoInfo, getPRDiffStats, getPRFilePatch, listPRCommentsPage, addPRLineComment } from '../../../executor.js'
import { sendInput } from '../../../test/input-bus.js'
import { cleanup, renderWithProviders, waitForExpectation } from '../../../test/test-helpers.jsx'
import { diffFilesPage, fakeFilePatch } from '../../../test/diff-fixtures.js'
import { useDiffState, resetExplorerMemory } from './state.js'
import { DiffView } from './render.jsx'
import { DraftsSheet } from './drafts-view.jsx'
import { placeDrafts } from './drafts-view.js'
import { liveScope, textFieldFocused } from '../../../keyscope.js'
import * as store from '../drafts/store.js'

vi.mock('ink', async () => ({
  ...await vi.importActual('ink'),
  useInput: (await import('../../../test/input-bus.js')).mockUseInput(await import('react')),
}))
vi.mock('../../../hooks/useGh.js', () => ({ useGh: vi.fn() }))
vi.mock('../../../executor.js', () => ({
  getPR: vi.fn(), getRepoInfo: vi.fn(), getPRDiffStats: vi.fn(), getPRDiff: vi.fn(), listPRFilesPage: vi.fn(), getPRFilePatch: vi.fn(),
  listPRCommentsPage: vi.fn(), addPRLineComment: vi.fn(),
}))
vi.mock('../drafts/store.js', async () => {
  const actual = await vi.importActual('../drafts/store.js')
  return { ...actual, add: vi.fn(actual.add), list: vi.fn(actual.list), update: vi.fn(actual.update), remove: vi.fn(actual.remove) }
})

const HOST = 'github.com'
const HEAD = 'b'.repeat(40)
const DIFF = [
  'diff --git a/src/code.js b/src/code.js', '@@ -1 +1 @@', '-oldValue', '+newValue',
  'diff --git a/docs/guide.md b/docs/guide.md', '@@ -0,0 +1 @@', '+guide text',
].join('\n')

let currentState
function Session(props) {
  const state = useDiffState(props)
  useEffect(() => { currentState = state })
  return <DiffView prNumber={props.prNumber} state={state} />
}
const CTRL_G = () => sendInput('g', { ctrl: true })
const CTRL_X = () => sendInput('x', { ctrl: true })
const ESC = () => sendInput('', { escape: true })
const ENTER = () => sendInput('', { return: true })
const mountPlain = () => renderWithProviders(<Session repo="owner/repo" prNumber={42} onBack={() => {}} onViewComments={() => {}} />)
const openList = async () => { await sendInput('g'); await sendInput('d') }

async function moveTo(type) {
  await waitForExpectation(() => expect(currentState?.rows.some(r => r.type === type)).toBe(true))
  const idx = currentState.rows.findIndex(r => r.type === type)
  for (let i = currentState.cursor; i < idx; i++) await sendInput('j')
  await waitForExpectation(() => expect(currentState.rows[currentState.cursor].type).toBe(type))
}

const seed = (body, extra = {}) => store.add({ host: HOST, repo: 'owner/repo', pr: 42, body, path: 'src/code.js', line: 1, side: 'RIGHT', headSha: HEAD, ...extra })

beforeEach(async () => {
  vi.clearAllMocks()
  currentState = null
  resetExplorerMemory()
  await store.clear(HOST, 'owner/repo', 42)
  getPRFilePatch.mockImplementation(fakeFilePatch(DIFF))
  addPRLineComment.mockResolvedValue(undefined)
  useGh.mockImplementation(fn => ({
    data: fn.name === 'listPRDiffFiles' ? diffFilesPage(DIFF)
      : fn === getPR ? { title: 'Drafts', state: 'OPEN', headRefOid: HEAD }
      : fn === getRepoInfo ? { viewerPermission: 'ADMIN' }
      : fn === getPRDiffStats ? { additions: 2, deletions: 1, changedFiles: 2 }
      : fn === listPRCommentsPage ? { comments: [], truncated: false } : null,
    loading: false, error: null, refetch: vi.fn(), mutate: vi.fn(),
  }))
})
afterEach(cleanup)

describe('g d opens the drafts list (#801)', () => {
  it('shows the empty state and Esc closes it', async () => {
    const view = mountPlain()
    await moveTo('add')
    await openList()
    await waitForExpectation(() => expect(view.lastFrame()).toContain('No drafts on this PR'))
    await ESC()
    await waitForExpectation(() => expect(view.lastFrame()).not.toContain('No drafts on this PR'))
  })

  it('lists path:line side, age and the first body line, and holds the overlay scope while open', async () => {
    await seed('first line\nsecond line')
    await seed('on the old side', { line: 1, side: 'LEFT' })
    const view = mountPlain()
    await moveTo('add')
    expect(liveScope()).toBe('view')
    await openList()
    await waitForExpectation(() => expect(view.lastFrame()).toContain('Drafts'))
    const frame = view.lastFrame()
    expect(frame).toMatch(/^ > src\/code\.js:1 R {2}now {2}first line\s*$/m)
    expect(frame).toMatch(/^ {3}src\/code\.js:1 L {2}now {2}on the old side\s*$/m)
    expect(liveScope()).toBe('overlay')
    await ESC()
    await waitForExpectation(() => expect(liveScope()).toBe('view'))
  })

  it('selects the draft on the cursor line first', async () => {
    await seed('guide note', { path: 'docs/guide.md', line: 1 })
    await seed('code note')
    const view = mountPlain()
    await moveTo('add')
    await openList()
    await waitForExpectation(() => expect(view.lastFrame()).toContain('> src/code.js:1 R'))
    expect(view.lastFrame()).toContain('2/2')
  })

  it('Enter jumps to the draft line in the diff and closes the list', async () => {
    await seed('code note')
    await seed('guide note', { path: 'docs/guide.md', line: 1 })
    const view = mountPlain()
    await moveTo('add')
    await openList()
    await waitForExpectation(() => expect(view.lastFrame()).toContain('guide note'))
    await sendInput('j')
    await waitForExpectation(() => expect(view.lastFrame()).toContain('> docs/guide.md:1 R'))
    await ENTER()
    await waitForExpectation(() => expect(currentState.draftsOpen).toBe(false))
    await waitForExpectation(() => expect(currentState.rows[currentState.cursor]).toMatchObject({ filename: 'docs/guide.md', newLine: 1, type: 'add' }))
    expect(liveScope()).toBe('view')
  })

  it('e edits in the composer (input scope) and saves with the exact store.update arguments', async () => {
    const { draft } = await seed('old text')
    const view = mountPlain()
    await moveTo('add')
    await openList()
    await waitForExpectation(() => expect(view.lastFrame()).toContain('old text'))
    await sendInput('e')
    await waitForExpectation(() => expect(view.lastFrame()).toContain('Edit draft'))
    expect(textFieldFocused()).toBe(true)
    await sendInput(' and more')
    await CTRL_G()
    await waitForExpectation(() => expect(store.update).toHaveBeenCalledTimes(1))
    expect(store.update).toHaveBeenCalledWith(HOST, 'owner/repo', 42, draft.id, { body: 'old text and more' })
    await waitForExpectation(() => expect(view.lastFrame()).toContain('Draft updated'))
    expect(view.lastFrame()).toContain('old text and more')
    expect(currentState.drafts[0].body).toBe('old text and more')
    expect((await store.list(HOST, 'owner/repo', 42)).drafts[0].body).toBe('old text and more')
    expect(addPRLineComment).not.toHaveBeenCalled()
  })

  it('shows a tab and &amp; as stored, and saves them back byte-identical when unchanged', async () => {
    const stored = 'a\tb &amp; c  '
    const { draft } = await seed(stored)
    const view = mountPlain()
    await moveTo('add')
    await openList()
    await waitForExpectation(() => expect(view.lastFrame()).toMatch(/^ > src\/code\.js:1 R {2}now {2}a\s+b &amp; c/m))
    await sendInput('e')
    await waitForExpectation(() => expect(view.lastFrame()).toContain('Edit draft'))
    await CTRL_G()
    await waitForExpectation(() => expect(store.update).toHaveBeenCalledWith(HOST, 'owner/repo', 42, draft.id, { body: stored }))
    expect((await store.list(HOST, 'owner/repo', 42)).drafts[0].body).toBe(stored)
  })

  it('keeps the edit text and shows a non-blocking error when the store fails, then saves on retry', async () => {
    await seed('keep me')
    store.update.mockRejectedValueOnce(new Error('draft store is locked by another lazyhub process'))
    const view = mountPlain()
    await moveTo('add')
    await openList()
    await sendInput('e'); await sendInput('!')
    await CTRL_G()
    await waitForExpectation(() => expect(view.lastFrame()).toContain('Draft not saved'))
    expect(view.lastFrame()).toContain('keep me!')
    expect(currentState.drafts[0].body).toBe('keep me')
    await CTRL_G()
    await waitForExpectation(() => expect(currentState.drafts[0].body).toBe('keep me!'))
  })

  it('Esc on a changed edit asks first: n keeps the text, y discards it and writes nothing', async () => {
    await seed('stay')
    const view = mountPlain()
    await moveTo('add')
    await openList()
    await sendInput('e'); await sendInput('xyz')
    await ESC()
    await waitForExpectation(() => expect(view.lastFrame()).toContain('Discard your changes?'))
    await sendInput('n')
    await waitForExpectation(() => expect(view.lastFrame()).not.toContain('Discard your changes?'))
    expect(view.lastFrame()).toContain('stayxyz')
    await ESC(); await sendInput('y')
    await waitForExpectation(() => expect(view.lastFrame()).toContain('Enter jump'))
    expect(store.update).not.toHaveBeenCalled()
    expect(view.lastFrame()).toContain('stay')
    expect(view.lastFrame()).not.toContain('xyz')
  })

  it('Esc on an unchanged edit closes without asking', async () => {
    await seed('stay')
    const view = mountPlain()
    await moveTo('add')
    await openList()
    await sendInput('e')
    await ESC()
    await waitForExpectation(() => expect(view.lastFrame()).toContain('Enter jump'))
    expect(view.lastFrame()).not.toContain('Discard')
  })

  it('Enter inserts a new line in the edit and Ctrl+G saves both lines', async () => {
    const { draft } = await seed('one')
    const view = mountPlain()
    await moveTo('add')
    await openList()
    await sendInput('e'); await sendInput('', { return: true }); await sendInput('two')
    await waitForExpectation(() => expect(view.lastFrame()).toContain('two'))
    await CTRL_G()
    await waitForExpectation(() => expect(store.update).toHaveBeenCalledWith(HOST, 'owner/repo', 42, draft.id, { body: 'one\ntwo' }))
  })
})

describe('deleting and outdated drafts (#801)', () => {
  it('Ctrl+X asks first; n keeps the draft, y calls store.remove with the exact arguments', async () => {
    const { draft } = await seed('doomed')
    const view = mountPlain()
    await moveTo('add')
    await openList()
    await CTRL_X()
    await waitForExpectation(() => expect(view.lastFrame()).toContain('Delete this draft?'))
    await sendInput('n')
    await waitForExpectation(() => expect(view.lastFrame()).toContain('Enter jump'))
    expect(store.remove).not.toHaveBeenCalled()
    await CTRL_X(); await sendInput('y')
    await waitForExpectation(() => expect(store.remove).toHaveBeenCalledWith(HOST, 'owner/repo', 42, draft.id))
    await waitForExpectation(() => expect(view.lastFrame()).toContain('No drafts on this PR'))
    expect(currentState.drafts).toHaveLength(0)
    expect((await store.list(HOST, 'owner/repo', 42)).drafts).toHaveLength(0)
  })

  it('a failed delete keeps the draft and says so', async () => {
    await seed('survivor')
    store.remove.mockRejectedValueOnce(new Error('disk full'))
    const view = mountPlain()
    await moveTo('add')
    await openList()
    await CTRL_X(); await sendInput('y')
    await waitForExpectation(() => expect(view.lastFrame()).toContain('Draft not deleted'))
    expect(currentState.drafts).toHaveLength(1)
    expect(view.lastFrame()).toContain('survivor')
  })

  it('lists an outdated draft, refuses to jump with a reason, and still edits and deletes it', async () => {
    const { draft } = await seed('stale note', { line: 99 })
    const view = mountPlain()
    await moveTo('add')
    await openList()
    await waitForExpectation(() => expect(view.lastFrame()).toContain('[outdated] stale note'))
    const cursorBefore = currentState.cursor
    await ENTER()
    await waitForExpectation(() => expect(view.lastFrame()).toContain('is no longer in this diff'))
    expect(currentState.draftsOpen).toBe(true)
    expect(currentState.cursor).toBe(cursorBefore)
    await sendInput('e'); await sendInput('!'); await CTRL_G()
    await waitForExpectation(() => expect(store.update).toHaveBeenCalledWith(HOST, 'owner/repo', 42, draft.id, { body: 'stale note!' }))
    await CTRL_X(); await sendInput('y')
    await waitForExpectation(() => expect(store.remove).toHaveBeenCalledWith(HOST, 'owner/repo', 42, draft.id))
  })

  it('keeps every line inside a narrow terminal', async () => {
    await seed('x'.repeat(200), { line: 99, path: 'src/' + 'deep/'.repeat(12) + 'code.js' })
    const view = mountPlain()
    Object.defineProperty(view.stdout, 'columns', { value: 40, configurable: true })
    await moveTo('add')
    await openList()
    await waitForExpectation(() => expect(view.lastFrame()).toContain('Drafts'))
    for (const line of view.lastFrame().split('\n')) expect(line.length).toBeLessThanOrEqual(40)
  })
})

describe('drafts list windowing and placement', () => {
  const stamp = new Date().toISOString()
  const many = Array.from({ length: 200 }, (_, i) => ({
    id: `d${i}`, path: 'a.js', line: i + 1, side: 'RIGHT', body: `note ${i + 1}`, createdAt: stamp, updatedAt: stamp,
  }))

  it('renders 200 drafts as a window of three and scrolls to the last', async () => {
    const view = renderWithProviders(
      <DraftsSheet drafts={many} rows={[]} files={[{ filename: 'a.js', lines: [] }]} listComplete host={HOST} repo="o/r" prNumber={1}
        onDraftsChange={() => {}} onJump={() => {}} onClose={() => {}} />,
    )
    await waitForExpectation(() => expect(view.lastFrame()).toContain('1/200'))
    expect(view.lastFrame()).toContain('note 3')
    expect(view.lastFrame()).not.toContain('note 4')
    await sendInput('G')
    await waitForExpectation(() => expect(view.lastFrame()).toContain('200/200'))
    expect(view.lastFrame()).toContain('> a.js:200 R')
    expect(view.lastFrame()).not.toContain('note 197')
    await sendInput('g'); await sendInput('g')
    await waitForExpectation(() => expect(view.lastFrame()).toContain('1/200'))
  })

  it('places drafts as ok, loading, unplaced or outdated without dropping any', () => {
    const d = (path, line, side = 'RIGHT') => ({ id: `${path}${line}`, path, line, side })
    const rows = [{ filename: 'a.js', type: 'add', newLine: 5 }, { filename: 'a.js', type: 'del', oldLine: 7 }]
    const files = [{ filename: 'a.js', lines: [] }, { filename: 'b.js', note: 'Loading this file…' }, { filename: 'c.js', note: 'No textual changes (binary file, mode change or rename).' }]
    const out = placeDrafts([d('a.js', 5), d('a.js', 7, 'LEFT'), d('a.js', 7), d('b.js', 1), d('c.js', 1), d('gone.js', 1)], { rows, files, listComplete: true })
    expect(out.map(p => p.state)).toEqual(['ok', 'ok', 'outdated', 'loading', 'unplaced', 'outdated'])
    expect(out.map(p => p.index)).toEqual([0, 1, undefined, undefined, undefined, undefined])
    expect(placeDrafts([d('gone.js', 1)], { rows, files, listComplete: false })[0].state).toBe('loading')
  })
})
