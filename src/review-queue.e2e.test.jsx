/**
 * review-queue.e2e.test.jsx -- the review queue inside the real App (#177).
 *
 * `g q` opens the queue from Focus, every row says why it is there, Enter opens the evidence view
 * evidence view (#127), Esc comes back to the queue with the group and
 * row kept, and q/Esc from the queue returns to the pane. The help overlay and footer list only
 * keys that work, and no write verb is advertised.
 */

import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Text } from 'ink'
import { sendInput } from './test/input-bus.js'
import { App } from './app.jsx'
import { APP_CONFIG } from './app-keys.js'
import { listPRDiffFiles } from './features/prs/diff/keys.js'
import { useGh } from './hooks/useGh.js'
import * as executor from './executor.js'
import { disarmPrefix } from './config/keymap.js'
import { resetTabSelection } from './features/tabs/view.jsx'
import { resetQueueMemory } from './features/queue/useReviewQueue.js'
import { resetQueueSelection } from './features/queue/view.jsx'
import { queueResult, sampleItems } from './features/queue/queue.fixtures.js'
import { renderWithProviders, flush, cleanup, waitForExpectation } from './test/test-helpers.jsx'

const execaSpy = vi.hoisted(() => vi.fn(() => Object.assign(Promise.resolve({}), { stdin: { end: () => {} } })))

vi.mock('ink', async () => {
  const React = await import('react')
  const actual = await vi.importActual('ink')
  return { ...actual, useApp: () => ({ exit: vi.fn() }), useInput: (await import('./test/input-bus.js')).mockUseInput(React) }
})
vi.mock('execa', () => ({ execa: execaSpy }))
vi.mock('./hooks/useGh.js', () => ({ useGh: vi.fn() }))
vi.mock('./config.js', async () => {
  const actual = await vi.importActual('./config.js')
  const base = actual.loadConfig()
  return { ...actual, loadConfig: () => ({ ...base, panes: ['focus', 'prs', 'issues', 'branches', 'actions', 'notifications'], defaultPane: 'focus' }) }
})
vi.mock('./hooks/useLayout.js', () => ({
  useLayout: () => ({
    cols: 100, rows: 40, sidebarWidth: 18, previewWidth: 40, borderStyle: 'round',
    compactFooter: false, showSidebar: false, showPreview: false, listHeight: 30,
  }),
}))
vi.mock('./ipc.js', () => ({ emitIPC: () => {}, setIPCState: () => {}, setIPCNavigate: () => {}, startIPC: () => '/tmp/lazyhub.sock' }))
vi.mock('./editor.js', () => ({ openInEditor: vi.fn(), editorLabel: 'Editor' }))
vi.mock('./ai/index.js', () => ({ AIError: class AIError extends Error {}, getAICodeReview: vi.fn() }))
vi.mock('./components/TabStrip.jsx', () => ({ TabStrip: () => <Text>TABS</Text> }))
vi.mock('./components/Toaster.jsx', () => ({ Toaster: () => null }))
vi.mock('./components/StatusBar.jsx', () => ({ StatusBar: () => null }))

vi.mock('./features/prs/diff.jsx', async () => {
  const { Text } = await import('ink')
  const { useInput } = await import('./hooks/useSafeInput.js')
  return { PRDiff: ({ prNumber, onBack, readOnly, evidence }) => { useInput((_i, k) => { if (k.escape) onBack() }); return <Text>{`PR DIFF ${prNumber}${readOnly ? ' read-only' : ''}${evidence ? ` evidence of ${evidence.inspectedHead}` : ''}`}</Text> } }
})

// The row views (#177) are stood in for: each says which PR it shows and returns on Esc.
vi.mock('./features/prs/story/StoryView.jsx', async () => {
  const { Text } = await import('ink')
  const { useInput } = await import('./hooks/useSafeInput.js')
  const { useKeyScope } = await import('./keyscope.js')
  return { StoryView: ({ prNumber, repo, onBack, onOpenFile }) => {
    useKeyScope('view')
    useInput((i, k) => { if (k.escape) onBack(); else if (k.return) onOpenFile('src/a.js', { step: 0 }) })
    return <Text>{`STORY ${repo}#${prNumber}`}</Text>
  } }
})
vi.mock('./features/prs/collisions/view.jsx', async () => {
  const { Text } = await import('ink')
  const { useInput } = await import('./hooks/useSafeInput.js')
  const { useKeyScope } = await import('./keyscope.js')
  return { CollisionRadar: ({ prNumber, repo, onClose }) => { useKeyScope('dialog'); useInput((_i, k) => { if (k.escape) onClose() }); return <Text>{`COLLISIONS ${repo}#${prNumber}`}</Text> } }
})
vi.mock('./features/prs/WhyRed.jsx', async () => {
  const { Text } = await import('ink')
  const { useInput } = await import('./hooks/useSafeInput.js')
  const { useKeyScope } = await import('./keyscope.js')
  return { WhyRed: ({ prNumber, repo, checks, baseBranch, onClose, onOpenDiff }) => {
    useKeyScope('dialog')
    useInput((_i, k) => { if (k.escape) onClose() })
    return <Text>{`WHY RED ${repo}#${prNumber} base ${baseBranch} checks ${checks.length}${onOpenDiff ? ' with diff' : ''}`}</Text>
  } }
})

