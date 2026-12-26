import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PRList } from '../features/prs/list.jsx'
import { IssueList } from '../features/issues/list.jsx'
import { useGh } from './useGh.js'
import { listPRsPage, listIssuesPage } from '../executor.js'
import * as platform from '../services/platform.js'
import { saveState } from '../config.js'
import { markedLinks } from './useRowMarks.js'
import { sendInput } from '../test/input-bus.js'
import { cleanup, flush, renderWithProviders, waitForExpectation } from '../test/test-helpers.jsx'

vi.mock('ink', async () => {
  const React = await import('react')
  const actual = await vi.importActual('ink')
  return { ...actual, useInput: (await import('../test/input-bus.js')).mockUseInput(React) }
})
vi.mock('./useGh.js', () => ({ useGh: vi.fn() }))
vi.mock('../services/platform.js', () => ({ openUrl: vi.fn(), copyToClipboard: vi.fn(() => Promise.resolve(true)) }))
vi.mock('../executor.js', async () => ({
  ...(await vi.importActual('../executor.js')),
  listPRsPage: vi.fn(), getPRRow: vi.fn(), getPRPreview: vi.fn(), getRepoInfo: vi.fn(),
  listIssuesPage: vi.fn(), getIssueRow: vi.fn(),
  reviewPR: vi.fn(), mergePR: vi.fn(), closePR: vi.fn(), checkoutBranch: vi.fn(), addPRComment: vi.fn(), closeIssue: vi.fn(),
}))

const pr = (number) => ({ number, title: `PR ${number}`, state: 'OPEN', author: { login: 'a' }, labels: [], reviewRequests: [], assignees: [], mergeable: 'MERGEABLE', url: `https://example.test/pull/${number}`, updatedAt: '2026-01-01T00:00:00Z' })
const issue = (number) => ({ number, title: `Issue ${number}`, state: 'OPEN', author: { login: 'a' }, labels: [], assignees: [], url: `https://example.test/issues/${number}`, updatedAt: '2026-01-01T00:00:00Z' })
const gh = (data) => ({ data, loading: false, error: null, refetch: vi.fn(), isStale: false })
const page = (items) => ({ items, hasNextPage: false, endCursor: null, totalCount: items.length })
const ESC = { escape: true }

beforeEach(() => {
  vi.clearAllMocks()
  saveState({ prFilters: {}, issueFilters: {}, prScope: 'all' })
  useGh.mockImplementation((fn) => {
    if (fn === listPRsPage) return gh(page([pr(1), pr(2), pr(3)]))
    if (fn === listIssuesPage) return gh(page([issue(11), issue(12), issue(13)]))
    return gh(null)
  })
})
afterEach(() => cleanup())

// The PR list keeps its cursor across mounts (pane state); each test starts on the first row.
const mountPRs = async () => {
  const view = renderWithProviders(<PRList repo="o/a" listHeight={10} innerWidth={80} onSelectPR={() => {}} onOpenDiff={() => {}} />)
  await flush(20)
  await keys('k', 'k', 'k')
  return view
}
const mountIssues = () => renderWithProviders(<IssueList repo="o/a" listHeight={10} innerWidth={80} onSelectIssue={() => {}} />)
const keys = async (...list) => { for (const k of list) { await (typeof k === 'string' ? sendInput(k) : sendInput('', k)); await flush(15) } }

describe('markedLinks', () => {
  it('returns the marked rows in list order and skips rows without a link', () => {
    const rows = [pr(1), { ...pr(2), url: '' }, pr(3)]
    expect(markedLinks(rows, new Set([3, 2, 1]))).toEqual(['https://example.test/pull/1', 'https://example.test/pull/3'])
  })
})

describe('PR list marks (#314)', () => {
  it('v marks the row and steps down; y copies every marked link at once', async () => {
    const view = await mountPRs()
    await flush(20)
    await keys('v', 'j', 'v')
    await waitForExpectation(() => expect(view.lastFrame()).toContain('2 marked'))
    expect(view.lastFrame()).toContain('◆#1')
    expect(view.lastFrame()).toContain('◆#3')
    expect(view.lastFrame()).not.toContain('◆#2')
    await keys('y')
    expect(platform.copyToClipboard).toHaveBeenCalledWith('https://example.test/pull/1\nhttps://example.test/pull/3')
    await waitForExpectation(() => expect(view.lastFrame()).toContain('Copied 2 links'))
  })

  it('v on a marked row unmarks it; without marks y copies the cursor row only', async () => {
    const view = await mountPRs()
    await flush(20)
    await keys('v', 'k', 'v')
    expect(view.lastFrame()).not.toContain('marked')
    // The second v stepped the cursor to #2: y copies that row alone.
    await keys('y')
    expect(platform.copyToClipboard).toHaveBeenCalledWith('https://example.test/pull/2')
  })

  it('Esc clears the marks', async () => {
    const view = await mountPRs()
    await flush(20)
    await keys('v', ESC)
    expect(view.lastFrame()).not.toContain('◆#1')
    expect(view.lastFrame()).toContain('marks cleared')
  })

  it('a filter or scope change clears the marks', async () => {
    const view = await mountPRs()
    await flush(20)
    await keys('v')
    expect(view.lastFrame()).toContain('1 marked')
    await keys('f')
    expect(view.lastFrame()).not.toContain('marked')
    await keys('f', 'f', 'v', 's')
    expect(view.lastFrame()).not.toContain('marked')
  })

  it('write keys act on the cursor row only, never on the marked rows', async () => {
    const view = await mountPRs()
    await flush(20)
    await keys('v', 'v')
    // Marked #1 and #2; the cursor is on #3.
    await keys('a')
    await waitForExpectation(() => expect(view.lastFrame()).toContain('Approve PR #3'))
    expect(view.lastFrame()).not.toMatch(/PR #1\b|PR #2\b/)
  })
})

describe('issue list marks (#314)', () => {
  it('v marks, y copies the marked links, a filter change clears them', async () => {
    const view = mountIssues()
    await flush(20)
    await keys('v', 'v')
    await waitForExpectation(() => expect(view.lastFrame()).toContain('2 marked'))
    await keys('y')
    expect(platform.copyToClipboard).toHaveBeenCalledWith('https://example.test/issues/11\nhttps://example.test/issues/12')
    await keys('C')
    expect(view.lastFrame()).not.toContain('marked')
  })

  it('Esc clears the marks; close (X) targets the cursor row', async () => {
    const view = mountIssues()
    await flush(20)
    await keys('v', ESC)
    expect(view.lastFrame()).not.toContain('1 marked')
    // #12 is marked and the cursor stepped to #13: close asks about #13 only.
    await keys('v', 'X')
    await waitForExpectation(() => expect(view.lastFrame()).toContain('Close issue #13'))
    expect(view.lastFrame()).not.toMatch(/#1[12]\b/)
  })
})
