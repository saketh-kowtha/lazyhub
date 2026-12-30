import React, { useEffect } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useGh } from '../../../hooks/useGh.js'
import { getPR, getRepoInfo, getPRDiffStats, getPRFilePatch, listPRCommentsPage, addPRLineComment } from '../../../executor.js'
import { sendInput } from '../../../test/input-bus.js'
import { cleanup, renderWithProviders, waitForExpectation } from '../../../test/test-helpers.jsx'
import { diffFilesPage, fakeFilePatch } from '../../../test/diff-fixtures.js'
import { useDiffState, resetExplorerMemory } from './state.js'
import { DiffView } from './render.jsx'
import { liveScope, textFieldFocused } from '../../../keyscope.js'
import * as store from '../drafts/store.js'
import { CHROME_ROWS } from './rows-budget.js'

vi.mock('ink', async () => ({
  ...await vi.importActual('ink'),
  useInput: (await import('../../../test/input-bus.js')).mockUseInput(await import('react')),
}))
vi.mock('../../../config.js', async orig => (await import('../../../test/explorer-config.js')).withExplorerMode(await orig()))
vi.mock('../../../hooks/useGh.js', () => ({ useGh: vi.fn() }))
vi.mock('../../../executor.js', () => ({
  getPR: vi.fn(), getRepoInfo: vi.fn(), getPRDiffStats: vi.fn(), getPRDiff: vi.fn(), listPRFilesPage: vi.fn(), getPRFilePatch: vi.fn(),
  listPRCommentsPage: vi.fn(), addPRLineComment: vi.fn(),
}))
// The real store (hermetic state dir) with `add` observable and breakable.
vi.mock('../drafts/store.js', async () => {
  const actual = await vi.importActual('../drafts/store.js')
  return { ...actual, add: vi.fn(actual.add), list: vi.fn(actual.list) }
})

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
const mountPlain = () => renderWithProviders(<Session repo="owner/repo" prNumber={42} onBack={() => {}} onViewComments={() => {}} />)

async function moveTo(type) {
  await waitForExpectation(() => expect(currentState?.rows.some(r => r.type === type)).toBe(true))
  const idx = currentState.rows.findIndex(r => r.type === type)
  for (let i = currentState.cursor; i < idx; i++) await sendInput('j')
  await waitForExpectation(() => expect(currentState.rows[currentState.cursor].type).toBe(type))
}

const seed = (body, extra = {}) => store.add({ host: 'github.com', repo: 'owner/repo', pr: 42, body, path: 'src/code.js', line: 1, side: 'RIGHT', headSha: HEAD, ...extra })