vi.mock('./executor.js', async () => {
  const actual = await vi.importActual('./executor.js')
  const fns = [
    'listPRs', 'listIssues', 'getPR', 'getIssue', 'getIssueHeader', 'listIssueTimelinePage', 'getRepoInfo', 'getPRChecks', 'getBranchProtection',
    'listLabels', 'listCollaborators', 'getCurrentBranch', 'listBranches', 'listRuns', 'fetchReviewQueueEvidence', 'loadEvidenceDetail', 'listPRFilesPage',
  ]
  return {
    ...Object.fromEntries(fns.map(name => [name, vi.fn()])), classifyGhFailure: () => ({ cause: 'x' }),
    evidenceRows: actual.evidenceRows, createEvidenceCache: actual.createEvidenceCache, returnTarget: actual.returnTarget,
  }
})

const fact = (value, source = 'github.graphql.x') => ({ value, source, fetched_at: '2026-11-09T12:00:00.000Z' })
function evidenceDetail(repo, number, title) {
  const required = fact({ required: 1, passing: 1, failing: 0, pending: 0, total: 1, truncated: false, head: 'head2aaaa', names: ['test'] }, 'github.graphql.isRequired')
  return {
    schema_version: 1,
    record: {
      identity: { host: 'github.com', repo, number, url: null, account: 'octocat' },
      context: { head: fact('head2aaaa'), base: fact('main') },
      facts: {
        state: fact('OPEN'), is_draft: fact(false), mergeable: fact('MERGEABLE'), review_decision: fact('APPROVED'),
        checks: fact({ state: 'SUCCESS', total: 1, passed: 1, failed: 0, pending: 0, truncated: false }),
        reviews: fact({ approvals: 1, staleApprovals: 0, changesRequested: 0, mine: 'NONE', truncated: false }),
        review_requests: fact({ via: 'direct', teams: [], truncated: false }),
        unresolved_threads: fact({ unresolved: 0, total: 0, truncated: false }),
        required_checks: required,
      },
      attention: [], actor: { login: 'dev', github_type: 'User', source: 's', attribution: 'unverified' },
      untrusted: { title, title_truncated: false, body: '', body_truncated: false, threads: [] },
      fetched_at: new Date().toISOString(),
    },
    files: fact({ items: [{ path: 'src/a.js', additions: 3, deletions: 1, change_type: 'MODIFIED', kind: 'source' }], total: 1, returned: 1, truncated: false, head: 'head2aaaa' }, 'github.graphql.files'),
    required_checks: required,
    head: { state: 'current', inspected: 'head2aaaa', current: 'head2aaaa' },
    errors: [], fetched_at: new Date().toISOString(),
  }
}

const detailPR = number => ({
  number, title: `PR ${number}`, state: 'OPEN', isDraft: false, updatedAt: '2026-06-06T10:00:00Z', url: `https://example.test/pull/${number}`,
  author: { login: 'alice' }, labels: [], assignees: [], reviews: [], reviewRequests: [], files: [], statusCheckRollup: [],
  baseRefName: 'main', headRefName: 'f', headRefOid: 'a'.repeat(40), mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN', body: `body ${number}`,
})
const ghResult = data => ({ data, loading: false, error: null, refetch: vi.fn(), mutate: vi.fn(), isStale: false })
const key = (input, flags = {}) => ({ input, key: flags })
const ENTER = key('', { return: true })
const ESC = key('', { escape: true })
async function press(steps) {
  for (const step of steps) { await sendInput(step.input, step.key); await flush(15) }
}
const rowLine = (view, text) => view.lastFrame().split('\n').find(l => l.includes(text)) || ''

async function openQueue() {
  const view = renderWithProviders(<App repo="owner/repo" />)
  await waitForExpectation(() => expect(view.lastFrame()).toContain('Review requested'))
  await flush(30)
  await press([key('g'), key('q')])
  await waitForExpectation(() => expect(view.lastFrame()).toContain('Review queue'))
  await waitForExpectation(() => expect(view.lastFrame()).toContain('Retry in webhook sender'))
  await flush(30)
  return view
}

