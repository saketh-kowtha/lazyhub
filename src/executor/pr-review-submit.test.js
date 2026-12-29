// #803: submitting one review through the real runGh() and the fixture gh shim (test/support/gh-shim/review.mjs).
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

vi.mock('../daemon/audit.js', () => ({ writeAuditEntry: vi.fn(), hashArgs: vi.fn(() => 'h') }))
vi.mock('../cache.js', () => ({ invalidateRepoCache: vi.fn() }))

import { writeAuditEntry } from '../daemon/audit.js'
import { installShim } from '../../test/support/gh-shim/shim.mjs'
import { submitReview } from '../executor.js'
import { classifyGh } from '../daemon/protocol.js'

let dir
let log
const SHA = 'a'.repeat(40)
const saved = { PATH: process.env.PATH, LOG: process.env.LAZYHUB_GH_LOG, FAIL: process.env.LAZYHUB_GH_REVIEW_FAIL, SOCK: process.env.LAZYHUB_DAEMON_SOCKET }
const calls = () => readFileSync(log, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l))
const review = (over = {}) => ({ event: 'COMMENT', body: 'Looks mostly fine', commitId: SHA, comments: [{ path: 'src/a.js', line: 12, body: 'nit' }], ...over })

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'lh-review-'))
  installShim(join(dir, 'bin'), 'review')
  log = join(dir, 'gh.log')
  process.env.PATH = `${join(dir, 'bin')}:${saved.PATH}`
  process.env.LAZYHUB_GH_LOG = log
  delete process.env.LAZYHUB_DAEMON_SOCKET
})
afterAll(() => {
  for (const [k, v] of [['PATH', saved.PATH], ['LAZYHUB_GH_LOG', saved.LOG], ['LAZYHUB_GH_REVIEW_FAIL', saved.FAIL], ['LAZYHUB_DAEMON_SOCKET', saved.SOCK]]) {
    if (v === undefined) delete process.env[k]; else process.env[k] = v
  }
  rmSync(dir, { recursive: true, force: true })
})
beforeEach(() => {
  writeFileSync(log, '')
  delete process.env.LAZYHUB_GH_REVIEW_FAIL
  vi.mocked(writeAuditEntry).mockReset()
})

