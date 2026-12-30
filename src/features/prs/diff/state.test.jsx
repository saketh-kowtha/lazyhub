import React, { act, useEffect } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useGh } from '../../../hooks/useGh.js'
import { getPR, getRepoInfo, getPRDiffStats, getPRDiff, listPRFilesPage, getPRFilePatch, listPRCommentsPage, mergePR, reviewPR, replyToComment, deletePRComment } from '../../../executor.js'
import { firstActionKey } from '../../../config/actions.js'
import { sendInput } from '../../../test/input-bus.js'
import { cleanup, renderWithProviders, waitForExpectation } from '../../../test/test-helpers.jsx'
import { diffFilesPage, fakeFilePatch } from '../../../test/diff-fixtures.js'
import { useDiffState, READ_ONLY_BLOCKED, resetExplorerMemory } from './state.js'
import { contextHelpRows, contextFooterHints, buildActions, filterActions, resolveContext } from '../../../ui/actions.js'
import { liveScope } from '../../../keyscope.js'
import { DiffView } from './render.jsx'
import { buildTreeRows } from './tree.js'

vi.mock('ink', async () => ({
  ...await vi.importActual('ink'),
  useInput: (await import('../../../test/input-bus.js')).mockUseInput(await import('react')),
}))
vi.mock('../../../config.js', async orig => (await import('../../../test/explorer-config.js')).withExplorerMode(await orig()))
vi.mock('../../../hooks/useGh.js', () => ({ useGh: vi.fn() }))
vi.mock('../../../executor.js', () => ({
  getPR: vi.fn(), getRepoInfo: vi.fn(), getPRDiffStats: vi.fn(), getPRDiff: vi.fn(), listPRFilesPage: vi.fn(), getPRFilePatch: vi.fn(),
  listPRCommentsPage: vi.fn(), mergePR: vi.fn(), addPRLineComment: vi.fn(),
  replyToComment: vi.fn(), editPRComment: vi.fn(), deletePRComment: vi.fn(), reviewPR: vi.fn(),
}))

const DIFF = [
  'diff --git a/src/code.js b/src/code.js',
  '@@ -1 +1 @@',
  '-oldValue',
  '+newValue',
  'diff --git a/docs/guide.md b/docs/guide.md',
  '@@ -0,0 +1 @@',
  '+guide text',
].join('\n')

let currentState
function DiffSession(props) {
  const state = useDiffState(props)
  useEffect(() => { currentState = state })
  return <DiffView prNumber={props.prNumber} state={state} evidence={props.evidence} />
}

function mountSession() {
  const onBack = vi.fn()
  const view = renderWithProviders(
    <DiffSession repo="owner/repo" prNumber={42} onBack={onBack} onViewComments={() => {}} />,
  )
  return { view, onBack }
}

beforeEach(() => {
  resetExplorerMemory()
  vi.clearAllMocks()
  currentState = null
  mergePR.mockResolvedValue(undefined)
  getPRFilePatch.mockImplementation(fakeFilePatch(DIFF))
  useGh.mockImplementation(fn => ({
    data: fn.name === 'listPRDiffFiles' ? diffFilesPage(DIFF)
      : fn === getPR ? { title: 'Diff contracts', state: 'OPEN', headRefOid: 'a'.repeat(40) }
      : fn === getRepoInfo ? { viewerPermission: 'ADMIN' }
      : fn === getPRDiffStats ? { additions: 2, deletions: 1, changedFiles: 2 }
      : fn === listPRCommentsPage ? { comments: [], truncated: false } : null,
    loading: false, error: null, refetch: vi.fn(), mutate: vi.fn(),
  }))
})
afterEach(cleanup)

