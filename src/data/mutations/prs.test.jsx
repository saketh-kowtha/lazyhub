/**
 * R3 #481 (lane V2b of #597): PR and issue-detail writes declare the reads they change.
 * The executor and query client run for real; only the gh process is faked (execa), so a write is
 * audited, announced and invalidated exactly as in the app.
 */

import React from 'react'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { Text } from 'ink'
import { render, cleanup } from 'ink-testing-library'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { execa } from 'execa'
import { queryClient, identityKey } from '../queryClient.js'
import { useGh, resetGhMemoryCache } from '../../hooks/useGh.js'
import { resetCacheState } from '../../cache.js'
import { resetUndeclaredWrites, undeclaredWrites } from '../invalidation.js'
import { flush, waitForExpectation } from '../../test/test-helpers.jsx'
import {
  PR_ENTITY_READS, PR_IMMUTABLE_READS, prReadKeys,
  closePRDeclared, mergePRDeclared, reviewPRDeclared, editPRMembersDeclared, resolveThreadDeclared,
  editPRCommentDeclared, createPRDeclared, rerunCheckRunDeclared,
} from './prs.js'
import { ISSUE_ENTITY_READS, addIssueCommentDeclared } from './issues.js'

vi.mock('execa', () => ({ execa: vi.fn() }))

const REPO = 'o/r'
const key = (fn, ...deps) => identityKey(REPO, fn, REPO, ...deps)
const stamp = k => queryClient.get(JSON.stringify(k))?.timestamp
let calls
let fail

beforeEach(() => {
  vi.clearAllMocks()
  resetGhMemoryCache(); resetCacheState(); resetUndeclaredWrites()
  calls = []; fail = null
  execa.mockImplementation(async (_cmd, args) => {
    calls.push(args.join(' '))
    if (fail && fail.test(args.join(' '))) {
      const err = Object.assign(new Error('boom'), { exitCode: 1, stderr: 'boom', stdout: '' })
      throw err
    }
    return { exitCode: 0, stdout: '{}', stderr: '' }
  })
})
afterEach(() => { cleanup() })

/** Seed fresh entries for one PR's reads, its lists, and reads a PR write must leave alone. */
function seed() {
  const k = {
    pr: key('getPR', 5),
    checks: key('getPRChecks', 5),
    timeline: key('listPRTimelinePage', 5),
    otherPR: key('getPR', 6),
    list: key('listPRsPage', { states: ['open'] }),
    focus: key('listPRs', { state: 'open' }),
    heads: key('listOpenPRBranches'),
    diff: key('listPRDiffFiles', 5, 'a'.repeat(40)),
    repoInfo: key('getRepoInfo'),
    branches: key('listBranches'),
    runs: key('listRuns', {}),
    issues: key('listIssuesPage', {}),
    protection: key('getBranchProtection', 'main'),
    otherRepo: identityKey('x/y', 'getPR', 'x/y', 5),
  }
  for (const v of Object.values(k)) queryClient.setQueryData(v, { v: 1 })
  return k
}

describe('declared PR writes: targeted invalidation', () => {
  it('a write to PR #5 marks its reads and the PR lists stale, and nothing else', async () => {
    const k = seed()
    await closePRDeclared(REPO, 5)
    for (const name of ['pr', 'checks', 'timeline', 'list', 'focus', 'heads']) expect(stamp(k[name]), name).toBe(0)
    for (const name of ['otherPR', 'diff', 'repoInfo', 'branches', 'runs', 'issues', 'protection', 'otherRepo']) expect(stamp(k[name]), name).toBeGreaterThan(0)
    expect(undeclaredWrites()).toEqual([])
    expect(calls.filter(c => c.startsWith('pr close'))).toHaveLength(1)
  })

  it('approve, label edit, comment edit and thread resolve are declared the same way', async () => {
    for (const write of [
      () => reviewPRDeclared(REPO, 5, 'approve', ''),
      () => editPRMembersDeclared(REPO, 5, 'label', { add: ['bug'], remove: [] }),
      () => editPRCommentDeclared(REPO, 5, 99, 'text'),
      () => resolveThreadDeclared(REPO, 5, 'PRRT_1'),
    ]) {
      const k = seed()
      await write()
      expect(stamp(k.pr)).toBe(0)
      expect(stamp(k.list)).toBe(0)
      expect(stamp(k.repoInfo)).toBeGreaterThan(0)
      // resolveThread names no repository: undeclared it would have invalidated every repository.
      expect(stamp(k.otherRepo)).toBeGreaterThan(0)
    }
    expect(undeclaredWrites()).toEqual([])
  })

  it('a merge invalidates the whole repository (branch, linked issues, runs), not other repositories', async () => {
    const k = seed()
    await mergePRDeclared(REPO, 5, 'squash')
    for (const name of ['pr', 'list', 'repoInfo', 'branches', 'runs', 'issues']) expect(stamp(k[name]), name).toBe(0)
    expect(stamp(k.otherRepo)).toBeGreaterThan(0)
  })

  it('a failed write also invalidates what it declares (the remote outcome may be ambiguous)', async () => {
    const k = seed()
    fail = /^pr close/
    await expect(closePRDeclared(REPO, 5)).rejects.toThrow()
    expect(stamp(k.pr)).toBe(0)
    expect(stamp(k.repoInfo)).toBeGreaterThan(0)
  })

  it('create touches only the lists; a check re-run also touches the run list', async () => {
    let k = seed()
    await createPRDeclared(REPO, { title: 't', head: 'h', base: 'main' })
    expect(stamp(k.list)).toBe(0)
    expect(stamp(k.pr)).toBeGreaterThan(0)
    k = seed()
    await rerunCheckRunDeclared(REPO, 5, 42)
    expect(stamp(k.checks)).toBe(0)
    expect(stamp(k.runs)).toBe(0)
    expect(stamp(k.branches)).toBeGreaterThan(0)
  })

  it('matches a PR number read as a string or a number, and falls back to the account without a repo', () => {
    const keys = prReadKeys(REPO, 5).map(k => JSON.stringify(k))
    expect(keys).toContain(JSON.stringify(key('getPR', 5)))
    expect(keys).toContain(JSON.stringify(key('getPR', '5')))
    const saved = process.env.GHUI_REPO
    delete process.env.GHUI_REPO
    try { expect(prReadKeys(null, 5)).toEqual([identityKey()]) } finally { if (saved !== undefined) process.env.GHUI_REPO = saved }
  })

  it('an issue comment marks the issue and the issue lists stale, not the PRs', async () => {
    const k = seed()
    const header = key('getIssueHeader', 7)
    queryClient.setQueryData(header, { v: 1 })
    await addIssueCommentDeclared(REPO, 7, 'hi')
    expect(stamp(header)).toBe(0)
    expect(stamp(k.issues)).toBe(0)
    expect(stamp(k.pr)).toBeGreaterThan(0)
  })
})