describe('review queue in the app (#177)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    // Stamp the read "now": the queue reuses rows younger than QUEUE_TTL_MS, so a fixed
    // fixture time made the reuse assertion fail once the wall clock passed it.
    executor.fetchReviewQueueEvidence.mockResolvedValue({ ...queueResult(sampleItems()), fetched_at: new Date().toISOString() })
    executor.loadEvidenceDetail.mockImplementation(async (repo, number) => evidenceDetail(repo, number, `PR ${number}`))
    useGh.mockImplementation((fn, deps = []) => {
      if (fn === executor.listPRs || fn === executor.listIssues) return ghResult([])
      if (fn === executor.getPR) return ghResult(detailPR(deps[1]))
      if (fn === executor.getRepoInfo) return ghResult({ squashMergeAllowed: true, viewerPermission: 'WRITE' })
      if (fn === executor.getPRChecks) return ghResult([])
      if (fn === executor.getBranchProtection) return ghResult({ requiredReviews: 1 })
      return ghResult(null)
    })
  })
  afterEach(() => { disarmPrefix(); resetTabSelection(); resetQueueMemory(); resetQueueSelection(); cleanup() })

  it('the Focus footer names g q queue, and the key it names opens the queue (T2, #201)', async () => {
    const view = renderWithProviders(<App repo="owner/repo" />)
    await waitForExpectation(() => expect(view.lastFrame()).toContain('Review requested'))
    await flush(30)
    const footer = view.lastFrame().split('\n').filter(Boolean).at(-1)
    const [, chord] = footer.match(/(g q)\s+queue/) || []
    expect(chord).toBe('g q')
    await press(chord.split(' ').map(k => key(k)))
    await waitForExpectation(() => expect(view.lastFrame()).toContain('Review queue'))
  })

  it('g q opens the queue and each row says why it is there', async () => {
    const view = await openQueue()
    expect(rowLine(view, 'Retry in webhook sender')).toContain('review requested of you')
    expect(rowLine(view, 'New form lib')).toContain('via team @acme/core')
    expect(view.lastFrame()).toMatch(/why\s+review requested of you/)
    expect(executor.fetchReviewQueueEvidence).toHaveBeenCalledTimes(1)
  })

  it('g q estimates visible rows, finishing large PRs only on focus and reusing the result', async () => {
    const items = sampleItems().slice(0, 2)
    const source = { path: 'src/a.js', additions: 60, deletions: 20 }
    const lock = { path: 'yarn.lock', additions: 1000, deletions: 0 }
    items[0].filePage = { nodes: [source, lock], pageInfo: { hasNextPage: false } }
    items[1].filePage = { nodes: [source], pageInfo: { hasNextPage: true, endCursor: 'C1' } }
    executor.fetchReviewQueueEvidence.mockResolvedValueOnce(queueResult(items))
    executor.listPRFilesPage.mockResolvedValue({ headRefOid: items[1].context.head.value, files: [{ ...source, path: 'b' }], hasNextPage: false })
    const view = await openQueue()
    expect(view.lastFrame()).toContain('estimate 80 lines · 1 file · ~4 min · 1 lockfile')
    expect(view.lastFrame()).toContain('focus to load more files')
    expect(executor.listPRFilesPage).not.toHaveBeenCalled()
    await press([key('j')])
    await waitForExpectation(() => expect(view.lastFrame()).toContain('estimate 160 lines · 2 files · ~9 min'))
    expect(executor.listPRFilesPage).toHaveBeenCalledWith('acme/ledger', 88, expect.objectContaining({ after: 'C1' }))
    await press([key('k'), key('j')])
    expect(executor.listPRFilesPage).toHaveBeenCalledTimes(1)
  })

  it('budgets one read per remaining 100-file page and none again in detail for 3,000 files', async () => {
    const item = sampleItems()[0]
    const headRefOid = item.context.head.value
    const files = start => Array.from({ length: 100 }, (_, i) => ({
      path: (i === 0 ? 'dist/' : 'src/') + (start + i) + '.js', additions: 1, deletions: 1,
    }))
    const first = { files: files(0), headRefOid, hasNextPage: true, endCursor: '100' }
    item.facts.diff.value.changed_files = 3000
    item.filePage = { nodes: first.files, pageInfo: { hasNextPage: true, endCursor: '100' } }
    executor.fetchReviewQueueEvidence.mockResolvedValueOnce(queueResult([item]))
    const cursors = []
    executor.listPRFilesPage.mockImplementation(async (_repo, _number, options) => {
      if (!options?.after) return first
      const start = Number(options.after)
      cursors.push(start)
      return { files: files(start), headRefOid, hasNextPage: start < 2900, endCursor: String(start + 100) }
    })
    const view = await openQueue()
    const expected = 'estimate 5940 lines · 2970 files · ~1040 min · 30 generated'
    await waitForExpectation(() => expect(view.lastFrame()).toContain(expected))
    expect(cursors).toEqual(Array.from({ length: 29 }, (_, i) => (i + 1) * 100))
    await press([ENTER])
    await waitForExpectation(() => expect(view.lastFrame()).toContain('2 Commits'))
    const normal = useGh.getMockImplementation()
    const pr = { ...detailPR(412), headRefOid, files: first.files, changedFiles: 3000 }
    useGh.mockImplementation((fn, deps) => {
      if (fn === executor.getPR) return ghResult(pr)
      if (fn === listPRDiffFiles) return ghResult(first)
      return normal(fn, deps)
    })
    await press([ENTER])
    await waitForExpectation(() => expect(view.lastFrame()).toContain(expected))
    expect(cursors).toHaveLength(29)
  })

  it('reuses cursor pages after leaving a large PR during a read', async () => {
    const items = sampleItems().slice(0, 2)
    const headRefOid = items[0].context.head.value
    const file = path => ({ path, additions: 5, deletions: 0 })
    items[0].filePage = { nodes: [file('a')], pageInfo: { hasNextPage: true, endCursor: 'interrupted' } }
    items[1].filePage = { nodes: [file('b'), file('c')], pageInfo: { hasNextPage: false } }
    executor.fetchReviewQueueEvidence.mockResolvedValueOnce(queueResult(items))
    let finish
    executor.listPRFilesPage.mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
    const view = await openQueue()
    await waitForExpectation(() => expect(executor.listPRFilesPage).toHaveBeenCalledTimes(1))
    await press([key('j')])
    finish({ headRefOid, files: [file('d')], hasNextPage: false })
    await flush(20)
    await press([key('k')])
    await waitForExpectation(() => expect(view.lastFrame()).toContain('estimate 10 lines · 2 files · ~1 min'))
    await waitForExpectation(() => expect(view.lastFrame()).not.toContain('loading more files'))
    expect(executor.listPRFilesPage).toHaveBeenCalledTimes(1)
    expect(view.lastFrame().match(/estimate 10 lines/g)).toHaveLength(2)
  })

  it('refuses to combine pages across a push', async () => {
    const items = sampleItems().slice(0, 1)
    const file = { path: 'a', additions: 2, deletions: 0 }
    items[0].filePage = { nodes: [file], pageInfo: { hasNextPage: true, endCursor: 'moved' } }
    executor.fetchReviewQueueEvidence.mockResolvedValueOnce(queueResult(items))
    executor.listPRFilesPage.mockResolvedValueOnce({ headRefOid: 'd'.repeat(40), files: [{ ...file, path: 'b' }], hasNextPage: false })
    const view = await openQueue()
    await waitForExpectation(() => expect(executor.listPRFilesPage).toHaveBeenCalledTimes(1))
    await waitForExpectation(() => expect(view.lastFrame()).toContain('estimate incomplete'))
    expect(view.lastFrame()).not.toContain('~1 min')
  })

  it('digits jump from the queue to that pane, as from the other lists (#767)', async () => {
    const view = await openQueue()
    await press([key('2')])
    await waitForExpectation(() => expect(view.lastFrame()).not.toContain('Review queue'))
    expect(view.lastFrame()).toContain('Pull Requests')
    // 1 is the pane the app started on: it still leaves the queue.
    await press([key('1'), key('g'), key('q')])
    await waitForExpectation(() => expect(view.lastFrame()).toContain('Review queue'))
    await press([key('1')])
    await waitForExpectation(() => expect(view.lastFrame()).toContain('Review requested'))
    expect(view.lastFrame()).not.toContain('Review queue')
  })

  it('a digit typed in the queue find box is text, not a pane jump (#767)', async () => {
    const view = await openQueue()
    await press([key('/'), key('2')])
    expect(view.lastFrame()).toContain('Review queue')
  })

  it('Enter opens the evidence view of that PR, Esc returns to the same group and row', async () => {
    const view = await openQueue()
    await press([key('j'), key(']'), key(']'), ENTER]) // Start here, then Review, then CI failing
    await waitForExpectation(() => expect(executor.loadEvidenceDetail).toHaveBeenCalled())
    expect(executor.loadEvidenceDetail.mock.calls[0].slice(0, 2)).toEqual(['acme/platform', 409])
    await waitForExpectation(() => expect(view.lastFrame()).toContain('acme/platform#409'))
    expect(view.lastFrame()).toContain('read-only')
    expect(view.lastFrame()).toContain('back to queue')
    expect(useGh).not.toHaveBeenCalledWith(executor.getPR, expect.anything())
    await press([ESC])
    await waitForExpectation(() => expect(view.lastFrame()).toContain('Review queue'))
    expect(rowLine(view, 'Shard the worker queue')).toContain('▶')
    // coming back reuses the loaded rows instead of a second round trip
    expect(executor.fetchReviewQueueEvidence).toHaveBeenCalledTimes(1)
  })

  // These two tests open whichever row the queue's cursor is on, so they hold whatever the queue's
  // default group and ranking are: the PR is read back from the evidence call it made.
  const cursorRow = view => (view.lastFrame().split('\n').find(l => l.includes('▶')) || '').trim()
  async function openCursorRow(view) {
    const queueRow = cursorRow(view)
    expect(queueRow).not.toBe('')
    await press([ENTER])
    await waitForExpectation(() => expect(executor.loadEvidenceDetail).toHaveBeenCalled())
    const [repo, number] = executor.loadEvidenceDetail.mock.calls[0]
    await waitForExpectation(() => expect(view.lastFrame()).toContain(`${repo}#${number}`))
    return { queueRow, repo, number }
  }

  it('evidence -> diff -> Esc returns to the evidence view, then Esc to the queue', async () => {
    const view = await openQueue()
    const { queueRow, repo, number } = await openCursorRow(view)
    await waitForExpectation(() => expect(view.lastFrame()).toContain('2 Commits'))
    // Move to a row further down: the round trip must come back to it (2 = Commits, then head -> inspected -> read).
    await press([key('2'), key('j'), key('j')])
    const picked = view.lastFrame().split('\n').find(l => / > /.test(l)) || ''
    expect(picked).toMatch(/>\s+read\s+\d+s ago/)
    await press([key('d')])
    // The diff is handed the reading it was opened from, so it can show the evidence beside the patch.
    await waitForExpectation(() => expect(view.lastFrame()).toContain(`PR DIFF ${number} read-only evidence of head2aaaa`))
    // ? in the read-only diff lists no key the diff refuses (#127): no write verb, no comment, no AI review.
    await press([key('?')])
    await waitForExpectation(() => expect(view.lastFrame()).toContain('Keyboard Reference'))
    const help = view.lastFrame()
    expect(help).toContain('Toggle the file tree')
    expect(help).not.toMatch(/Approve sel|Merge sel|Request chan|Comment on|Edit your|Delete your|AI code rev|Open the comm/)
    await press([key('?')])
    await waitForExpectation(() => expect(view.lastFrame()).not.toContain('Keyboard Reference'))
    await press([ESC])
    await waitForExpectation(() => expect(view.lastFrame()).toContain(`${repo}#${number}`))
    expect(view.lastFrame()).not.toContain('PR DIFF')
    // Same row under the cursor, the same reading (fresh, so no second read) and the same inspected head.
    await waitForExpectation(() => expect(view.lastFrame().split('\n').find(l => / > /.test(l)) || '').toMatch(/>\s+read\s+\d+s ago/))
    expect(view.lastFrame()).toContain('why: How long ago these facts were read')
    expect(executor.loadEvidenceDetail).toHaveBeenCalledTimes(1)
    expect(view.lastFrame()).toContain('same head as when you opened this')
    await press([ESC])
    await waitForExpectation(() => expect(view.lastFrame()).toContain('Review queue'))
    await waitForExpectation(() => expect(cursorRow(view)).toBe(queueRow))
    // Coming back to the queue ends the inspection: opening the PR again reads it afresh from the top.
    await press([ENTER])
    await waitForExpectation(() => expect(executor.loadEvidenceDetail).toHaveBeenCalledTimes(2))
    expect(executor.loadEvidenceDetail.mock.calls[1].slice(0, 2)).toEqual([repo, number])
    expect(executor.loadEvidenceDetail.mock.calls[1][2]).toMatchObject({ inspectedHead: null })
  })

  it('a diff opened from the evidence after the reading went stale reads again, still against the inspected head', async () => {
    const old = new Date(Date.now() - 5 * 60_000).toISOString()
    executor.loadEvidenceDetail.mockImplementationOnce(async (repo, number) => {
      const d = evidenceDetail(repo, number, `PR ${number}`)
      return { ...d, record: { ...d.record, fetched_at: old } }
    })
    const view = await openQueue()
    const { number } = await openCursorRow(view)
    await waitForExpectation(() => expect(view.lastFrame()).toContain('older than a minute'))
    await press([key('d')])
    await waitForExpectation(() => expect(view.lastFrame()).toContain(`PR DIFF ${number} read-only`))
    executor.loadEvidenceDetail.mockImplementationOnce(async (repo, n) => {
      const d = evidenceDetail(repo, n, `PR ${n}`)
      return { ...d, head: { state: 'stale', inspected: 'head2aaaa', current: 'head3bbbb' } }
    })
    await press([ESC])
    await waitForExpectation(() => expect(view.lastFrame()).toContain('head changed since you opened this'))
    expect(executor.loadEvidenceDetail).toHaveBeenCalledTimes(2)
    expect(executor.loadEvidenceDetail.mock.calls[1][2]).toMatchObject({ inspectedHead: 'head2aaaa' })
  })

  it('Enter in the evidence view reaches the full PR detail, Esc from there returns to the queue', async () => {
    const view = await openQueue()
    await press([key('j'), key(']'), key(']'), ENTER]) // Start here, then Review, then CI failing
    await waitForExpectation(() => expect(view.lastFrame()).toContain('2 Commits'))
    // Leaving the read-only review for management is a labelled transition (#201 reconciliation).
    expect(view.lastFrame()).toMatch(/\[Enter\] manage/)
    await press([ENTER])
    await waitForExpectation(() => expect(view.lastFrame()).toContain('body 409'))
    await press([ESC])
    await waitForExpectation(() => expect(view.lastFrame()).toContain('Review queue'))
    expect(rowLine(view, 'Shard the worker queue')).toContain('▶')
  })

  it('r in detail retries a failed cursor even when the PR head and metadata are unchanged', async () => {
    const view = await openQueue()
    await press([ENTER])
    await waitForExpectation(() => expect(view.lastFrame()).toContain('2 Commits'))
    const pr = { ...detailPR(412), files: [{ path: 'a', additions: 1, deletions: 0 }], changedFiles: 2 }
    const page = { files: pr.files, headRefOid: pr.headRefOid, hasNextPage: true, endCursor: 'retry' }
    const normal = useGh.getMockImplementation()
    useGh.mockImplementation((fn, deps) => {
      if (fn === executor.getPR) return ghResult(pr)
      if (fn === listPRDiffFiles) return ghResult(page)
      return normal(fn, deps)
    })
    let attempts = 0
    executor.listPRFilesPage.mockImplementation(async (_repo, _number, options) => {
      if (options?.after !== 'retry') return page
      if (++attempts === 1) throw new Error('offline')
      return { headRefOid: pr.headRefOid, hasNextPage: false, files: [{ path: 'b', additions: 2, deletions: 1 }] }
    })
    await press([ENTER])
    await waitForExpectation(() => expect(view.lastFrame()).toContain('estimate incomplete'))
    await press([key('r')])
    await waitForExpectation(() => expect(view.lastFrame()).toContain('estimate 4 lines · 2 files · ~1 min'))
  })

  it('q returns to the pane the queue was opened from', async () => {
    const view = await openQueue()
    await press([key('q')])
    await waitForExpectation(() => expect(view.lastFrame()).toContain('Review requested'))
    expect(view.lastFrame()).not.toContain('Review queue')
  })

  // #750: the queue is a view over the pane it was opened from, so `g h` from a queue opened on Focus
  // found "already home" and left the queue open. Every go-to key must leave the queue.
  it.each([
    ['h'], ['p'], ['i'], ['b'], ['a'], ['n'],
  ])('g %s leaves the queue opened from Focus (#750)', async (k) => {
    const view = await openQueue()
    await press([key('g'), key(k)])
    await waitForExpectation(() => expect(view.lastFrame()).not.toContain('Review queue'))
  })

  it('g h leaves the queue while a kept find filter is active (#750)', async () => {
    const view = await openQueue()
    await press([key('/'), ...'shard'.split('').map(ch => key(ch)), ENTER])
    await press([key('g'), key('h')])
    await waitForExpectation(() => expect(view.lastFrame()).not.toContain('Review queue'))
  })

  it('find (/) -> evidence -> Esc keeps the filter and the row; Esc clears the filter, then leaves the queue', async () => {
    const view = await openQueue()
    await press([key('/'), ...'shard'.split('').map(ch => key(ch)), ENTER])
    expect(rowLine(view, 'Shard the worker queue')).toContain('▶')
    expect(view.lastFrame()).not.toContain('Retry in webhook sender')
    // typed letters went to the box, not to the app (no pane switch, no scope cycle, no quit)
    expect(view.lastFrame()).toContain('Review queue')
    await press([ENTER])
    await waitForExpectation(() => expect(view.lastFrame()).toContain('acme/platform#409'))
    await press([ESC])
    await waitForExpectation(() => expect(view.lastFrame()).toContain('Review queue'))
    expect(rowLine(view, 'Shard the worker queue')).toContain('▶')
    expect(view.lastFrame()).toContain('find "shard": 1 of 7 loaded match')
    expect(view.lastFrame()).not.toContain('Retry in webhook sender')
    await press([ESC])
    await waitForExpectation(() => expect(view.lastFrame()).toContain('Retry in webhook sender'))
    expect(view.lastFrame()).toContain('Review queue')
    await press([ESC])
    await waitForExpectation(() => expect(view.lastFrame()).not.toContain('Review queue'))
    expect(executor.fetchReviewQueueEvidence).toHaveBeenCalledTimes(1)
  })

  it('S, K and f open the story, collisions and why-red of the row; Esc returns with filter, group and row kept (#177)', async () => {
    useGh.mockImplementation((fn, deps = []) => {
      if (fn === executor.getPRChecks) return ghResult([{ name: 'test', conclusion: 'FAILURE' }, { name: 'lint', conclusion: 'SUCCESS' }])
      if (fn === executor.listPRs || fn === executor.listIssues) return ghResult([])
      if (fn === executor.getPR) return ghResult(detailPR(deps[1]))
      return ghResult(null)
    })
    const view = await openQueue()
    await press([key('/'), ...'shard'.split('').map(ch => key(ch)), ENTER])
    expect(rowLine(view, 'Shard the worker queue')).toContain('▶')
    for (const [k, shown] of [['S', 'STORY acme/platform#409'], ['K', 'COLLISIONS acme/platform#409'], ['f', 'WHY RED acme/platform#409 base main checks 2']]) {
      await press([key(k)])
      await waitForExpectation(() => expect(view.lastFrame()).toContain(shown))
      // From the queue, why-red offers no diff key: the queue is a read-only review context.
      expect(view.lastFrame()).not.toContain('with diff')
      await press([ESC])
      await waitForExpectation(() => expect(view.lastFrame()).toContain('Review queue'))
      expect(rowLine(view, 'Shard the worker queue')).toContain('▶')
      expect(view.lastFrame()).toContain('find "shard": 1 of 7 loaded match')
    }
    expect(useGh).not.toHaveBeenCalledWith(executor.getPR, expect.anything())
    expect(executor.fetchReviewQueueEvidence).toHaveBeenCalledTimes(1)
  })

  it('the story opened from a row opens the read-only diff, and Esc walks back diff -> story -> queue', async () => {
    const view = await openQueue()
    await press([key('S')])
    await waitForExpectation(() => expect(view.lastFrame()).toContain('STORY acme/platform#412'))
    await press([ENTER])
    await waitForExpectation(() => expect(view.lastFrame()).toContain('PR DIFF 412 read-only'))
    await press([ESC])
    await waitForExpectation(() => expect(view.lastFrame()).toContain('STORY acme/platform#412'))
    await press([ESC])
    await waitForExpectation(() => expect(view.lastFrame()).toContain('Review queue'))
    expect(rowLine(view, 'Retry in webhook sender')).toContain('▶')
  })

  it('q closes the ? help and leaves the queue open; Esc too (#760)', async () => {
    const view = await openQueue()
    for (const close of [key('q'), ESC]) {
      await press([key('?')])
      await waitForExpectation(() => expect(view.lastFrame()).toContain('Keyboard Reference'))
      await press([close])
      await waitForExpectation(() => expect(view.lastFrame()).not.toContain('Keyboard Reference'))
      expect(view.lastFrame()).toContain('Review queue')
      expect(view.lastFrame()).toContain('Retry in webhook sender')
    }
  })

  it('the footer and ? help list the queue keys, g q, and no write verb', async () => {
    const view = await openQueue()
    const footer = view.lastFrame()
    expect(footer).toMatch(/Enter\s+open/)
    expect(footer).toMatch(/o\s+browser/)
    expect(footer).toMatch(/\]\s+group/)
    expect(footer).toMatch(/\+\s+more/)
    await press([key('?')])
    await waitForExpectation(() => expect(view.lastFrame()).toContain('Keyboard Reference'))
    const help = view.lastFrame()
    expect(help).toContain('Next status')
    expect(help).toMatch(/1-9\s+jump to pane/) // #767
    expect(help).toContain('Open the selected')
    expect(help).toContain('Load the next page')
    // The row views (#177): story and collisions always, why-red only for a red row.
    expect(help).toMatch(/S\s+Review story of the/)
    expect(help).toMatch(/K\s+Show open PRs that/)
    // The cursor row's CI is green, so f (why red) is not offered.
    expect(help).not.toMatch(/\bf\s+Why is CI red/)
    expect(help).toContain('Keyboard Reference — Queue view')
    expect(help).not.toContain('Approve')
    expect(help).not.toContain('Merge')
    // `/` finds in the queue (#177); no other list filter is offered.
    expect(help).toMatch(/\/\s+Search the active/)
    expect(help).not.toMatch(/Filter/)
  })
})


