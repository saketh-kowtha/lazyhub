// The P4b write methods (#716, D2/D3): per-method validation through the real registry, gate ordering, the
// write_methods allow-list, and behaviour with injected gh (no gh, no sockets).
import { describe, expect, it, vi } from 'vitest'
import { REGISTRY, planRequest } from './registry.js'
import { effectiveWriteMethods } from './contract.js'
import { createWrites } from './writes.js'
import { cleanText, reviewPayload } from './write-model.js'

const WRITES = ['review-submit', 'reviewers-request', 'run-rerun-failed', 'notification-mark-read']
const OPEN = { writesEnabled: true }

const plan = (msg, opts = OPEN) => planRequest(REGISTRY, { id: 1, ...msg }, opts)
const code = (r) => r.reply?.error?.code
const bad = (type, params) => code(plan({ type, ...params })) === 'bad_params'

const cmt = { path: 'src/a.js', line: 3, side: 'RIGHT', body: 'nit' }
const CASES = {
  'review-submit': [
    { pr: 1, event: 'APPROVE' },
    [
      {}, { pr: 1 }, { event: 'APPROVE' }, { pr: 0, event: 'APPROVE' }, { pr: 2 ** 31 + 1, event: 'APPROVE' },
      { pr: 1, event: 'MERGE' }, { pr: 1, event: 'approve' }, { pr: 1, event: 'APPROVE', repo: 'o/r' },
      { pr: 1, event: 'APPROVE', commitId: 'abc' }, { pr: 1, event: 'COMMENT' }, { pr: 1, event: 'REQUEST_CHANGES', body: '  ' },
      { pr: 1, event: 'COMMENT', body: 'a'.repeat(65537) }, { pr: 1, event: 'COMMENT', body: 'a\u0000b' },
      { pr: 1, event: 'COMMENT', body: 'a\u001b[31mb' }, { pr: 1, event: 'COMMENT', body: 'a\rb' },
      { pr: 1, event: 'COMMENT', comments: 'x' }, { pr: 1, event: 'COMMENT', comments: Array.from({ length: 101 }, () => cmt) },
      { pr: 1, event: 'COMMENT', comments: [{ ...cmt, path: '/etc/passwd' }] },
      { pr: 1, event: 'COMMENT', comments: [{ ...cmt, path: '../x' }] },
      { pr: 1, event: 'COMMENT', comments: [{ ...cmt, path: 'a\\b' }] },
      { pr: 1, event: 'COMMENT', comments: [{ ...cmt, path: 'a/./b' }] },
      { pr: 1, event: 'COMMENT', comments: [{ ...cmt, path: 'a\u0000b' }] },
      { pr: 1, event: 'COMMENT', comments: [{ ...cmt, path: '' }] },
      { pr: 1, event: 'COMMENT', comments: [{ ...cmt, side: 'BOTH' }] },
      { pr: 1, event: 'COMMENT', comments: [{ ...cmt, line: 0 }] },
      { pr: 1, event: 'COMMENT', comments: [{ ...cmt, line: 3, startLine: 3 }] },
      { pr: 1, event: 'COMMENT', comments: [{ ...cmt, line: 3, startLine: 5 }] },
      { pr: 1, event: 'COMMENT', comments: [{ ...cmt, body: '' }] },
      { pr: 1, event: 'COMMENT', comments: [{ ...cmt, body: '   ' }] },
      { pr: 1, event: 'COMMENT', comments: [{ ...cmt, extra: 1 }] },
      { pr: 1, event: 'COMMENT', comments: [{ path: 'a', line: 1, side: 'LEFT' }] },
    ],
  ],
  'reviewers-request': [
    { pr: 1, reviewers: ['alice', 'bob-2'] },
    [
      {}, { pr: 1 }, { reviewers: ['a'] }, { pr: 1, reviewers: [] }, { pr: 1, reviewers: 'alice' },
      { pr: 1, reviewers: Array.from({ length: 16 }, (_, i) => `u${i}`) }, { pr: 1, reviewers: ['-x'] },
      { pr: 1, reviewers: ['--add-label'] }, { pr: 1, reviewers: ['a b'] }, { pr: 1, reviewers: ['a,b'] },
      { pr: 1, reviewers: ['org/team'] }, { pr: 1, reviewers: ['x'.repeat(40)] }, { pr: 1, reviewers: [''] },
      { pr: 1, reviewers: [5] }, { pr: 1, reviewers: ['a\nb'] }, { pr: 1, reviewers: ['a'], repo: 'o/r' },
    ],
  ],
  'run-rerun-failed': [
    { run: 99 },
    [{}, { run: 0 }, { run: -1 }, { run: '5' }, { run: 1.5 }, { run: 2 ** 31 + 1 }, { run: 5, repo: 'o/r' }, { run: 5, attempt: 2 }],
  ],
  'notification-mark-read': [
    { notificationId: '123456' },
    [{}, { notificationId: '' }, { notificationId: 123 }, { notificationId: '12a' }, { notificationId: '-1' }, { notificationId: '1 2' }, { notificationId: '../x' }, { notificationId: '1'.repeat(21) }, { notificationId: '1\u0000' }, { notificationId: '1', all: true }],
  ],
}