describe('mounted views update after a write without r (#439 class)', () => {
  it('detail and list showing PR #5 revalidate; an unrelated view on screen makes no call', async () => {
    const counts = { getPR: 0, listPRsPage: 0, getRepoInfo: 0 }
    let state = 'OPEN'
    // Named like the executor reads, so they are keyed the same way.
    async function getPR() { counts.getPR++; return { number: 5, state } }
    async function listPRsPage() { counts.listPRsPage++; return { items: [{ number: 5, state }] } }
    async function getRepoInfo() { counts.getRepoInfo++; return { name: 'r' } }
    function Views() {
      const detail = useGh(getPR, [REPO, 5])
      const list = useGh(listPRsPage, [REPO, { states: ['open'] }])
      const info = useGh(getRepoInfo, [REPO])
      return <Text>{`detail=${detail.data?.state} list=${list.data?.items[0].state} info=${info.data?.name}`}</Text>
    }
    const view = render(<Views />)
    await waitForExpectation(() => expect(view.lastFrame()).toBe('detail=OPEN list=OPEN info=r'))
    expect(counts).toEqual({ getPR: 1, listPRsPage: 1, getRepoInfo: 1 })

    state = 'CLOSED'
    await closePRDeclared(REPO, 5)
    await waitForExpectation(() => expect(view.lastFrame()).toBe('detail=CLOSED list=CLOSED info=r'))
    await flush(20)
    expect(counts).toEqual({ getPR: 2, listPRsPage: 2, getRepoInfo: 1 })
  })
})

describe('every PR or issue read a view keys by number is declared', () => {
  const SRC = join(import.meta.dirname, '..', '..')
  /** @param {string} dir @returns {string[]} */
  const walk = dir => readdirSync(dir).flatMap(name => {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) return walk(p)
    return /\.(js|jsx)$/.test(name) && !/\.test\./.test(name) ? [p] : []
  })

  it('finds them and lists each in PR_ENTITY_READS / ISSUE_ENTITY_READS (or as immutable)', () => {
    const seen = []
    const missing = []
    for (const file of [...walk(join(SRC, 'features')), ...walk(join(SRC, 'components'))]) {
      const text = readFileSync(file, 'utf8')
      const aliases = new Map([...text.matchAll(/\b(\w+) as (\w+)/g)].map(m => [m[2], m[1]]))
      for (const m of text.matchAll(/useGh\((\w+),\s*\[\s*\w+,\s*(\w+)/g)) {
        if (!/number/i.test(m[2])) continue
        const name = aliases.get(m[1]) ?? m[1]
        const rel = relative(SRC, file)
        seen.push(name)
        const declared = rel.startsWith('features/issues/') ? ISSUE_ENTITY_READS : [...PR_ENTITY_READS, ...PR_IMMUTABLE_READS]
        if (!declared.includes(name)) missing.push(`${rel}: ${name}`)
      }
    }
    expect(seen).toEqual(expect.arrayContaining(['getPR', 'getPRChecks', 'listPRTimelinePage', 'getIssueHeader', 'listPRDiffFiles']))
    expect(missing).toEqual([])
  })
})