describe('review queue scope in the app (#177)', () => {
  const saved = { repo: process.env.GHUI_REPO, source: process.env.GHUI_REPO_SOURCE }
  beforeEach(() => {
    vi.clearAllMocks()
    executor.fetchReviewQueueEvidence.mockImplementation(async ({ scope } = {}) => {
      const rows = scope?.repos ? sampleItems().filter(i => scope.repos.includes(i.identity.repo)) : sampleItems()
      return { ...queueResult(rows), fetched_at: new Date().toISOString() }
    })
    useGh.mockImplementation(() => ghResult([]))
  })
  afterEach(() => {
    for (const [k, v] of [['GHUI_REPO', saved.repo], ['GHUI_REPO_SOURCE', saved.source]]) {
      if (v === undefined) delete process.env[k]; else process.env[k] = v
    }
    disarmPrefix(); resetTabSelection(); resetQueueMemory(); resetQueueSelection(); cleanup()
  })

  async function open() {
    const view = renderWithProviders(<App repo="acme/platform" />)
    await waitForExpectation(() => expect(view.lastFrame()).toContain('Review requested'))
    await flush(30)
    await press([key('g'), key('q')])
    await waitForExpectation(() => expect(view.lastFrame()).toContain('Review queue'))
    await flush(30)
    return view
  }

  it('launched in a clone the queue is filtered to that repo and s widens to the account', async () => {
    process.env.GHUI_REPO = 'acme/platform'
    process.env.GHUI_REPO_SOURCE = 'cwd'
    const view = await open()
    await waitForExpectation(() => expect(view.lastFrame()).toContain('Retry in webhook sender'))
    expect(view.lastFrame()).toContain('scope: repo acme/platform (from this directory)')
    expect(view.lastFrame()).not.toContain('New form lib')
    expect(executor.fetchReviewQueueEvidence.mock.calls[0][0].scope).toEqual({ repos: ['acme/platform'] })
    // the hint comes from the registry
    expect(view.lastFrame()).toMatch(/s\s+scope/)
    await press([key('s')])
    await waitForExpectation(() => expect(view.lastFrame()).toContain('scope: account'))
    await waitForExpectation(() => expect(view.lastFrame()).toContain('New form lib'))
    expect(executor.fetchReviewQueueEvidence.mock.calls[1][0].scope).toBeUndefined()
  })

  it('launched outside a clone the queue is account-wide', async () => {
    delete process.env.GHUI_REPO_SOURCE
    const view = await open()
    await waitForExpectation(() => expect(view.lastFrame()).toContain('New form lib'))
    expect(view.lastFrame()).toContain('scope: account')
    expect(executor.fetchReviewQueueEvidence.mock.calls[0][0].scope).toBeUndefined()
  })

  it('the evidence view is told about the queue\'s review request, so its Attention matches the row', async () => {
    await openQueue()
    await press([ENTER])
    await waitForExpectation(() => expect(executor.loadEvidenceDetail).toHaveBeenCalled())
    expect(executor.loadEvidenceDetail.mock.calls[0][2]).toMatchObject({ reviewRequestedOfMe: true })
    await press([ESC])
  })

  it('a round trip to the diff keeps the queue record, so the review request is not dropped from the evidence', async () => {
    const view = await openQueue()
    await press([ENTER])
    await waitForExpectation(() => expect(view.lastFrame()).toContain('2 Commits'))
    await press([key('d')])
    await waitForExpectation(() => expect(view.lastFrame()).toMatch(/PR DIFF \d+ read-only/))
    await press([ESC])
    await waitForExpectation(() => expect(view.lastFrame()).toContain('2 Commits'))
    await flush(30)
    for (const call of executor.loadEvidenceDetail.mock.calls) expect(call[2]).toMatchObject({ reviewRequestedOfMe: true })
    expect(executor.loadEvidenceDetail).toHaveBeenCalledTimes(1)
  })

  it('opening a PR and coming back keeps the chosen scope and makes no new call', async () => {
    process.env.GHUI_REPO = 'acme/platform'
    process.env.GHUI_REPO_SOURCE = 'cwd'
    executor.loadEvidenceDetail.mockImplementation(async (repo, number) => evidenceDetail(repo, number, `PR ${number}`))
    const view = await open()
    await press([key('s')])
    await waitForExpectation(() => expect(view.lastFrame()).toContain('New form lib'))
    await flush(30)
    await press([ENTER])
    await waitForExpectation(() => expect(executor.loadEvidenceDetail).toHaveBeenCalled())
    await press([ESC])
    await waitForExpectation(() => expect(view.lastFrame()).toContain('Review queue'))
    expect(view.lastFrame()).toContain('scope: account')
    expect(executor.fetchReviewQueueEvidence).toHaveBeenCalledTimes(2)
  })
})