describe('write methods: registry', () => {
  it('registers exactly the four D2 writes, write:true, since 2, with a validation case each', () => {
    expect(Object.keys(CASES).sort()).toEqual([...WRITES].sort())
    for (const name of WRITES) {
      expect(REGISTRY.get(name), name).toMatchObject({ since: 2, write: true })
    }
  })

  it('never accepts a repo, owner, host, commit or path-like target param (D3.2)', () => {
    for (const name of WRITES) {
      const keys = Object.keys(REGISTRY.get(name).params)
      expect(keys.filter(k => /^(repo|owner|name|host|org|commit|commitId|url|cmd|args|argv)$/i.test(k)), name).toEqual([])
    }
  })

  it('exposes no merge, close, push or raw gh api method (D3.3)', () => {
    const names = [...REGISTRY.keys()]
    expect(names.filter(n => /merge|close|reopen|push|delete|edit|^gh|api|exec|shell|run$/.test(n))).toEqual([])
    const writes = [...REGISTRY.values()].filter(m => m.write).map(m => m.name).sort()
    expect(writes).toEqual([...WRITES, 'reply-thread', 'resolve-thread'].sort())
  })
})

describe.each(WRITES)('%s: params', (name) => {
  const [valid, invalid] = CASES[name]
  it('accepts a valid call', () => {
    const r = plan({ type: name, ...valid })
    expect(r.reply, JSON.stringify(r.reply)).toBeUndefined()
    expect(r.params).toEqual(valid)
  })
  it.each(invalid.map(p => [JSON.stringify(p).slice(0, 60), p]))('rejects %s', (_label, params) => {
    // Schema failures are bad_params; the semantic ones (event/body/line checks) come back from run().
    const r = plan({ type: name, ...params })
    if (r.reply) return expect(code(r)).toBe('bad_params')
    const out = REGISTRY.get(name).run(r.params, { writes: { repo: () => 'o/r', gh: {} } })
    expect(out.error?.code, JSON.stringify(out)).toBe('bad_params')
  })
  it('is refused with writes_disabled when allow_writes is false, before params are read', () => {
    for (const params of [valid, {}, { junk: 1 }]) {
      const r = plan({ type: name, ...params }, { writesEnabled: false })
      expect(r.reply).toMatchObject({ ok: false, code: 'writes_disabled' })
      expect(r.reply.message).not.toMatch(/param|schema/)
    }
  })
})

describe('write gating order: allow_writes, write_methods, rate limit, validation', () => {
  const valid = { type: 'run-rerun-failed', run: 1 }
  const junk = { type: 'run-rerun-failed', run: 'nope' }

  it('allow_writes=false wins over everything and never spends a token', () => {
    const take = vi.fn(() => false)
    const r = plan(junk, { writesEnabled: false, writeMethods: [], takeWrite: take })
    expect(r.reply.code).toBe('writes_disabled')
    expect(take).not.toHaveBeenCalled()
  })

  it('write_methods is checked next, before the rate limit and validation', () => {
    const take = vi.fn(() => false)
    const r = plan(junk, { writesEnabled: true, writeMethods: ['review-submit'], takeWrite: take })
    expect(code(r)).toBe('writes_disabled')
    expect(r.reply.error.message).toContain('write_methods')
    expect(take).not.toHaveBeenCalled()
  })

  it('the rate limit comes before validation, so a flood of junk is limited too', () => {
    const take = vi.fn(() => false)
    expect(code(plan(junk, { writesEnabled: true, takeWrite: take }))).toBe('rate_limited')
    expect(code(plan(valid, { writesEnabled: true, takeWrite: take }))).toBe('rate_limited')
    expect(take).toHaveBeenCalledTimes(2)
  })

  it('validation runs last', () => {
    expect(code(plan(junk, { writesEnabled: true, takeWrite: () => true }))).toBe('bad_params')
    expect(plan(valid, { writesEnabled: true, takeWrite: () => true }).params).toEqual({ run: 1 })
  })

  it('reads never touch the gates', () => {
    const take = vi.fn(() => false)
    const r = plan({ type: 'runs-list' }, { writesEnabled: false, writeMethods: [], takeWrite: take })
    expect(r.reply).toBeUndefined()
    expect(take).not.toHaveBeenCalled()
  })
})

