// #834: merge readiness through the real runGh() and the fixture gh shim (test/support/gh-shim/merge-readiness.mjs).
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

vi.mock('../daemon/audit.js', () => ({ writeAuditEntry: vi.fn(), hashArgs: vi.fn(() => 'h') }))
vi.mock('../cache.js', () => ({ invalidateRepoCache: vi.fn() }))

import { installShim } from '../../test/support/gh-shim/shim.mjs'
import { getMergeReadinessFacts } from '../executor.js'
import { mergeReadiness } from '../review-tools/merge-readiness.js'

let dir
let log
const saved = { PATH: process.env.PATH, LOG: process.env.LAZYHUB_GH_LOG, SOCK: process.env.LAZYHUB_DAEMON_SOCKET }
const calls = () => readFileSync(log, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l))
const check = scenario => { process.env.LAZYHUB_GH_MR_SCENARIO = scenario; return mergeReadiness('o/r', 9) }
const kinds = r => r.blockers.map(b => b.kind)

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'lh-mr-'))
  installShim(join(dir, 'bin'), 'merge-readiness')
  log = join(dir, 'gh.log')
  process.env.PATH = `${join(dir, 'bin')}:${saved.PATH}`
  process.env.LAZYHUB_GH_LOG = log
  delete process.env.LAZYHUB_DAEMON_SOCKET
})
afterAll(() => {
  for (const [k, v] of [['PATH', saved.PATH], ['LAZYHUB_GH_LOG', saved.LOG], ['LAZYHUB_DAEMON_SOCKET', saved.SOCK]]) {
    if (v === undefined) delete process.env[k]; else process.env[k] = v
  }
  delete process.env.LAZYHUB_GH_MR_SCENARIO
  rmSync(dir, { recursive: true, force: true })
})
beforeEach(() => { writeFileSync(log, ''); delete process.env.LAZYHUB_GH_MR_SCENARIO })

describe('merge readiness', () => {
  it('is ready when nothing blocks, and ignores a failing check that is not required', async () => {
    const r = await check('ready')
    expect(r.ready).toBe(true)
    expect(r.blockers).toEqual([])
    expect(r.checks.required).toBe(3)
    expect(r.reviews.given).toEqual([{ author: 'alice', state: 'APPROVED' }])
    expect(r.queue).toBeNull()
    expect(JSON.stringify(r)).not.toMatch(/eta|predict|date/i)
  })

  it.each([
    ['draft', ['draft']],
    ['conflict', ['conflict']],
    ['behind', ['behind']],
    ['review_required', ['review_required']],
    ['changes_requested', ['changes_requested']],
    ['check_failing', ['check_failing']],
    ['check_pending', ['check_pending']],
    ['queue', ['queue']],
    ['unknown', ['unknown']],
    ['hidden', ['unknown']],
    ['merged', ['not_open']],
    ['closed', ['not_open']],
  ])('%s blocks with %j', async (scenario, expected) => {
    const r = await check(scenario)
    expect(kinds(r)).toEqual(expected)
    expect(r.ready).toBe(false)
  })

  it('says merged or closed, and skips every other blocker', async () => {
    expect((await check('merged')).blockers).toEqual([{ kind: 'not_open', summary: 'The pull request is merged.' }])
    expect((await check('closed')).blockers).toEqual([{ kind: 'not_open', summary: 'The pull request is closed.' }])
  })

  it('never hides that reviews were cut off', async () => {
    const r = await check('truncated')
    expect(r.reviews.truncated).toEqual({ shown: 1, total: 150 })
    expect(r.blockers[0].detail).toBe('Review requested from bob. Only 1 of 150 reviews or requests were read.')
    expect((await check('ready')).reviews.truncated).toBeUndefined()
  })

  it('names who and what blocks', async () => {
    expect((await check('review_required')).blockers[0].detail).toBe('Review requested from bob, core.')
    expect((await check('changes_requested')).blockers[0].detail).toBe('Requested by carol.')
    const failing = await check('check_failing')
    expect(failing.checks.failing).toEqual(['build', 'ci/legacy'])
    expect(failing.blockers[0].summary).toBe('2 required checks are failing.')
    expect((await check('check_pending')).checks.pending).toEqual(['build'])
    const q = await check('queue')
    expect(q.queue).toEqual({ position: 3, state: 'QUEUED' })
    expect(q.blockers[0].summary).toBe('In the merge queue at position 3.')
  })

  it('says GitHub is still computing instead of guessing when mergeable is UNKNOWN', async () => {
    const r = await check('unknown')
    expect(r.mergeable.state).toBe('UNKNOWN')
    expect(r.blockers[0].summary).toMatch(/still computing/)
  })

  it('reads every cursor page of check contexts', async () => {
    const r = await check('paged')
    expect(r.checks.required).toBe(5)
    expect(r.checks.failing).toEqual(['job-4'])
    const sent = calls()
    expect(sent).toHaveLength(3)
    expect(sent.map(a => a.find(x => x.startsWith('after='))?.slice(6))).toEqual([undefined, 'c2', 'c4'])
    for (const a of sent) {
      expect(a[a.indexOf('number=9') - 1]).toBe('-F')
      expect(a[a.indexOf('owner=o') - 1]).toBe('-f')
    }
  })

  it('throws instead of returning a partial list when the cursor never advances', async () => {
    process.env.LAZYHUB_GH_MR_SCENARIO = 'stuck'
    await expect(getMergeReadinessFacts('o/r', 9)).rejects.toThrow(/could not be read to the end/)
  })
})