describe('submitReview', () => {
  it('posts one review with the payload on stdin, audited as a write, and the body never in argv', async () => {
    const body = 'SECRET-BODY-☃ '.repeat(2000)
    const result = await submitReview('o/r', 7, review({
      event: 'REQUEST_CHANGES', body,
      comments: [
        { path: 'src/a.js', line: 12, body: 'one line' },
        { path: 'src/b.js', line: 30, side: 'LEFT', startLine: 25, body: 'a range' },
      ],
    }))
    expect(result).toEqual({ ok: true, id: 4242 })
    const sent = calls()
    expect(sent).toHaveLength(1)
    expect(sent[0].args).toEqual(['api', 'repos/o/r/pulls/7/reviews', '--method', 'POST', '--input', '-'])
    expect(JSON.stringify(sent[0].args)).not.toContain('SECRET-BODY')
    expect(JSON.parse(sent[0].stdin)).toEqual({
      commit_id: SHA, event: 'REQUEST_CHANGES', body,
      comments: [
        { path: 'src/a.js', body: 'one line', line: 12, side: 'RIGHT' },
        { path: 'src/b.js', body: 'a range', line: 30, side: 'LEFT', start_line: 25, start_side: 'LEFT' },
      ],
    })
    const intents = writeAuditEntry.mock.calls.filter(([e]) => e.phase === 'intent')
    expect(intents).toHaveLength(1)
    expect(intents[0][0].repo).toBe('o/r')
  })

  it('is classified a write, so it is never cached or sent through the daemon', () => {
    expect(classifyGh(['api', 'repos/o/r/pulls/7/reviews', '--method', 'POST', '--input', '-'])).toBe('write')
  })

  it('is blocked, and returns a failure, when the audit log is unavailable', async () => {
    writeAuditEntry.mockImplementation(() => { throw new Error('disk full') })
    const result = await submitReview('o/r', 7, review())
    expect(result.ok).toBe(false)
    expect(calls()).toHaveLength(0)
  })

  it('surfaces GitHub\'s sanitized message for a 422 and keeps raw stderr out', async () => {
    process.env.LAZYHUB_GH_REVIEW_FAIL = 'validation'
    const result = await submitReview('o/r', 7, review())
    expect(result.ok).toBe(false)
    expect(result.failure.kind).toBe('validation')
    expect(result.failure.cause).toContain('Unprocessable Entity')
    expect(result.failure.cause).toContain('line must be part of the diff')
    expect(JSON.stringify(result)).not.toMatch(/ghp_|https?:\/\/|token=|HTTP 422/)
    expect(result).not.toHaveProperty('stderr')
  })

  it.each([
    ['not_signed_in', 'not_signed_in', false],
    ['sso_rest', 'sso', false],
    ['offline', 'offline', true],
  ])('classifies a %s failure as %s (unconfirmed: %s)', async (fixture, kind, unconfirmed) => {
    process.env.LAZYHUB_GH_REVIEW_FAIL = fixture
    const result = await submitReview('o/r', 7, review())
    expect(result.ok).toBe(false)
    expect(result.failure.kind).toBe(kind)
    expect(Boolean(result.failure.unconfirmed)).toBe(unconfirmed)
    expect(result).not.toHaveProperty('stderr')
  })

  it.each([
    ['an unknown event', { event: 'PENDING' }],
    ['a lowercase event', { event: 'approve' }],
    ['a missing event', { event: undefined }],
    ['a missing commit SHA', { commitId: '' }],
    ['a non-SHA commit', { commitId: 'main; rm -rf /' }],
    ['a comment with no line', { comments: [{ path: 'a.js', body: 'x' }] }],
    ['a comment with an unknown side', { comments: [{ path: 'a.js', line: 1, side: 'UP', body: 'x' }] }],
    ['a range that ends before it starts', { comments: [{ path: 'a.js', line: 3, startLine: 3, body: 'x' }] }],
    ['an empty comment', { comments: [{ path: 'a.js', line: 3, body: '  ' }] }],
    ['nothing to say', { event: 'COMMENT', body: '', comments: [] }],
  ])('rejects %s before calling gh', async (_label, over) => {
    const result = await submitReview('o/r', 7, review(over))
    expect(result.ok).toBe(false)
    expect(result.failure.kind).toBe('invalid')
    expect(calls()).toHaveLength(0)
    expect(writeAuditEntry).not.toHaveBeenCalled()
  })

  it('accepts a bare APPROVE', async () => {
    expect(await submitReview('o/r', 7, { event: 'APPROVE', commitId: SHA })).toEqual({ ok: true, id: 4242 })
    expect(JSON.parse(calls()[0].stdin)).toEqual({ commit_id: SHA, event: 'APPROVE', body: '', comments: [] })
  })

  it('does not touch the draft store', () => {
    expect(readFileSync('src/executor/pr-review-submit.js', 'utf8')).not.toMatch(/^import .*(drafts|features\/prs)/m)
  })
})

describe('review authority: not on any agent or IPC surface (#803)', () => {
  // The opt-in IPC method `review-submit` (#716) predates this module and has its own runGh call in
  // src/ipc/writes.js; this executor function is not wired to it or to any other agent-facing surface.
  it('is not referenced by any agent-facing surface', () => {
    const surfaces = ['src/mcp.js', 'src/ipc.js', 'src/ipc-bridge.js', 'src/review-tools', 'src/ai-assistant.js', 'src/approval', 'src/ipc', 'src/daemon', 'src/cli']
    expect(surfaces.filter(p => !existsSync(p)), 'agent-facing surface no longer exists: update this list').toEqual([])
    const offenders = []
    const scan = p => {
      if (statSync(p).isDirectory()) { for (const f of readdirSync(p)) scan(join(p, f)); return }
      if (/\.js$/.test(p) && !/\.test\.js$/.test(p) && /pr-review-submit|import\s*\{[^}]*\bsubmitReview\b/.test(readFileSync(p, 'utf8'))) offenders.push(p)
    }
    surfaces.forEach(scan)
    expect(offenders).toEqual([])
  })
})