describe('[ipc].write_methods allow-list', () => {
  it('omitted or null allows every write method', () => {
    for (const writeMethods of [undefined, null]) {
      expect(plan({ type: 'run-rerun-failed', run: 1 }, { writesEnabled: true, writeMethods }).reply).toBeUndefined()
      expect(plan({ type: 'reply-thread', threadId: 't', body: 'b' }, { writesEnabled: true, writeMethods }).reply).toBeUndefined()
    }
  })

  it('allows only the listed methods, and an empty list allows none', () => {
    const o = { writesEnabled: true, writeMethods: ['review-submit', 'notification-mark-read'] }
    expect(plan({ type: 'notification-mark-read', notificationId: '1' }, o).reply).toBeUndefined()
    expect(code(plan({ type: 'run-rerun-failed', run: 1 }, o))).toBe('writes_disabled')
    expect(code(plan({ type: 'reply-thread', threadId: 't', body: 'b' }, o))).toBe('writes_disabled')
    expect(code(plan({ type: 'run-rerun-failed', run: 1 }, { writesEnabled: true, writeMethods: [] }))).toBe('writes_disabled')
  })

  it('cannot enable writes that allow_writes=false refuses', () => {
    const r = plan({ type: 'run-rerun-failed', run: 1 }, { writesEnabled: false, writeMethods: ['run-rerun-failed'] })
    expect(r.reply.code).toBe('writes_disabled')
  })
})

const ctxWith = ({ repo = 'o/r', gh = {} } = {}) => ({ writes: createWrites(() => ({ repo }), { gh }) })
const call = (name, params, ctx) => REGISTRY.get(name).run(plan({ type: name, ...params }).params, ctx)

