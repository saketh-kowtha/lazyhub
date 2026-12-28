/**
 * Tab pane filters reach the GitHub query (#749): every key a [[tabs]] pane accepts is in the search
 * qualifiers, the Focus first-page batch carries each pane's own filters, and issue panes get --search.
 */
import { describe, expect, it, vi, beforeEach } from 'vitest'
import { runGh } from './core.js'
import { listPRs } from './prs.js'
import { listIssues } from './issues.js'

vi.mock('./core.js', () => ({ getRepo: (r) => r, runGh: vi.fn() }))

const empty = { data: { search: { pageInfo: { hasNextPage: false }, nodes: [] } } }
const emptyBatch = n => ({ data: Object.fromEntries(Array.from({ length: n }, (_, i) => [`p${i}`, empty.data.search])) })
const arg = (args, name) => args.find(a => a.startsWith(`${name}=`))?.slice(name.length + 1)
const onlyQuery = () => arg(runGh.mock.calls[0][0], 'searchQuery')

describe('listPRs: pane filters become search qualifiers (#749)', () => {
  beforeEach(() => { vi.clearAllMocks(); runGh.mockResolvedValue(empty) })

  it('free text search is appended as a query value, not into the GraphQL text', async () => {
    await listPRs('o/r', { search: 'flaky "login" test', limit: 5 })
    const args = runGh.mock.calls[0][0]
    expect(arg(args, 'searchQuery')).toBe('repo:o/r is:pr state:open flaky "login" test')
    expect(arg(args, 'query')).not.toContain('flaky')
  })

  it('draft, changes requested and merged dates map to GitHub qualifiers', async () => {
    await listPRs('o/r', { state: 'merged', isDraft: false, hasChangesRequested: true, mergedAfter: '2026-01-02', limit: 5 })
    expect(onlyQuery()).toBe('repo:o/r is:pr is:merged draft:false review:changes_requested merged:>=2026-01-02')
  })

  it('maps true draft, no changes requested, an upper date and a date range', async () => {
    await listPRs('o/r', { isDraft: true, hasChangesRequested: false, mergedBefore: '2026-03-04' })
    expect(onlyQuery()).toBe('repo:o/r is:pr state:open draft:true -review:changes_requested merged:<=2026-03-04')
    runGh.mockClear()
    await listPRs('o/r', { mergedAfter: '2026-01-01', mergedBefore: '2026-02-01' })
    expect(onlyQuery()).toContain('merged:2026-01-01..2026-02-01')
  })

  it('refuses a bad date or a search that leaves the repository instead of sending it', async () => {
    await expect(listPRs('o/r', { mergedAfter: '2026-13-40' })).rejects.toThrow(/YYYY-MM-DD/)
    await expect(listPRs('o/r', { mergedBefore: '2026-01-01 repo:x/y' })).rejects.toThrow(/YYYY-MM-DD/)
    await expect(listPRs('o/r', { search: 'x repo:other/repo' })).rejects.toThrow(/not allowed/)
    expect(runGh).not.toHaveBeenCalled()
  })

  it('a search that names its own state replaces the pane state', async () => {
    await listPRs('o/r', { state: 'open', search: 'is:closed fix' })
    expect(onlyQuery()).toBe('repo:o/r is:pr is:closed fix')
  })

  it('two panes asked in one tick keep their own search in the one batched call', async () => {
    runGh.mockResolvedValue(emptyBatch(2))
    await Promise.all([
      listPRs('o/r', { reviewer: '@me', search: 'alpha', limit: 5 }),
      listPRs('o/r', { author: '@me', search: 'beta', isDraft: true, limit: 5 }),
    ])
    expect(runGh).toHaveBeenCalledTimes(1)
    const args = runGh.mock.calls[0][0]
    const q0 = arg(args, 'q0'), q1 = arg(args, 'q1')
    expect(q0).toBe('repo:o/r is:pr state:open review-requested:@me alpha')
    expect(q1).toBe('repo:o/r is:pr state:open author:@me draft:true beta')
    expect(q0).not.toBe(q1)
    expect(arg(args, 'query')).not.toMatch(/alpha|beta/)
  })
})

describe('listIssues: pane search reaches gh (#749)', () => {
  beforeEach(() => { vi.clearAllMocks(); runGh.mockResolvedValue([]) })

  it('passes search as one --search argument', async () => {
    await listIssues('o/r', { state: 'open', search: 'crash on start', limit: 5 })
    const args = runGh.mock.calls[0][0]
    expect(args[args.indexOf('--search') + 1]).toBe('crash on start')
  })

  it('omits --search when empty and refuses a search that leaves the repository', async () => {
    await listIssues('o/r', { search: '  ' })
    expect(runGh.mock.calls[0][0]).not.toContain('--search')
    await expect(listIssues('o/r', { search: 'x repo:a/b' })).rejects.toThrow(/Invalid issue search/)
  })
})