describe('diff state and render contracts', () => {
  it('jumps to head-side CI lines in both directions, shows notes, split markers and tree counts', async () => {
    const data = { items: [
      { path: 'src/code.js', line: 1, message: 'lint\x1b[2J failed' },
      { path: 'src/code.js', line: 40, message: 'outside' },
      { path: 'docs/guide.md', line: 1, message: 'docs check' },
    ] }
    const base = useGh.getMockImplementation()
    useGh.mockImplementation(fn => fn.name === 'loadDiffAnnotations' ? { data } : base(fn))
    const { view } = mountSession()
    await waitForExpectation(() => expect(view.lastFrame()).toContain('newValue'))
    expect(view.lastFrame()).toContain('outside patch')
    await sendInput(']'); await sendInput('e')
    await waitForExpectation(() => expect(currentState.rows[currentState.cursor].text).toBe('newValue'))
    expect(view.lastFrame()).toContain('lint failed')
    expect(view.lastFrame()).not.toContain('\x1b[2J')
    await sendInput('w')
    expect(view.lastFrame().split('\n').some(line => /oldValue.*!.*newValue/.test(line))).toBe(true)
    await sendInput('['); await sendInput('e')
    await waitForExpectation(() => expect(view.lastFrame()).toContain('docs check'))
    await sendInput('T')
    expect(view.lastFrame()).toContain('code.js C2')
  })

  it.each([
    [[1, 2], [']', 'e'], 2],
    [[2, 1], ['w'], 1],
  ])('retains the jump through a slow patch with notes %j and keys %j', async (lines, keys, expected) => {
    const text = DIFF.replace('+guide text', '+guide text\n+second')
    const data = { items: lines.map(line => ({ path: 'docs/guide.md', line, message: 'check' })) }
    const base = useGh.getMockImplementation()
    const page = diffFilesPage(text)
    const pr = { headRefOid: String(expected).repeat(40), state: 'OPEN' }
    useGh.mockImplementation(fn => fn.name === 'loadDiffAnnotations' ? { data }
      : fn === getPR ? { data: pr }
      : fn.name === 'listPRDiffFiles' ? { ...base(fn), data: page } : base(fn))
    let release
    const wait = new Promise(resolve => { release = resolve })
    getPRFilePatch.mockImplementation(async (...args) => {
      if (args[2] === 'docs/guide.md') await wait
      return fakeFilePatch(text)(...args)
    })
    const { view } = mountSession()
    await waitForExpectation(() => expect(view.lastFrame()).toContain('newValue'))
    await sendInput(']'); await sendInput('e')
    for (const key of keys) await sendInput(key)
    expect(currentState.rows[currentState.cursor].type).toBe('file-note')
    await act(async () => { release() })
    await waitForExpectation(() => expect(currentState.rows[currentState.cursor].newLine).toBe(expected))
  })

  it('keeps unified line numbers and pairs adjacent deletions/additions in split view', async () => {
    const { view } = mountSession()
    await waitForExpectation(() => expect(currentState?.rows).toHaveLength(7))
    expect(view.lastFrame()).toContain('newValue')
    expect(view.lastFrame()).toMatch(/1│\s+- oldValue/)
    expect(view.lastFrame()).toMatch(/│\s+1 \+ newValue/)

    await sendInput(firstActionKey('diff.split'))
    await waitForExpectation(() => expect(view.lastFrame()).toContain('[split]'))
    expect(view.lastFrame().split('\n').some(line => /oldValue.*│.*newValue/.test(line))).toBe(true)
    expect(view.lastFrame()).toContain('unified')
  })

  it('says so when the inline comments are only the first page (#507)', async () => {
    const partial = { comments: [], truncated: { threads: true, replies: false } }
    const base = useGh.getMockImplementation()
    useGh.mockImplementation(fn => (fn === listPRCommentsPage ? { ...base(fn), data: partial } : base(fn)))
    const { view } = mountSession()
    await waitForExpectation(() => expect(view.lastFrame()).toContain('inline comments incomplete'))
  })

  it('maps the file tree back to diff rows without claiming a modal scope, and keeps tree focus on Enter', async () => {
    const { view } = mountSession()
    await waitForExpectation(() => expect(currentState?.rows).toHaveLength(7))
    await sendInput(firstActionKey('diff.tree'))
    await waitForExpectation(() => expect(view.lastFrame()).toContain('Files'))
    // The explorer is a split, not an overlay: the Ctrl+W chords and Tab must still reach it.
    expect(liveScope()).toBe('view')
    for (let i = 0; i < 3; i++) await sendInput('j')
    await sendInput('', { return: true })
    await waitForExpectation(() => expect(currentState.cursor).toBe(4))
    expect(currentState.rows[currentState.cursor].filename).toBe('docs/guide.md')
    expect(currentState.showTree).toBe(true)
    expect(currentState.explorerFocus).toBe('tree')
    expect(liveScope()).toBe('view')
  })

  it('keeps a finite cursor for annotation chords while files are loading', async () => {
    const base = useGh.getMockImplementation()
    useGh.mockImplementation(fn => fn.name === 'listPRDiffFiles' ? { ...base(fn), data: null, loading: true } : base(fn))
    mountSession()
    await waitForExpectation(() => expect(currentState?.rows).toHaveLength(0))
    await sendInput(']'); await sendInput('e')
    expect(currentState.cursor).toBe(0)
    expect(currentState.scrollOffset).toBe(0)
  })

  it('keeps the first tree row selected when j is pressed in the tree before the file list arrives', async () => {
    let listed = null
    const base = useGh.getMockImplementation()
    useGh.mockImplementation(fn => (fn.name === 'listPRDiffFiles'
      ? { ...base(fn), data: listed, loading: !listed, isLoading: !listed }
      : base(fn)))
    let rerender
    function Harness() {
      const [, setN] = React.useState(0)
      rerender = () => setN(n => n + 1)
      return <DiffSession repo="owner/repo" prNumber={42} onBack={() => {}} onViewComments={() => {}} />
    }
    renderWithProviders(<Harness />)
    await waitForExpectation(() => expect(currentState).not.toBeNull())
    expect(currentState.rows).toHaveLength(0)
    await sendInput(firstActionKey('diff.tree'))
    await waitForExpectation(() => expect(currentState.showTree).toBe(true))
    await sendInput('j')
    listed = diffFilesPage(DIFF)
    await act(async () => { rerender() })
    await waitForExpectation(() => expect(currentState.rows).toHaveLength(7))
    // No tree rows yet must not push the tree cursor before the first row.
    expect(currentState.treeCursor).toBe(0)
  })

  it('admin bypass keeps the message, waits for a confirm and needs the PR number typed', async () => {
    const { view, onBack } = mountSession()
    await waitForExpectation(() => expect(currentState).not.toBeNull())
    currentState.submitMerge({ value: 'admin-squash', text: 'reviewed change' })
    await waitForExpectation(() => expect(view.lastFrame()).toContain('ADMIN BYPASS'))
    expect(view.lastFrame()).toContain('Type 42 to confirm')
    expect(view.lastFrame()).not.toMatch(/--admin|--squash/)
    expect(mergePR).not.toHaveBeenCalled()
    expect(currentState.mergeChoice).toEqual({ strategy: 'admin-squash', msg: 'reviewed change' })

    currentState.confirmMerge()
    await waitForExpectation(() => expect(onBack).toHaveBeenCalledOnce())
    expect(mergePR).toHaveBeenCalledExactlyOnceWith('owner/repo', 42, 'admin-squash', 'reviewed change', { allowAdmin: true })
  })

  it('m then Enter then Enter never merges: the confirm defaults to No (#468)', async () => {
    const { view } = mountSession()
    await waitForExpectation(() => expect(currentState?.rows).toHaveLength(7))
    await sendInput('m')
    await waitForExpectation(() => expect(view.lastFrame()).toContain('Merge PR #42'))
    expect(view.lastFrame()).toContain('Squash and merge')
    await sendInput('', { return: true })
    await waitForExpectation(() => expect(view.lastFrame()).toContain('Merge PR #42 via Squash and merge?'))
    await sendInput('', { return: true })
    await sendInput('', { return: true })
    expect(mergePR).not.toHaveBeenCalled()
  })

  it('m, Enter, y merges with the preferred method (#468)', async () => {
    const { view, onBack } = mountSession()
    await waitForExpectation(() => expect(currentState?.rows).toHaveLength(7))
    await sendInput('m')
    await waitForExpectation(() => expect(view.lastFrame()).toContain('Merge PR #42'))
    await sendInput('', { return: true })
    await waitForExpectation(() => expect(view.lastFrame()).toContain('via Squash and merge?'))
    await sendInput('y')
    await waitForExpectation(() => expect(onBack).toHaveBeenCalledOnce())
    expect(mergePR).toHaveBeenCalledExactlyOnceWith('owner/repo', 42, 'squash', undefined, undefined)
  })

  it('shows a pending status and ignores a second merge while one is in flight (#453)', async () => {
    let release
    mergePR.mockReturnValue(new Promise(r => { release = r }))
    const { onBack } = mountSession()
    await waitForExpectation(() => expect(currentState).not.toBeNull())
    currentState.submitMerge('squash')
    await waitForExpectation(() => expect(currentState.mergeChoice).toEqual({ strategy: 'squash', msg: undefined }))
    currentState.confirmMerge()
    await waitForExpectation(() => expect(currentState.commentStatus).toContain('Merging #42'))
    currentState.submitMerge('squash')
    await waitForExpectation(() => expect(currentState.mergeChoice).toBeTruthy())
    currentState.confirmMerge()
    await waitForExpectation(() => expect(currentState.commentStatus).toContain('still in progress'))
    expect(mergePR).toHaveBeenCalledTimes(1)
    release()
    await waitForExpectation(() => expect(onBack).toHaveBeenCalledOnce())
  })

  it('guards diff comment writes: pending status, one call, text kept when ignored (#453)', async () => {
    let release
    replyToComment.mockReturnValue(new Promise(r => { release = r }))
    mountSession()
    await waitForExpectation(() => expect(currentState).not.toBeNull())
    const submit = () => sendInput('', { ctrl: true, return: true })
    await act(async () => { currentState.setCompose({ mode: 'reply', rootCommentId: 3, body: 'first' }) })
    await submit()
    await waitForExpectation(() => expect(currentState.commentStatus).toContain('Sending reply'))
    await act(async () => { currentState.setCompose({ mode: 'reply', rootCommentId: 3, body: 'second' }) })
    await submit()
    await waitForExpectation(() => expect(currentState.commentStatus).toContain('still in progress'))
    expect(replyToComment).toHaveBeenCalledTimes(1)
    expect(currentState.compose?.body).toBe('second')
    release()
    await waitForExpectation(() => expect(currentState.commentStatus).toBe('Reply sent'))
  })

  it('guards comment delete and closes the confirm when ignored (#453)', async () => {
    let release
    deletePRComment.mockReturnValue(new Promise(r => { release = r }))
    mountSession()
    await waitForExpectation(() => expect(currentState).not.toBeNull())
    await act(async () => { currentState.setCompose({ mode: 'delete', commentId: 9 }) })
    await sendInput('y')
    await waitForExpectation(() => expect(currentState.commentStatus).toContain('Deleting comment'))
    await act(async () => { currentState.setCompose({ mode: 'delete', commentId: 10 }) })
    await sendInput('y')
    await waitForExpectation(() => expect(currentState.commentStatus).toContain('still in progress'))
    expect(deletePRComment).toHaveBeenCalledTimes(1)
    expect(currentState.compose).toBeNull()
    release()
    await waitForExpectation(() => expect(currentState.commentStatus).toBe('Deleted'))
  })

  it('shows a pending status and submits a review once (#453)', async () => {
    let release
    reviewPR.mockReturnValue(new Promise(r => { release = r }))
    mountSession()
    await waitForExpectation(() => expect(currentState).not.toBeNull())
    currentState.submitApproval({ body: 'ok' })
    await waitForExpectation(() => expect(currentState.commentStatus).toContain('Approving'))
    currentState.submitChanges({ body: 'no' })
    await waitForExpectation(() => expect(currentState.commentStatus).toContain('still in progress'))
    expect(reviewPR).toHaveBeenCalledTimes(1)
    release()
    await waitForExpectation(() => expect(currentState.commentStatus).toContain('Approved'))
  })

  it('read-only (opened from the review evidence, #127): no write, AI or comments key acts, and the footer offers none', async () => {
    const onViewComments = vi.fn()
    const view = renderWithProviders(
      <DiffSession repo="owner/repo" prNumber={42} onBack={() => {}} onViewComments={onViewComments} readOnly />,
    )
    await waitForExpectation(() => expect(currentState?.rows).toHaveLength(7))
    expect(view.lastFrame()).toContain('read-only')
    expect(view.lastFrame()).toContain('PR #42 Files changed')
    expect(currentState.footerKeys.map(h => h.id)).not.toContain('diff.comment')
    for (const id of ['pr.merge', 'pr.approve', 'pr.request-changes', 'diff.comment', 'diff.ai-review', 'pr.comments']) {
      await sendInput(firstActionKey(id))
      expect(currentState.dialog).toBeNull()
      expect(currentState.compose).toBeNull()
    }
    expect(view.lastFrame()).not.toMatch(/Merge PR|Approve|Request changes/)
    expect(view.lastFrame()).toContain('Read-only review diff')
    expect(onViewComments).not.toHaveBeenCalled()
    expect(getPRDiff).not.toHaveBeenCalled()
    expect(mergePR).not.toHaveBeenCalled()
    expect(reviewPR).not.toHaveBeenCalled()
    // Reading still works.
    await sendInput(firstActionKey('diff.split'))
    await waitForExpectation(() => expect(currentState.splitView).toBe(true))
  })

  it('read-only: the ? help and the footer list no key the diff refuses, the normal diff keeps them (#127)', () => {
    const ids = rows => rows.map(r => r.id)
    const help = ids(contextHelpRows('prs', 'diff', { readOnly: true }))
    for (const id of READ_ONLY_BLOCKED) expect(help, id).not.toContain(id)
    expect(help).toEqual(expect.arrayContaining(['diff.split', 'diff.next-file', 'pr.open-browser']))
    expect(ids(contextFooterHints('prs', 'diff', { readOnly: true })).filter(id => READ_ONLY_BLOCKED.has(id))).toEqual([])
    // The management diff is unchanged.
    expect(ids(contextHelpRows('prs', 'diff', {}))).toEqual(expect.arrayContaining(['pr.merge', 'pr.approve', 'diff.comment']))
  })

  it('the command palette offers no write in the diff context (#127 audit)', () => {
    const noop = () => {}
    const offered = filterActions(buildActions({ onNavigate: noop, onTheme: noop, onClose: noop, onQuit: noop, themes: [] }), '', resolveContext('prs', 'diff'), 1000)
    expect(offered.length).toBeGreaterThan(0)
    expect(offered.filter(a => a.write).map(a => a.id)).toEqual([])
  })

  it('read-only from the evidence: the strip says the diff is of another head than the one inspected, and what is unknown', async () => {
    const fact = (value) => ({ value, source: 's', fetched_at: new Date().toISOString() })
    const detail = {
      record: {
        fetched_at: new Date().toISOString(),
        facts: {
          checks: fact('unknown'), required_checks: fact({ required: 1, passing: 0, failing: 1, pending: 0 }),
          review_decision: fact('APPROVED'), reviews: fact({ approvals: 1, staleApprovals: 0, changesRequested: 0 }),
          unresolved_threads: fact({ unresolved: 2, total: 2 }), mergeable: fact('MERGEABLE'),
        },
      },
      required_checks: fact({ required: 1, passing: 0, failing: 1, pending: 0 }),
      head: { state: 'current', inspected: 'b'.repeat(40), current: 'b'.repeat(40) },
      base: { state: 'current', inspected: 'main', current: 'main' },
      errors: [],
    }
    const evidence = { detail, inspectedHead: 'b'.repeat(40) }
    const view = renderWithProviders(
      <DiffSession repo="owner/repo" prNumber={42} onBack={() => {}} onViewComments={() => {}} readOnly evidence={evidence} />,
    )
    await waitForExpectation(() => expect(currentState?.rows).toHaveLength(7))
    const strip = view.lastFrame().split('\n').find(l => l.includes('evidence  ')) || ''
    expect(strip).toContain('✗ this diff is aaaaaaa, you inspected bbbbbbb')
    expect(strip).toContain('◐ unknown: checks')
    expect(strip.indexOf('this diff is')).toBeLessThan(strip.indexOf('unknown'))
    cleanup()
    // The management diff never shows it.
    const plain = renderWithProviders(<DiffSession repo="owner/repo" prNumber={42} onBack={() => {}} onViewComments={() => {}} evidence={evidence} />)
    await waitForExpectation(() => expect(currentState?.rows).toHaveLength(7))
    expect(plain.lastFrame()).not.toContain('you inspected')
  })
})

it('builds an ordered tree without changing the parser file records', () => {
  const files = [
    { filename: 'src/a.js', addCount: 2, delCount: 1 },
    { filename: 'src/nested/b.js', addCount: 0, delCount: 3 },
    { filename: 'README.md', addCount: 1, delCount: 0 },
  ]
  const original = structuredClone(files)
  expect(buildTreeRows(files).map(row => [row.type, row.prefix, row.name, row.addCount, row.delCount])).toEqual([
    ['dir', '├──', 'src', 0, 0],
    ['file', '│  ├──', 'a.js', 2, 1],
    ['dir', '│  └──', 'nested', 0, 0],
    ['file', '│     └──', 'b.js', 0, 3],
    ['file', '└──', 'README.md', 1, 0],
  ])
  expect(files).toEqual(original)
  expect(buildTreeRows([])).toEqual([])
})
