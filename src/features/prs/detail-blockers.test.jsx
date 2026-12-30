import React from 'react'
import { Box } from 'ink'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PRDetail } from './detail.jsx'
import { PRDetailHeader } from './detail/Header.jsx'
import { resetGhMemoryCache } from '../../hooks/useGh.js'
import { resetCacheState } from '../../cache.js'
import { getPR, getRepoInfo, getPRChecks, getBranchProtection } from '../../executor.js'
import { mergeReadiness } from '../../review-tools/merge-readiness.js'
import { sendInput } from '../../test/input-bus.js'
import { cleanup, flush, renderWithProviders, waitForExpectation } from '../../test/test-helpers.jsx'

vi.mock('ink', async () => {
  const React = await import('react')
  return { ...await vi.importActual('ink'), useInput: (await import('../../test/input-bus.js')).mockUseInput(React) }
})
vi.mock('../../executor.js', async (original) => ({
  ...await original(), getPR: vi.fn(), getRepoInfo: vi.fn(), getPRChecks: vi.fn(), getBranchProtection: vi.fn(),
}))
// Only the full read is mocked; the detail adapter is the real one.
vi.mock('../../review-tools/merge-readiness.js', async (original) => ({ ...await original(), mergeReadiness: vi.fn() }))

// useGh keys on the function's name; vi.fn() mocks all share one, so give each its real name.
for (const [fn, name] of [[getPR, 'getPR'], [getRepoInfo, 'getRepoInfo'], [getPRChecks, 'getPRChecks'],
  [getBranchProtection, 'getBranchProtection'], [mergeReadiness, 'mergeReadiness']]) {
  Object.defineProperty(fn, 'name', { value: name })
}

const ok = { __typename: 'CheckRun', name: 'build', status: 'COMPLETED', conclusion: 'SUCCESS' }
const full = {
  number: 7, title: 'Full title', state: 'OPEN', author: { login: 'alice' }, labels: [], assignees: [],
  reviewRequests: [], isDraft: false, headRefName: 'feat', baseRefName: 'main', mergeable: 'MERGEABLE',
  mergeStateStatus: 'CLEAN', reviewDecision: 'APPROVED', latestReviews: [], statusCheckRollup: [ok],
  autoMergeRequest: null, url: 'https://x/7', updatedAt: '2026-11-01T00:00:00Z',
  body: 'The description', reviews: [], files: [],
}
// Four blockers from the detail alone: draft, behind, changes requested, a failing required check.
const blockedPR = {
  ...full, isDraft: true, mergeStateStatus: 'BEHIND', reviewDecision: 'CHANGES_REQUESTED',
  latestReviews: [{ author: { login: 'bob' }, state: 'CHANGES_REQUESTED' }],
  statusCheckRollup: [{ ...ok, conclusion: 'FAILURE' }],
}
const protectionOf = requiredChecks => ({ requiredReviews: 1, requireStatusChecks: true, requiredChecks })
const fullRead = {
  ready: false,
  blockers: [
    { kind: 'check_failing', summary: '1 required check is failing.', detail: 'build, lint' },
    { kind: 'queue', summary: 'In the merge queue at position 2.', detail: 'QUEUED' },
  ],
}

beforeEach(() => {
  resetGhMemoryCache()
  resetCacheState()
  getPR.mockResolvedValue(full)
  getPRChecks.mockResolvedValue([])
  getBranchProtection.mockResolvedValue(protectionOf(['build']))
  getRepoInfo.mockResolvedValue(null)
  mergeReadiness.mockResolvedValue(fullRead)
})
afterEach(() => { cleanup(); vi.clearAllMocks() })

// The header is the part above its rule; the body never restates merge readiness.
const head = view => view.lastFrame().split('─')[0]
const open = () => renderWithProviders(<PRDetail prNumber={7} repo="o/r" onBack={() => {}} />)