describe('write methods: behaviour', () => {
  it('review-submit sends one review for the app repo, never a client repo', async () => {
    const submitReview = vi.fn(async () => ({ id: 1 }))
    const out = await call('review-submit', {
      pr: 7, event: 'REQUEST_CHANGES', body: 'please fix',
      comments: [{ path: 'a.js', line: 9, side: 'LEFT', startLine: 4, body: 'why' }, cmt],
    }, ctxWith({ gh: { submitReview } }))
    expect(out).toEqual({ ok: true, data: { pr: 7, event: 'REQUEST_CHANGES', comments: 2 } })
    expect(submitReview).toHaveBeenCalledTimes(1)
    expect(submitReview).toHaveBeenCalledWith('o/r', 7, {
      event: 'REQUEST_CHANGES',
      body: 'please fix',
      comments: [
        { path: 'a.js', line: 9, side: 'LEFT', start_line: 4, start_side: 'LEFT', body: 'why' },
        { path: 'src/a.js', line: 3, side: 'RIGHT', body: 'nit' },
      ],
    })
  })

  it('review-submit allows an APPROVE with no body and no comments', async () => {
    const submitReview = vi.fn(async () => ({}))
    const out = await call('review-submit', { pr: 1, event: 'APPROVE' }, ctxWith({ gh: { submitReview } }))
    expect(out.ok).toBe(true)
    expect(submitReview.mock.calls[0][2]).toEqual({ event: 'APPROVE', comments: [] })
  })

  it('review-submit with a matching headSha pins the review to that commit', async () => {
    const sha = 'a'.repeat(40)
    const submitReview = vi.fn(async () => ({}))
    const prHeadSha = vi.fn(async () => `${sha}\n`)
    const out = await call('review-submit', { pr: 2, event: 'APPROVE', headSha: sha }, ctxWith({ gh: { submitReview, prHeadSha } }))
    expect(out.ok).toBe(true)
    expect(prHeadSha).toHaveBeenCalledWith('o/r', 2)
    expect(submitReview.mock.calls[0][2]).toEqual({ event: 'APPROVE', commit_id: sha, comments: [] })
  })

  it('review-submit refuses with a fixed stale error when the PR head moved, and posts nothing', async () => {
    const submitReview = vi.fn()
    const prHeadSha = vi.fn(async () => 'b'.repeat(40))
    const out = await call('review-submit', { pr: 2, event: 'APPROVE', headSha: 'a'.repeat(40) }, ctxWith({ gh: { submitReview, prHeadSha } }))
    expect(out).toEqual({ ok: false, error: { code: 'stale', message: 'the PR head changed since the draft was created' } })
    expect(submitReview).not.toHaveBeenCalled()
  })

  it('review-submit rejects a malformed headSha at the schema', () => {
    expect(plan({ type: 'review-submit', pr: 1, event: 'APPROVE', headSha: 'xyz' }, { writesEnabled: true }).reply.error.code).toBe('bad_params')
    expect(plan({ type: 'review-submit', pr: 1, event: 'APPROVE', headSha: 'A'.repeat(40) }, { writesEnabled: true }).reply.error.code).toBe('bad_params')
  })

  it('effectiveWriteMethods reports [] when writes are off, the allow-list otherwise, all when unset', () => {
    const all = ['notification-mark-read', 'reply-thread', 'resolve-thread', 'review-submit', 'reviewers-request', 'run-rerun-failed']
    expect(effectiveWriteMethods(REGISTRY, false, ['review-submit'])).toEqual([])
    expect(effectiveWriteMethods(REGISTRY, true, null)).toEqual(all)
    expect(effectiveWriteMethods(REGISTRY, true, ['review-submit', 'nope'])).toEqual(['review-submit'])
    expect(effectiveWriteMethods(REGISTRY, true, [])).toEqual([])
  })

  it('reviewers-request deduplicates logins and passes them as one list', async () => {
    const requestReviewers = vi.fn(async () => ({}))
    const out = await call('reviewers-request', { pr: 3, reviewers: ['Alice', 'alice', 'bob'] }, ctxWith({ gh: { requestReviewers } }))
    expect(out).toEqual({ ok: true, data: { pr: 3, reviewers: ['Alice', 'bob'] } })
    expect(requestReviewers).toHaveBeenCalledWith('o/r', 3, ['Alice', 'bob'])
  })

  it('run-rerun-failed and notification-mark-read call exactly one gh helper', async () => {
    const rerunFailed = vi.fn(async () => '')
    const markNotificationRead = vi.fn(async () => '')
    const ctx = ctxWith({ gh: { rerunFailed, markNotificationRead } })
    expect(await call('run-rerun-failed', { run: 42 }, ctx)).toEqual({ ok: true, data: { run: 42 } })
    expect(rerunFailed).toHaveBeenCalledWith('o/r', 42)
    expect(await call('notification-mark-read', { notificationId: '77' }, ctx)).toEqual({ ok: true, data: { notificationId: '77' } })
    expect(markNotificationRead).toHaveBeenCalledWith('77')
  })

  it('answers with fixed text, never gh stderr, on failure', async () => {
    const secret = 'ghp_SECRETTOKEN stderr: HTTP 403'
    const boom = async () => { throw Object.assign(new Error(secret), { stderr: secret }) }
    const ctx = ctxWith({ gh: { submitReview: boom, requestReviewers: boom, rerunFailed: boom, markNotificationRead: boom } })
    const outs = await Promise.all([
      call('review-submit', { pr: 1, event: 'APPROVE' }, ctx),
      call('reviewers-request', { pr: 1, reviewers: ['a'] }, ctx),
      call('run-rerun-failed', { run: 1 }, ctx),
      call('notification-mark-read', { notificationId: '1' }, ctx),
    ])
    for (const out of outs) {
      expect(out.ok).toBe(false)
      expect(['upstream', 'not_found']).toContain(out.error.code)
      expect(JSON.stringify(out)).not.toMatch(/ghp_|SECRET|stderr|403/)
    }
  })

  it('repo-bound methods refuse when no repository is open', async () => {
    const submitReview = vi.fn()
    const out = await call('review-submit', { pr: 1, event: 'APPROVE' }, ctxWith({ repo: null, gh: { submitReview } }))
    expect(out).toMatchObject({ ok: false, error: { code: 'not_found' } })
    expect(submitReview).not.toHaveBeenCalled()
  })

  it('rejects a repo slug that is not owner/name before any gh call', async () => {
    const rerunFailed = vi.fn()
    const out = await call('run-rerun-failed', { run: 1 }, ctxWith({ repo: 'o/r --repo x/y', gh: { rerunFailed } }))
    expect(out.ok).toBe(false)
    expect(rerunFailed).not.toHaveBeenCalled()
  })
})

describe('write-model text handling', () => {
  it('cleanText strips NUL, C0 (except \\n and \\t), DEL and C1', () => {
    expect(cleanText('a\u0000b\u001b[1mc\u007fd\u0085e\nf\tg\rh')).toBe('ab[1mcde\nf\tgh')
  })

  it('reviewPayload builds only whitelisted keys', () => {
    const p = reviewPayload({ event: 'COMMENT', body: 'x', evil: 1, comments: [{ ...cmt, extra: 'y' }] })
    expect(Object.keys(p).sort()).toEqual(['body', 'comments', 'event'])
    expect(Object.keys(p.comments[0]).sort()).toEqual(['body', 'line', 'path', 'side'])
  })
})
