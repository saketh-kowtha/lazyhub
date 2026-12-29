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
vi.mock('../../review-tools/merge-readiness.js', () => ({ mergeReadiness: vi.fn() }))

// useGh keys on the function's name; vi.fn() mocks all share one, so give each its real name.
for (const [fn, name] of [[getPR, 'getPR'], [getRepoInfo, 'getRepoInfo'], [getPRChecks, 'getPRChecks'],
  [getBranchProtection, 'getBranchProtection'], [mergeReadiness, 'mergeReadiness']]) {
  Object.defineProperty(fn, 'name', { value: name })
}

const full = {
  number: 7, title: 'Full title', state: 'OPEN', author: { login: 'alice' }, labels: [], assignees: [],
  reviewRequests: [], isDraft: false, headRefName: 'feat', baseRefName: 'main', mergeable: 'MERGEABLE',
  autoMergeRequest: null, url: 'https://x/7', updatedAt: '2026-11-01T00:00:00Z',
  body: 'The description', reviews: [], files: [], statusCheckRollup: [],
}
const ready = { ready: true, blockers: [] }
const blocked = {
  ready: false,
  blockers: [
    { kind: 'check_failing', summary: '1 required check is failing.', detail: 'build, lint' },
    { kind: 'changes_requested', summary: 'A reviewer requested changes.', detail: 'Requested by bob.' },
    { kind: 'behind', summary: 'The branch is behind main.' },
    { kind: 'review_required', summary: 'Required reviews are missing.' },
  ],
}

beforeEach(() => {
  resetGhMemoryCache()
  resetCacheState()
  getPR.mockResolvedValue(full)
  getPRChecks.mockResolvedValue([])
  getBranchProtection.mockResolvedValue(null)
  getRepoInfo.mockResolvedValue(null)
})
afterEach(() => { cleanup(); vi.clearAllMocks() })

const open = () => renderWithProviders(<PRDetail prNumber={7} repo="o/r" onBack={() => {}} />)

describe('merge readiness line in the PR header (#838)', () => {
  it('the first frame does not wait on readiness, and the line appears when it arrives', async () => {
    let resolve
    mergeReadiness.mockReturnValue(new Promise(r => { resolve = r }))
    const view = open()
    await waitForExpectation(() => expect(view.lastFrame()).toContain('Full title'))
    expect(view.lastFrame()).not.toContain('Ready to merge')
    expect(view.lastFrame()).not.toContain('Blocked by')
    expect(view.lastFrame()).not.toContain('merge status unavailable')
    resolve(ready)
    await waitForExpectation(() => expect(view.lastFrame()).toContain('✓ Ready to merge'))
  })

  it('shows Ready to merge', async () => {
    mergeReadiness.mockResolvedValue(ready)
    const view = open()
    await waitForExpectation(() => expect(view.lastFrame()).toContain('✓ Ready to merge'))
    expect(mergeReadiness).toHaveBeenCalledWith('o/r', 7)
  })

  it('shows the first two blockers and +N, and w expands and folds the full list', async () => {
    mergeReadiness.mockResolvedValue(blocked)
    const view = open()
    await waitForExpectation(() => expect(view.lastFrame()).toContain('Blocked by:'))
    const line = view.lastFrame().split('\n').find(l => l.includes('Blocked by:'))
    expect(line).toContain('1 required check is failing.')
    expect(line).toContain('A reviewer requested changes.')
    expect(line).not.toContain('The branch is behind main.')
    expect(line).toContain('+2')
    await sendInput('w')
    await waitForExpectation(() => expect(view.lastFrame()).toContain('Blocked by 4'))
    for (const text of ['The branch is behind main.', 'Required reviews are missing.', 'build, lint', 'Requested by bob.'])
      expect(view.lastFrame()).toContain(text)
    await sendInput('w')
    await waitForExpectation(() => expect(view.lastFrame()).not.toContain('Blocked by 4'))
    expect(view.lastFrame()).toContain('Blocked by:')
  })

  it('a failed read shows a quiet notice and the view stays up', async () => {
    mergeReadiness.mockRejectedValue(new Error('boom'))
    const view = open()
    await waitForExpectation(() => expect(view.lastFrame()).toContain('merge status unavailable'))
    expect(view.lastFrame()).toContain('Full title')
  })

  it('fetches nothing for a merged PR', async () => {
    getPR.mockResolvedValue({ ...full, state: 'MERGED' })
    const view = open()
    await waitForExpectation(() => expect(view.lastFrame()).toContain('Full title'))
    await flush(20)
    expect(mergeReadiness).not.toHaveBeenCalled()
  })

  it('stays one row and inside a 40-column box', async () => {
    mergeReadiness.mockResolvedValue(blocked)
    const view = renderWithProviders(<Box width={40}><PRDetailHeader pr={full} repo="o/r" /></Box>)
    await waitForExpectation(() => expect(view.lastFrame()).toContain('Blocked by'))
    const lines = view.lastFrame().split('\n')
    expect(lines.filter(l => l.includes('Blocked by')).length).toBe(1)
    for (const l of lines) expect(l.length).toBeLessThanOrEqual(40)
  })
})
