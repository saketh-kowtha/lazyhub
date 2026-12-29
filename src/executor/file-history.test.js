// #835: file history through the real runGh() and the fixture gh shim (test/support/gh-shim/file-history.mjs).
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

vi.mock('../daemon/audit.js', () => ({ writeAuditEntry: vi.fn(), hashArgs: vi.fn(() => 'h') }))
vi.mock('../cache.js', () => ({ invalidateRepoCache: vi.fn() }))

import { installShim } from '../../test/support/gh-shim/shim.mjs'
import { fetchFileHistory } from '../executor.js'
import { summarizeFileHistory } from '../review-tools/file-history.js'

let dir
let log
const saved = { PATH: process.env.PATH, LOG: process.env.LAZYHUB_GH_LOG, SOCK: process.env.LAZYHUB_DAEMON_SOCKET }
const calls = () => readFileSync(log, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l))
const arg = (a, k) => a.find(x => x.startsWith(`${k}=`))?.slice(k.length + 1)

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'lh-fhist-'))
  installShim(join(dir, 'bin'), 'file-history')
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
beforeEach(() => writeFileSync(log, ''))

describe('fetchFileHistory', () => {
  it('walks every cursor page (3 calls for 250 commits) when the cap is not reached', async () => {
    const h = await fetchFileHistory('o/r', 'big.js')
    expect(h.commits).toHaveLength(250)
    expect(h.truncation).toEqual({ capped: false })
    const sent = calls()
    expect(sent.map(a => arg(a, 'after'))).toEqual([undefined, 'cur100', 'cur200'])
    expect(sent.map(a => arg(a, 'first'))).toEqual(['100', '100', '100'])
  })

  it('says so when the cap stops paging, and the cursor continues from there', async () => {
    const h = await fetchFileHistory('o/r', 'big.js', { cap: 150 })
    expect(h.commits).toHaveLength(150)
    expect(h.truncation).toEqual({ capped: true, reason: 'Stopped at 150 commits; GitHub has more', nextCursor: 'cur150' })
    expect(calls().map(a => arg(a, 'first'))).toEqual(['100', '50'])
    const rest = await fetchFileHistory('o/r', 'big.js', { cap: 300, cursor: h.truncation.nextCursor })
    expect(rest.commits).toHaveLength(100)
    expect(rest.commits[0].oid).toBe('b150')
    expect(rest.truncation.capped).toBe(false)
  })

  it('is not capped when the cap equals exactly what exists', async () => {
    const h = await fetchFileHistory('o/r', 'src/app.jsx', { cap: 5 })
    expect(h.commits).toHaveLength(5)
    expect(h.truncation).toEqual({ capped: false })
  })

  it('defaults the cap to 300 commits', async () => {
    const h = await fetchFileHistory('o/r', 'big.js')
    expect(h.commits.length).toBeLessThanOrEqual(300)
    const sent = calls()
    expect(sent.every(a => Number(arg(a, 'first')) <= 100)).toBe(true)
  })

  it('sends ints with -F and strings with -f, and passes the since filter', async () => {
    const h = await fetchFileHistory('o/r', 'src/app.jsx', { since: '2026-11-15T00:00:00Z' })
    expect(h.commits.map(c => c.oid)).toEqual(['c1', 'c2', 'c3'])
    const a = calls()[0]
    expect(a[a.indexOf('since=2026-11-15T00:00:00Z') - 1]).toBe('-f')
    expect(a[a.indexOf('first=100') - 1]).toBe('-F')
    expect(a[a.indexOf('path=src/app.jsx') - 1]).toBe('-f')
    expect(arg(a, 'expression')).toBe('HEAD')
  })

  it('keeps commits without a PR, counts extra PRs, and falls back for unlinked authors', async () => {
    const { commits } = await fetchFileHistory('o/r', 'src/app.jsx')
    expect(commits[2]).toMatchObject({ oid: 'c3', pr: null, prCount: 0 })
    expect(commits[3]).toMatchObject({ pr: { number: 14, title: 'PR 14' }, prCount: 2 })
    expect(commits[1]).toMatchObject({ authorLogin: null, authorName: 'Bob B' })
  })

  it('returns an empty, complete history for a file that never existed', async () => {
    expect(await fetchFileHistory('o/r', 'never.js')).toEqual({ commits: [], truncation: { capped: false } })
  })

  it('throws for a ref that does not exist instead of an empty answer', async () => {
    await expect(fetchFileHistory('o/r', 'src/app.jsx', { branch: 'nope' })).rejects.toThrow(/nope/)
  })
})

describe('summarizeFileHistory', () => {
  it('answers who last changed and who changed most, by login then name', async () => {
    const s = summarizeFileHistory(await fetchFileHistory('o/r', 'src/app.jsx'))
    expect(s.lastChanged).toMatchObject({ oid: 'c1', authorLogin: 'ann', pr: { number: 11 } })
    expect(s.mostChanged.map(a => [a.login || a.name, a.count])).toEqual([['ann', 3], ['Bob B', 1], ['cy', 1]])
    expect(s.total).toBe(5)
    expect(s.complete).toBe(true)
  })

  it('marks counts incomplete when the history was capped', async () => {
    const s = summarizeFileHistory(await fetchFileHistory('o/r', 'src/app.jsx', { cap: 2 }))
    expect(s.complete).toBe(false)
    expect(s.truncation.nextCursor).toBe('cur2')
  })

  it('handles an empty history', () => {
    expect(summarizeFileHistory({ commits: [], truncation: { capped: false } })).toMatchObject({ lastChanged: null, mostChanged: [], total: 0, complete: true })
  })
})