beforeEach(async () => {
  vi.clearAllMocks()
  currentState = null
  resetExplorerMemory()
  await store.clear('github.com', 'owner/repo', 42)
  store.add.mockClear()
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

describe('c adds a local draft (#800)', () => {
  it('saves the exact draft to the store, persists it, shows it inline, and sends nothing to GitHub', async () => {
    const view = mountPlain()
    await moveTo('add')
    await sendInput('c')
    await waitForExpectation(() => expect(view.lastFrame()).toContain('Local draft'))
    await sendInput('use a constant')
    await CTRL_G()
    await waitForExpectation(() => expect(store.add).toHaveBeenCalledTimes(1))
    expect(store.add.mock.calls[0][0]).toEqual({
      host: 'github.com', repo: 'owner/repo', pr: 42, body: 'use a constant',
      path: 'src/code.js', line: 1, side: 'RIGHT', headSha: HEAD,
    })
    await waitForExpectation(() => expect(view.lastFrame()).toContain('use a constant'))
    expect(view.lastFrame()).toContain('1 draft')
    expect(currentState.compose).toBeNull()
    expect(addPRLineComment).not.toHaveBeenCalled()
    const saved = await store.list('github.com', 'owner/repo', 42)
    expect(saved.drafts).toHaveLength(1)
    expect(saved.drafts[0]).toMatchObject({ body: 'use a constant', path: 'src/code.js', line: 1, side: 'RIGHT', headSha: HEAD })
  })

  it('uses LEFT on a deleted line', async () => {
    mountPlain()
    await moveTo('del')
    await sendInput('c'); await sendInput('why removed'); await CTRL_G()
    await waitForExpectation(() => expect(store.add).toHaveBeenCalled())
    expect(store.add.mock.calls[0][0]).toMatchObject({ path: 'src/code.js', side: 'LEFT', body: 'why removed' })
  })

  it('claims a modal key scope while composing; Esc on typed text asks, y releases the scope and saves nothing', async () => {
    const view = mountPlain()
    await moveTo('add')
    expect(liveScope()).toBe('view')
    await sendInput('c')
    await waitForExpectation(() => expect(view.lastFrame()).toContain('Local draft'))
    expect(liveScope()).toBe('dialog')
    expect(textFieldFocused()).toBe(true)
    await sendInput('half typed')
    await sendInput('', { escape: true })
    await waitForExpectation(() => expect(view.lastFrame()).toContain('Discard this text?'))
    expect(currentState.compose).toMatchObject({ body: 'half typed', confirmDiscard: true })
    await sendInput('n')
    await waitForExpectation(() => expect(view.lastFrame()).not.toContain('Discard this text?'))
    expect(currentState.compose.body).toBe('half typed')
    await sendInput('', { escape: true })
    await sendInput('y')
    await waitForExpectation(() => expect(currentState.compose).toBeNull())
    expect(liveScope()).toBe('view')
    expect(store.add).not.toHaveBeenCalled()
  })

  it('Esc on an empty composer closes it without asking', async () => {
    const view = mountPlain()
    await moveTo('add')
    await sendInput('c')
    await waitForExpectation(() => expect(view.lastFrame()).toContain('Local draft'))
    await sendInput('', { escape: true })
    await waitForExpectation(() => expect(currentState.compose).toBeNull())
  })

  it('Enter inserts a new line and Ctrl+G saves both lines as one draft', async () => {
    const view = mountPlain()
    await moveTo('add')
    await sendInput('c')
    await sendInput('Needs a test.'); await sendInput('', { return: true }); await sendInput('Line two.')
    await waitForExpectation(() => expect(view.lastFrame()).toMatch(/Needs a test\.[\s│]*\n[\s│]*Line two\./))
    expect(currentState.compose.body).toBe('Needs a test.\nLine two.')
    await CTRL_G()
    await waitForExpectation(() => expect(currentState.drafts).toHaveLength(1))
    expect(currentState.drafts[0].body).toBe('Needs a test.\nLine two.')
  })

  it('keeps the header on one row when a message is far longer than the terminal', async () => {
    store.add.mockRejectedValueOnce(new Error('draft store is locked by another lazyhub process. '.repeat(5)))
    const view = mountPlain()
    await moveTo('add')
    await sendInput('c'); await sendInput('text'); await CTRL_G()
    await waitForExpectation(() => expect(view.lastFrame()).toContain('Draft not saved'))
    const [header, notice, ...rest] = view.lastFrame().split('\n')
    expect(header).toContain('PR #42 Diff')
    expect(header).not.toContain('Draft not saved')
    expect(header).toMatch(/4 \/ 7\s*$/)
    expect(header).toMatch(/file 1 o/)
    // N2: the message has its own row under the header (at most two), and the diff follows it
    expect(notice).toContain('Draft not saved')
    expect(rest.slice(0, 3).join('\n')).toContain('src/code.js')
  })

  it('gives the diff every row while no composer is open, and takes the composer rows only while one is', async () => {
    const view = mountPlain()
    await moveTo('add')
    const closed = currentState.visibleHeight
    expect(closed).toBe(24 - CHROME_ROWS)
    await sendInput('c')
    await waitForExpectation(() => expect(view.lastFrame()).toContain('Local draft'))
    await waitForExpectation(() => expect(currentState.visibleHeight).toBe(closed - 5))
    await sendInput('', { escape: true })
    await waitForExpectation(() => expect(currentState.visibleHeight).toBe(closed))
  })

  it('keeps the composer text and shows a non-blocking error when the store fails', async () => {
    store.add.mockRejectedValueOnce(new Error('draft store is locked by another lazyhub process'))
    const view = mountPlain()
    await moveTo('add')
    await sendInput('c'); await sendInput('do not lose me'); await CTRL_G()
    await waitForExpectation(() => expect(view.lastFrame()).toContain('Draft not saved'))
    expect(currentState.compose).toMatchObject({ mode: 'draft', body: 'do not lose me' })
    expect(view.lastFrame()).toContain('do not lose me')
    expect(currentState.drafts).toHaveLength(0)
    await CTRL_G()
    await waitForExpectation(() => expect(currentState.drafts).toHaveLength(1))
    expect(currentState.drafts[0].body).toBe('do not lose me')
  })

  it('g c still posts a single comment immediately and writes no draft', async () => {
    mountPlain()
    await moveTo('add')
    await sendInput('g'); await sendInput('c')
    await waitForExpectation(() => expect(currentState.compose?.mode).toBe('new'))
    await sendInput('post now'); await CTRL_G()
    await waitForExpectation(() => expect(addPRLineComment).toHaveBeenCalledWith('owner/repo', 42, expect.objectContaining({ body: 'post now', path: 'src/code.js', commitId: HEAD })))
    expect(store.add).not.toHaveBeenCalled()
  })

  it('loads saved drafts, counts them per file in the tree and windows a long body', async () => {
    await seed(Array.from({ length: 12 }, (_, i) => `line ${i + 1}`).join('\n'))
    await seed('second')
    const view = mountPlain()
    await waitForExpectation(() => expect(view.lastFrame()).toContain('2 drafts'))
    expect(view.lastFrame()).toContain('line 4')
    expect(view.lastFrame()).not.toContain('line 5')
    expect(view.lastFrame()).toContain('8 more lines')
    await sendInput('T')
    await waitForExpectation(() => expect(view.lastFrame()).toContain('code.js D2'))
  })

  it('keeps every line inside a narrow terminal', async () => {
    await seed('x'.repeat(200))
    const view = mountPlain()
    Object.defineProperty(view.stdout, 'columns', { value: 40, configurable: true })
    await waitForExpectation(() => expect(view.lastFrame()).toContain('1 draft'))
    for (const line of view.lastFrame().split('\n')) expect(line.length).toBeLessThanOrEqual(40)
  })
})
