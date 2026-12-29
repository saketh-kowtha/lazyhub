// #836: merged PRs through the real runGh() and the fixture gh shim (test/support/gh-shim/merged-prs.mjs).
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

vi.mock('../daemon/audit.js', () => ({ writeAuditEntry: vi.fn(), hashArgs: vi.fn(() => 'h') }))
vi.mock('../cache.js', () => ({ invalidateRepoCache: vi.fn() }))

import { installShim } from '../../test/support/gh-shim/shim.mjs'
import { listMergedPRs } from '../executor.js'
import { shapeMergedPRs } from '../review-tools/merged-prs.js'

let dir
let log
const HOOKS = ['LAZYHUB_GH_MERGED_TOTAL', 'LAZYHUB_GH_MERGED_ISSUECOUNT', 'LAZYHUB_GH_MERGED_STUCK']
const saved = { PATH: process.env.PATH, LOG: process.env.LAZYHUB_GH_LOG, SOCK: process.env.LAZYHUB_DAEMON_SOCKET }
const calls = () => readFileSync(log, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l))
const val = (a, key) => a.find(x => x.startsWith(`${key}=`))?.slice(key.length + 1)

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'lh-merged-'))
  installShim(join(dir, 'bin'), 'merged-prs')
  log = join(dir, 'gh.log')
  process.env.PATH = `${join(dir, 'bin')}:${saved.PATH}`
  process.env.LAZYHUB_GH_LOG = log
  delete process.env.LAZYHUB_DAEMON_SOCKET
})
afterAll(() => {
  for (const [k, v] of [['PATH', saved.PATH], ['LAZYHUB_GH_LOG', saved.LOG], ['LAZYHUB_DAEMON_SOCKET', saved.SOCK]]) {
    if (v === undefined) delete process.env[k]; else process.env[k] = v
  }
  rmSync(dir, { recursive: true, force: true })
})
beforeEach(() => {
  writeFileSync(log, '')
  for (const k of HOOKS) delete process.env[k]
})