describe('merge readiness line in the PR header (#838)', () => {
  it('costs no call of its own: the line comes from the detail reads and the first frame never waits', async () => {
    let resolveProtection
    getBranchProtection.mockReturnValue(new Promise(r => { resolveProtection = r }))
    const view = open()
    await waitForExpectation(() => expect(view.lastFrame()).toContain('Full title'))
    expect(head(view)).not.toContain('Ready to merge')
    resolveProtection(protectionOf(['build']))
    await waitForExpectation(() => expect(head(view)).toContain('✓ Ready to merge'))
    expect(mergeReadiness).not.toHaveBeenCalled()
  })

  it('getPR asks for the fields the line is derived from', async () => {
    const { getPR: real } = await vi.importActual('../../executor.js')
    expect(String(real)).toContain('latestReviews')
  })

  it('shows the first two blockers and +N, and w reads the full answer, expands and folds', async () => {
    getPR.mockResolvedValue(blockedPR)
    const view = open()
    await waitForExpectation(() => expect(view.lastFrame()).toContain('Blocked by:'))
    const line = view.lastFrame().split('\n').find(l => l.includes('Blocked by:'))
    expect(line).toContain('draft')
    expect(line).toContain('behind main')
    expect(line).toContain('+2')
    expect(mergeReadiness).not.toHaveBeenCalled()
    await sendInput('w')
    await waitForExpectation(() => expect(view.lastFrame()).toContain('Blocked by 2'))
    expect(mergeReadiness).toHaveBeenCalledWith('o/r', 7)
    for (const text of ['In the merge queue at position 2.', 'build, lint']) expect(view.lastFrame()).toContain(text)
    await sendInput('w')
    await waitForExpectation(() => expect(view.lastFrame()).not.toContain('Blocked by 2'))
    expect(view.lastFrame()).toContain('Blocked by:')
  })

  it('a failed full read keeps the verdict and says the status is unavailable', async () => {
    getPR.mockResolvedValue(blockedPR)
    mergeReadiness.mockRejectedValue(new Error('boom'))
    const view = open()
    await waitForExpectation(() => expect(view.lastFrame()).toContain('Blocked by:'))
    await sendInput('w')
    await waitForExpectation(() => expect(view.lastFrame()).toContain('merge status unavailable'))
    expect(view.lastFrame()).toContain('Full title')
  })

  it('never says Ready while a full page of checks may hide more: checking until w reads them all', async () => {
    getPR.mockResolvedValue({ ...full, statusCheckRollup: Array.from({ length: 100 }, (_, i) => ({ ...ok, name: `c${i}` })) })
    mergeReadiness.mockResolvedValue({ ready: true, blockers: [] })
    const view = open()
    await waitForExpectation(() => expect(view.lastFrame()).toContain('checking…'))
    expect(head(view)).not.toContain('Ready to merge')
    await sendInput('w')
    await waitForExpectation(() => expect(head(view)).toContain('✓ Ready to merge'))
  })

  it('a merged PR shows no line and reads nothing', async () => {
    getPR.mockResolvedValue({ ...full, state: 'MERGED' })
    const view = open()
    await waitForExpectation(() => expect(view.lastFrame()).toContain('Full title'))
    await flush(20)
    expect(head(view)).not.toContain('Ready to merge')
    expect(mergeReadiness).not.toHaveBeenCalled()
  })

  it('stays one row and inside a 40-column box', async () => {
    const view = renderWithProviders(<Box width={40}><PRDetailHeader pr={blockedPR} repo="o/r" protection={protectionOf(['build'])} /></Box>)
    await waitForExpectation(() => expect(view.lastFrame()).toContain('Blocked by'))
    const lines = view.lastFrame().split('\n')
    expect(lines.filter(l => l.includes('Blocked by')).length).toBe(1)
    for (const l of lines) expect(l.length).toBeLessThanOrEqual(40)
  })
})

