/**
 * palette-actions.e2e.test.jsx -- every command palette action does what its key does (#709).
 *
 * Each case drives the real App twice, from a fresh render each time: once with the action's key,
 * once through `:` and the action's label, and requires the same effect: the same screen, the same
 * gh read count, the same clipboard write, the same scope label. The palette used to act on the
 * App's selected item (null in a list), and Show Help, Refresh and Cycle PR Scope were not wired.
 */

import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Text } from 'ink'
import { sendInput } from './test/input-bus.js'
import { App } from './app.jsx'
import { useGh } from './hooks/useGh.js'
import * as executor from './executor.js'
import { disarmPrefix } from './config/keymap.js'
import { saveState } from './config.js'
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
  return { ...actual, loadConfig: () => ({ ...base, panes: ['prs', 'issues', 'branches', 'actions', 'notifications'], defaultPane: 'prs' }) }
})
vi.mock('./hooks/useLayout.js', () => ({
  useLayout: () => ({
    cols: 120, rows: 40, sidebarWidth: 18, previewWidth: 40, borderStyle: 'round',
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
  return { PRDiff: ({ prNumber }) => <Text>{`PR DIFF ${prNumber}`}</Text> }
})

vi.mock('./executor.js', async () => {
  const actual = await vi.importActual('./executor.js')
  const fns = [
    'listPRsPage', 'getPRRow', 'getPRPreview', 'getPR', 'getRepoInfo', 'getPRChecks', 'getBranchProtection', 'listPRs', 'listIssues', 'listIssuesPage',
    'getIssue', 'getIssueHeader', 'listIssueTimelinePage', 'listLabels', 'listCollaborators', 'listRuns', 'listBranches', 'getCurrentBranch',
    'fetchReviewQueueEvidence', 'loadEvidenceDetail', 'listPRFilesPage', 'searchOwnsState', 'validatePRSearch',
  ]
  return {
    ...Object.fromEntries(fns.map(name => [name, vi.fn()])), classifyGhFailure: () => ({ cause: 'x' }),
    evidenceRows: actual.evidenceRows, createEvidenceCache: actual.createEvidenceCache, returnTarget: actual.returnTarget,
  }
})

const PR = {
  number: 412, title: 'Retry in webhook sender', body: 'Adds retries.', state: 'OPEN', isDraft: false, mergeable: 'MERGEABLE',
  mergeStateStatus: 'CLEAN', baseRefName: 'main', headRefName: 'feature/retry', headRefOid: 'a'.repeat(40),
  url: 'https://example.test/pr/412', files: [], labels: [], assignees: [], reviews: [], reviewRequests: [],
  author: { login: 'alice' }, autoMergeRequest: null, statusCheckRollup: [],
}
const ISSUE = {
  number: 11, title: 'Crash on startup', state: 'OPEN', updatedAt: '2026-06-06T10:00:00Z', author: { login: 'alice' },
  labels: [], assignees: [], url: 'https://example.test/issues/11',
}

// One refetch spy per list read, so "how many gh reads did Refresh make" is a count.
const refetches = { prs: vi.fn(), issues: vi.fn() }
const ghResult = (data, refetch = vi.fn()) => ({ data, loading: false, error: null, refetch, mutate: vi.fn(), isStale: false })

const key = (input, flags = {}) => ({ input, key: flags })
const ENTER = key('', { return: true })
const TAB = key('', { tab: true })
async function press(steps) { for (const step of steps) { await sendInput(step.input, step.key); await flush(15) } }
async function type(text) { for (const ch of text) { await sendInput(ch); await flush(5) } }

/** The palette: `:`, the typed label, Enter. */
async function palette(label, { tabComplete = false, then = '' } = {}) {
  await press([key(':')])
  await type(label)
  if (tabComplete) { await press([TAB]); await type(then) }
  await press([ENTER])
  await flush(30)
}

const DETAIL_PR = { ...PR }
function wireGh() {
  executor.getPRRow.mockResolvedValue({ ...PR })
  executor.fetchReviewQueueEvidence.mockResolvedValue({ ...queueResult(sampleItems()), fetched_at: new Date().toISOString() })
  executor.validatePRSearch.mockImplementation(text => String(text || '').trim())
  useGh.mockImplementation((fn, deps = []) => {
    if (fn === executor.listPRsPage) return ghResult({ items: [PR], hasNextPage: false, endCursor: null, totalCount: 1 }, refetches.prs)
    if (fn === executor.listIssuesPage) return ghResult({ items: [ISSUE], hasNextPage: false, endCursor: null, totalCount: 1 }, refetches.issues)
    if (fn === executor.getPR) return ghResult({ ...DETAIL_PR, number: deps[1] })
    if (fn === executor.getRepoInfo) return ghResult({ squashMergeAllowed: true, viewerPermission: 'WRITE' })
    if (fn === executor.getBranchProtection) return ghResult({ requiredReviews: 1 })
    if (fn === executor.getIssue || fn === executor.getIssueHeader) return ghResult({ ...ISSUE, number: deps[1], body: 'b', comments: [] })
    return ghResult(null)
  })
}

/** Renders the App on the pane, runs `act`, and reports what the user and gh saw. */
async function observe({ pane, setup = [], act }) {
  vi.clearAllMocks()
  saveState({ prScope: 'all', prFilters: {}, smartEnter: false })
  resetQueueMemory(); resetQueueSelection(); resetTabSelection()
  wireGh()
  const view = renderWithProviders(<App repo="owner/repo" />)
  await waitForExpectation(() => expect(view.lastFrame()).toContain('Retry in webhook sender'))
  await flush(30)
  if (pane === 'issues') {
    await press([key('g'), key('i')])
    await waitForExpectation(() => expect(view.lastFrame()).toContain('Crash on startup'))
  }
  if (pane === 'queue') {
    await press([key('g'), key('q')])
    await waitForExpectation(() => expect(view.lastFrame()).toContain('Review queue'))
    await waitForExpectation(() => expect(view.lastFrame()).toContain('Needs my review'))
  }
  await flush(30)
  await press(setup)
  const before = { refetchPRs: refetches.prs.mock.calls.length, refetchIssues: refetches.issues.mock.calls.length, queue: executor.fetchReviewQueueEvidence.mock.calls.length }
  await act(view)
  await flush(60)
  const frame = view.lastFrame()
  const result = {
    frame,
    prRefetches: refetches.prs.mock.calls.length - before.refetchPRs,
    issueRefetches: refetches.issues.mock.calls.length - before.refetchIssues,
    queueReads: executor.fetchReviewQueueEvidence.mock.calls.length - before.queue,
    clipboard: execaSpy.mock.calls.filter(([cmd]) => cmd === 'pbcopy' || cmd === 'xclip' || cmd === 'wl-copy' || cmd === 'clip').map(([, , opts]) => opts?.input),
    detailReads: useGh.mock.calls.filter(([fn]) => fn === executor.getPR).map(([, deps]) => deps[1]),
  }
  cleanup()
  disarmPrefix()
  return result
}

const normalize = frame => frame.split('\n').map(l => l.trimEnd()).join('\n')

describe('command palette actions match their keys (#709)', () => {
  beforeEach(() => {
    saveState({ prScope: 'all', prFilters: {}, smartEnter: false })
    resetQueueMemory(); resetQueueSelection(); resetTabSelection()
  })
  afterEach(() => { disarmPrefix(); resetTabSelection(); resetQueueMemory(); resetQueueSelection(); cleanup() })

  describe('PR list', () => {
    it('Open PR Detail opens the highlighted PR like Enter', async () => {
      const byKey = await observe({ act: () => press([ENTER]) })
      const byPalette = await observe({ act: () => palette('Open PR Detail') })
      expect(byPalette.detailReads).toContain(412)
      expect(normalize(byPalette.frame)).toBe(normalize(byKey.frame))
      expect(byPalette.frame).not.toContain('Open PR Detail')
    })

    it('Open PR Diff opens the highlighted PR diff like d', async () => {
      const byKey = await observe({ act: () => press([key('d')]) })
      const byPalette = await observe({ act: () => palette('Open PR Diff') })
      expect(byKey.frame).toContain('PR DIFF 412')
      expect(normalize(byPalette.frame)).toBe(normalize(byKey.frame))
    })

    it('Copy PR URL copies the highlighted PR URL like y', async () => {
      const byKey = await observe({ act: () => press([key('y')]) })
      const byPalette = await observe({ act: () => palette('Copy PR URL') })
      expect(byKey.clipboard).toEqual(['https://example.test/pr/412'])
      expect(byPalette.clipboard).toEqual(byKey.clipboard)
      expect(byPalette.frame).not.toContain('Copy PR URL')
    })

    it('Refresh reads once, like r', async () => {
      const byKey = await observe({ act: () => press([key('r')]) })
      const byPalette = await observe({ act: () => palette('Refresh') })
      expect(byKey.prRefetches).toBe(1)
      expect(byPalette.prRefetches).toBe(byKey.prRefetches)
      expect(byPalette.frame).not.toContain('Refresh current view')
    })

    it('Show Help opens the keyboard reference, like ?', async () => {
      const byKey = await observe({ act: () => press([key('?')]) })
      const byPalette = await observe({ act: () => palette('Show Help') })
      expect(byPalette.frame).not.toBe('')
      expect(normalize(byPalette.frame)).toBe(normalize(byKey.frame))
      expect(byPalette.frame).not.toContain('Toggle keyboard reference overlay')
    })

    it('Cycle PR Scope changes the scope like s', async () => {
      const byKey = await observe({ act: () => press([key('s')]) })
      const byPalette = await observe({ act: () => palette('Cycle PR Scope') })
      expect(byKey.frame).toContain('scope: own')
      expect(normalize(byPalette.frame)).toBe(normalize(byKey.frame))
    })

    it('Cycle PR Scope runs again from the new scope', async () => {
      const twice = await observe({ act: async () => { await palette('Cycle PR Scope'); await palette('Cycle PR Scope') } })
      expect(twice.frame).toContain('scope: reviewing')
    })

    it('Tab-completing Go to PR, then typing a number, opens that PR (F7)', async () => {
      const typed = await observe({ act: () => palette('pr 15474') })
      const completed = await observe({ act: () => palette('go to pr', { tabComplete: true, then: '15474' }) })
      expect(completed.frame).not.toContain('No matching actions')
      expect(completed.detailReads).toContain(15474)
      expect(normalize(completed.frame)).toBe(normalize(typed.frame))
    })

    it('Tab-completing Go to Issue, then typing a number, opens that issue (F7)', async () => {
      const typed = await observe({ act: () => palette('issue 17') })
      const completed = await observe({ act: () => palette('go to issue', { tabComplete: true, then: '17' }) })
      expect(completed.frame).not.toContain('No matching actions')
      expect(normalize(completed.frame)).toBe(normalize(typed.frame))
      expect(completed.frame).toContain('#17')
    })

    it('Go to PR typed in full with its number matches too', async () => {
      const full = await observe({ act: () => palette('Go to PR 15474') })
      expect(full.detailReads).toContain(15474)
    })

    it('Go to PR with no number stays open and says so', async () => {
      const bare = await observe({ act: () => palette('go to pr', { tabComplete: true }) })
      expect(bare.frame).toContain('Type a number')
      expect(bare.detailReads).not.toContain(15474)
    })
  })

  describe('issues list', () => {
    it('Open Issue opens the highlighted issue like Enter', async () => {
      const byKey = await observe({ pane: 'issues', act: () => press([ENTER]) })
      const byPalette = await observe({ pane: 'issues', act: () => palette('Open Issue') })
      expect(byKey.frame).toContain('#11')
      expect(normalize(byPalette.frame)).toBe(normalize(byKey.frame))
    })

    it('Copy Issue URL copies the highlighted issue URL like y', async () => {
      const byKey = await observe({ pane: 'issues', act: () => press([key('y')]) })
      const byPalette = await observe({ pane: 'issues', act: () => palette('Copy Issue URL') })
      expect(byKey.clipboard).toEqual(['https://example.test/issues/11'])
      expect(byPalette.clipboard).toEqual(byKey.clipboard)
    })

    it('Refresh reads once, like r', async () => {
      const byKey = await observe({ pane: 'issues', act: () => press([key('r')]) })
      const byPalette = await observe({ pane: 'issues', act: () => palette('Refresh') })
      expect(byKey.issueRefetches).toBe(1)
      expect(byPalette.issueRefetches).toBe(1)
    })

    it('Show Help opens the keyboard reference, like ?', async () => {
      const byKey = await observe({ pane: 'issues', act: () => press([key('?')]) })
      const byPalette = await observe({ pane: 'issues', act: () => palette('Show Help') })
      expect(normalize(byPalette.frame)).toBe(normalize(byKey.frame))
    })

    it('does not list PR-only actions', async () => {
      const listed = await observe({ pane: 'issues', act: async () => { await press([key(':')]); await type('PR') } })
      expect(listed.frame).not.toContain('Cycle PR Scope')
      expect(listed.frame).not.toContain('Open PR Diff')
      expect(listed.frame).not.toContain('Copy PR URL')
    })
  })

  describe('review queue', () => {
    it('Open PR opens the focused row like Enter', async () => {
      const byKey = await observe({ pane: 'queue', act: () => press([ENTER]) })
      const byPalette = await observe({ pane: 'queue', act: () => palette('Open PR') })
      expect(byKey.frame).not.toContain('Review queue')
      expect(normalize(byPalette.frame)).toBe(normalize(byKey.frame))
    })

    it('Refresh reads the queue once, like r', async () => {
      const byKey = await observe({ pane: 'queue', act: () => press([key('r')]) })
      const byPalette = await observe({ pane: 'queue', act: () => palette('Refresh') })
      expect(byKey.queueReads).toBeGreaterThan(0)
      expect(byPalette.queueReads).toBe(byKey.queueReads)
    })

    it('Show Help opens the keyboard reference, like ?', async () => {
      const byKey = await observe({ pane: 'queue', act: () => press([key('?')]) })
      const byPalette = await observe({ pane: 'queue', act: () => palette('Show Help') })
      expect(normalize(byPalette.frame)).toBe(normalize(byKey.frame))
    })

    it('lists no write and no PR-list-only action', async () => {
      const listed = await observe({ pane: 'queue', act: async () => { await press([key(':')]); await type('PR') } })
      for (const label of ['Approve PR', 'Merge PR', 'Close PR', 'Copy PR URL', 'Cycle PR Scope', 'Open PR Diff']) {
        expect(listed.frame).not.toContain(label)
      }
    })
  })

  describe('an action without its context is not listed', () => {
    it('Refresh, Cycle PR Scope and the row actions are absent where there is nothing to act on', async () => {
      const listed = await observe({ act: async () => { await press([ENTER]); await press([key(':')]) } })
      // A PR detail is open: no list to refresh, no scope to cycle, no list row to open.
      expect(listed.frame).not.toContain('Cycle PR Scope')
      expect(listed.frame).not.toContain('Open PR Detail')
    })
  })
})