describe('listMergedPRs', () => {
  it('builds the search from the validated repo and date, ints as -F and strings as -f', async () => {
    await listMergedPRs('o/r', { since: '2026-12-01', limit: 5 })
    const [a] = calls()
    expect(val(a, 'q')).toBe('repo:o/r is:pr is:merged merged:>=2026-12-01 sort:updated-desc')
    expect(a[a.indexOf('first=5') - 1]).toBe('-F')
    expect(a[a.findIndex(x => x.startsWith('q=')) - 1]).toBe('-f')
    expect(val(a, 'query')).not.toContain('files(')
  })

  it('returns merger, author and only APPROVED reviewers as approvers', async () => {
    const { items } = await listMergedPRs('o/r', { since: '2026-12-01', limit: 4 })
    expect(items.map(i => i.number)).toEqual([1000, 999, 998, 997])
    expect(items[0]).toMatchObject({ mergedBy: 'merger', author: 'author', approvers: ['alice'], approversComplete: true })
    expect(items[1].approvers).toEqual([])
  })

  it('stops at the caller limit with a visible truncation and a nextCursor that continues', async () => {
    const first = await listMergedPRs('o/r', { since: '2026-12-01', limit: 50 })
    expect(first.items).toHaveLength(50)
    expect(first.nextCursor).toBe('c50')
    expect(first.truncation).toMatchObject({ kind: 'limit', capped: false })
    const second = await listMergedPRs('o/r', { since: '2026-12-01', limit: 50, cursor: first.nextCursor })
    expect(second.items[0].number).toBe(950)
    expect(second.items).toHaveLength(50)
  })

  it('pages across several search pages to the end when the limit is above one page', async () => {
    const r = await listMergedPRs('o/r', { since: '2026-12-01', limit: 500 })
    expect(r.items).toHaveLength(120)
    expect(r.truncation).toBeNull()
    expect(r.nextCursor).toBeNull()
    expect(calls().map(a => val(a, 'after'))).toEqual([undefined, 'c50', 'c100'])
  })

  it('says GitHub capped the search when more than 1000 PRs match', async () => {
    process.env.LAZYHUB_GH_MERGED_ISSUECOUNT = '1500'
    const r = await listMergedPRs('o/r', { since: '2020-01-01', limit: 500 })
    expect(r.truncation).toEqual({ kind: 'github_cap', capped: true, reason: expect.stringContaining('GitHub search returns at most 1000 results; narrow the date') })
    expect(shapeMergedPRs(r, { since: '2020-01-01' })).toMatchObject({ complete: false })
  })

  it('does not raise the cap notice for exactly 1000 matches', async () => {
    process.env.LAZYHUB_GH_MERGED_ISSUECOUNT = '1000'
    const r = await listMergedPRs('o/r', { since: '2020-01-01', limit: 500 })
    expect(r.truncation).toBeNull()
  })

  it('keeps only PRs touching a path (file or folder), asking for files only then', async () => {
    const r = await listMergedPRs('o/r', { since: '2026-12-01', path: 'src/executor/', limit: 500 })
    // every 5th PR (index 0, 5, 10 ...) touches src/executor/x.js
    expect(r.items.map(i => i.number)).toEqual(Array.from({ length: 24 }, (_, k) => 1000 - 5 * k))
    const file = await listMergedPRs('o/r', { since: '2026-12-01', path: 'src/f3.js', limit: 500 })
    expect(file.items.map(i => i.number)).toEqual([997])
    expect(val(calls()[0], 'query')).toContain('files(')
  })

  it('reads a later files page for a PR with more than 100 files, and does not match a sibling prefix', async () => {
    const hit = await listMergedPRs('o/r', { since: '2026-12-01', path: 'docs/deep.md', limit: 500 })
    expect(hit.items.map(i => i.number)).toEqual([993])
    expect(calls().some(a => val(a, 'query').includes('node(id:') && val(a, 'id') === 'PR_7' && val(a, 'after') === 'f100')).toBe(true)
    const sibling = await listMergedPRs('o/r', { since: '2026-12-01', path: 'src/executo', limit: 500 })
    expect(sibling.items).toEqual([])
  })

  it.each(['2026-13-01', '2026-02-30', '2026-12-1', 'yesterday', '2026-12-01 is:open', '', undefined])('rejects the invalid date %j before any gh call', async since => {
    await expect(listMergedPRs('o/r', { since })).rejects.toThrow(/YYYY-MM-DD/)
    expect(readFileSync(log, 'utf8')).toBe('')
  })

  it('rejects a repo that could add search qualifiers, and a bad cursor', async () => {
    await expect(listMergedPRs('o/r is:open', { since: '2026-12-01' })).rejects.toThrow(/owner\/name/)
    await expect(listMergedPRs('o/r', { since: '2026-12-01', cursor: 'a b' })).rejects.toThrow(/cursor/)
    expect(readFileSync(log, 'utf8')).toBe('')
  })

  it('throws instead of returning a partial list when the cursor never advances', async () => {
    process.env.LAZYHUB_GH_MERGED_STUCK = '1'
    await expect(listMergedPRs('o/r', { since: '2026-12-01', limit: 500 })).rejects.toThrow(/did not advance/)
  })
})

describe('shapeMergedPRs', () => {
  it('cleans GitHub text, names the untrusted field and reports a complete answer', () => {
    const raw = { items: [{ number: 1, title: 'x\u001b[31mred\u001b[0m', url: 'u', mergedAt: 't', mergedBy: 'm', author: null, approvers: ['a'], approversComplete: true }], totalCount: 1, truncation: null, nextCursor: null }
    const r = shapeMergedPRs(raw, { since: '2026-12-01' })
    expect(r.data.items[0].title).not.toContain('\u001b')
    expect(r.data.items[0]).toMatchObject({ merged_by: 'm', author: null, approvers: ['a'] })
    expect(r.data.untrusted).toContain('items[].title')
    expect(r.complete).toBe(true)
  })

  it('flags an approver list that may be incomplete', () => {
    const raw = { items: [{ number: 2, title: 't', url: null, mergedAt: null, mergedBy: null, author: null, approvers: [], approversComplete: false }], totalCount: 1, truncation: null, nextCursor: null }
    const r = shapeMergedPRs(raw, { since: '2026-12-01' })
    expect(r.complete).toBe(false)
    expect(r.notices[0]).toMatch(/#2.*approver/)
  })
})