describe('the expanded blocker list shrinks the body (QA PRD-1)', () => {
  it('keeps the frame the same height and the counter honest while w is open and after it folds', async () => {
    const longBody = Array.from({ length: 60 }, (_, i) => `description line ${i}`).join('\n\n')
    getPR.mockResolvedValue({ ...blockedPR, body: longBody })
    const view = open()
    await waitForExpectation(() => expect(view.lastFrame()).toContain('Blocked by:'))
    const rows = () => view.lastFrame().split('\n')
    const counter = () => rows().find(r => /^\s*\d+–\d+ \/ \d+/.test(r))
    // The body rows between the header rule and the counter are exactly the ones the counter claims.
    const honest = () => {
      const lines = rows()
      const [, from, to] = /(\d+)–(\d+)/.exec(counter())
      return lines.indexOf(counter()) - lines.findIndex(l => l.includes('───')) - 1 === Number(to) - Number(from) + 1
    }
    const collapsed = rows().length
    expect(honest()).toBe(true)
    await sendInput('w')
    await waitForExpectation(() => expect(view.lastFrame()).toContain('(w to fold)'))
    expect(rows().length).toBe(collapsed)
    expect(honest()).toBe(true)
    await sendInput('w')
    await waitForExpectation(() => expect(view.lastFrame()).not.toContain('(w to fold)'))
    expect(rows().length).toBe(collapsed)
    expect(honest()).toBe(true)
  })

  it('shows merge readiness once: the body never repeats the header line', async () => {
    getPR.mockResolvedValue({ ...full, mergeStateStatus: 'BLOCKED', reviewDecision: 'REVIEW_REQUIRED' })
    const view = open()
    await waitForExpectation(() => expect(view.lastFrame()).toContain('Full title'))
    await flush(50)
    expect(view.lastFrame()).not.toMatch(/Merge\s+[✓✗●⊘]/)
  })
})

describe('computing state and the end of the body (QA PRD-3, N4)', () => {
  it('still computing is a neutral line, never Blocked', async () => {
    getPR.mockResolvedValue({ ...full, mergeable: 'UNKNOWN', mergeStateStatus: 'UNKNOWN' })
    mergeReadiness.mockResolvedValue({ ready: false, blockers: [{ kind: 'unknown', summary: 'GitHub is still computing whether this can merge. Ask again shortly.' }] })
    const view = open()
    await waitForExpectation(() => expect(head(view)).toContain('◌ Merge status: GitHub is still computing'))
    expect(head(view)).not.toContain('Blocked')
    await sendInput('w')
    await flush(40)
    expect(view.lastFrame()).not.toContain('Blocked')
  })

  it('w does nothing while no readiness line is on screen', async () => {
    getPR.mockResolvedValue({ ...full, latestReviews: undefined })
    const view = open()
    await waitForExpectation(() => expect(view.lastFrame()).toContain('Full title'))
    await sendInput('w')
    await flush(40)
    expect(view.lastFrame()).not.toContain('Blocked')
    expect(mergeReadiness).not.toHaveBeenCalled()
  })

  it('folding w at the end of the body shows as many rows as the same end of the collapsed body', async () => {
    const longBody = Array.from({ length: 60 }, (_, i) => `description line ${i}`).join('\n\n')
    getPR.mockResolvedValue({ ...blockedPR, body: longBody })
    const view = open()
    await waitForExpectation(() => expect(view.lastFrame()).toContain('Blocked by:'))
    const bodyRows = () => {
      const rows = view.lastFrame().split('\n')
      const counter = rows.findIndex(r => /^\s*\d+–\d+ \/ \d+/.test(r))
      return { counter, shown: counter - rows.findIndex(l => l.includes('───')) - 1, last: rows[counter - 1].trim() }
    }
    await sendInput('G')
    await flush(40)
    const atEnd = bodyRows()
    await sendInput('g')
    await sendInput('g')
    await flush(40)
    await sendInput('w')
    await waitForExpectation(() => expect(view.lastFrame()).toContain('(w to fold)'))
    await sendInput('G')
    await flush(40)
    await sendInput('w')
    await waitForExpectation(() => expect(view.lastFrame()).not.toContain('(w to fold)'))
    await flush(40)
    const folded = bodyRows()
    expect(folded.shown).toBe(atEnd.shown)
    expect(folded.last).toBe('description line 59')
  })
})