describe('[app].default_pane = "queue": the queue is the start view (#177)', () => {
  const saved = { source: process.env.GHUI_REPO_SOURCE, startView: APP_CONFIG.startView }
  beforeEach(() => {
    vi.clearAllMocks()
    APP_CONFIG.startView = 'queue'
    executor.fetchReviewQueueEvidence.mockResolvedValue({ ...queueResult(sampleItems()), fetched_at: new Date().toISOString() })
    useGh.mockImplementation(() => ghResult([]))
  })
  afterEach(() => {
    APP_CONFIG.startView = saved.startView
    if (saved.source === undefined) delete process.env.GHUI_REPO_SOURCE; else process.env.GHUI_REPO_SOURCE = saved.source
    disarmPrefix(); resetTabSelection(); resetQueueMemory(); resetQueueSelection(); cleanup()
  })

  it('plain lazyhub opens the queue, its first frame already says it is loading, and q goes to Focus', async () => {
    delete process.env.GHUI_REPO_SOURCE
    const view = renderWithProviders(<App repo="owner/repo" />)
    expect(view.lastFrame()).toContain('Loading the review queue')
    await waitForExpectation(() => expect(view.lastFrame()).toContain('Retry in webhook sender'))
    await flush(30)
    await press([key('q')])
    await waitForExpectation(() => expect(view.lastFrame()).toContain('Review requested'))
    expect(view.lastFrame()).not.toContain('Review queue')
  })

  it('--repo, a reference or a repository switch keeps opening the pane', async () => {
    for (const source of ['flag', 'reference', 'switch']) {
      process.env.GHUI_REPO_SOURCE = source
      const view = renderWithProviders(<App repo="owner/repo" />)
      await waitForExpectation(() => expect(view.lastFrame()).toContain('Review requested'))
      expect(view.lastFrame()).not.toContain('Review queue')
      cleanup()
    }
    expect(executor.fetchReviewQueueEvidence).not.toHaveBeenCalled()
  })
})
