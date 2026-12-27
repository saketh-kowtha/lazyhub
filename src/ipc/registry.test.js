import { describe, expect, it } from 'vitest'
import { ERROR_CODES, IPC_ERR, errorResponse } from './errors.js'
import { splitFrames } from './frames.js'
import { REGISTRY, buildRegistry, capabilitiesOf, planRequest, protocolOf } from './registry.js'
import { MAX_FRAME_BYTES, MAX_INT, t, validateParams } from './validate.js'
import { repoInfo } from './methods/ping.js'

describe('validateParams', () => {
  const schema = {
    n: t.int({ optional: true }),
    s: t.string({ max: 5, optional: true }),
    e: t.enum(['A', 'B'], { optional: true }),
    login: t.string({ max: 39, pattern: '^[A-Za-z0-9-]+$', optional: true }),
    list: t.array(t.int(), { max: 2, optional: true }),
    req: t.bool({ optional: true }),
  }
  const ok = (p) => validateParams(schema, p)

  it('accepts declared params and drops nothing', () => {
    expect(ok({ n: 3, s: 'ab\n\tc', e: 'A', list: [1, 2], req: false })).toEqual({
      ok: true, value: { n: 3, s: 'ab\n\tc', e: 'A', list: [1, 2], req: false },
    })
  })

  it('treats null as absent', () => {
    expect(ok({ n: null })).toEqual({ ok: true, value: {} })
  })

  it.each([
    [{ n: 0 }], [{ n: -1 }], [{ n: 1.5 }], [{ n: '1' }], [{ n: MAX_INT + 1 }],
    [{ s: 'toolong' }], [{ s: 5 }], [{ s: 'a\u0000b' }], [{ s: 'a\u001bb' }], [{ s: 'a\rb' }],
    [{ e: 'C' }], [{ e: 1 }], [{ login: 'bad name' }], [{ list: [1, 2, 3] }], [{ list: ['x'] }], [{ req: 'yes' }],
    [{ extra: 1 }], [[]], [null], ['str'],
  ])('rejects %j', (p) => {
    expect(ok(p).ok).toBe(false)
  })

  it('accepts the 2^31 integer bound', () => {
    expect(ok({ n: MAX_INT }).ok).toBe(true)
  })

  it('reports a required param that is missing, never echoing values', () => {
    const r = validateParams({ a: t.string({ max: 3 }) }, { a: 'secret-token' })
    expect(r).toEqual({ ok: false, message: 'invalid param: a' })
    expect(validateParams({ a: t.string({ max: 3 }) }, {})).toEqual({ ok: false, message: 'missing param: a' })
  })

  it('validates nested objects with a path', () => {
    const nested = { c: t.array(t.object({ path: t.string({ max: 9 }), line: t.int() }), { max: 2 }) }
    expect(validateParams(nested, { c: [{ path: 'a', line: 1 }] }).ok).toBe(true)
    expect(validateParams(nested, { c: [{ path: 'a', line: 0 }] })).toEqual({ ok: false, message: 'invalid param: c[0].line' })
  })
})

describe('splitFrames', () => {
  it('splits lines, trims, keeps the partial tail', () => {
    expect(splitFrames('', '{"a":1}\n  {"b":2}  \n\n{"c"')).toEqual({ buffer: '{"c"', lines: ['{"a":1}', '{"b":2}'], tooLarge: false })
    expect(splitFrames('{"c"', ':3}\n').lines).toEqual(['{"c":3}'])
  })

  it('flags a frame over 1 MiB, complete or partial', () => {
    expect(MAX_FRAME_BYTES).toBe(1024 * 1024)
    expect(splitFrames('', 'x'.repeat(MAX_FRAME_BYTES + 1)).tooLarge).toBe(true)
    expect(splitFrames('', 'x'.repeat(MAX_FRAME_BYTES + 1) + '\n').tooLarge).toBe(true)
    expect(splitFrames('', 'x'.repeat(MAX_FRAME_BYTES) + '\n').tooLarge).toBe(false)
  })
})

describe('registry dispatch (planRequest)', () => {
  const plan = (msg, writesEnabled = false) => planRequest(REGISTRY, msg, { writesEnabled })

  it('answers an unknown or missing method with the uniform error', () => {
    expect(plan({ id: 7, type: 'nope' }).reply).toEqual(errorResponse(7, 'unknown_method', 'unknown method'))
    expect(plan({ id: 8 }).reply.error.code).toBe('unknown_method')
    expect(plan({ id: 9, type: '__proto__' }).reply.error.code).toBe('unknown_method')
    expect(plan({ id: 9, type: 'constructor' }).reply.error.code).toBe('unknown_method')
  })

  it('strips envelope keys before validating params', () => {
    const r = plan({ id: 1, v: 1, auth: 'x'.repeat(64), type: 'navigate', view: 'diff', prNumber: 4 })
    expect(r.params).toEqual({ view: 'diff', prNumber: 4 })
  })

  it('refuses a write before it looks at params, keeping the legacy shape', () => {
    expect(plan({ id: 2, type: 'reply-thread' }).reply).toMatchObject({ id: 2, ok: false, error: 'writes-disabled', code: 'writes_disabled' })
    expect(plan({ id: 2, type: 'reply-thread' }, true).reply.error.code).toBe('bad_params')
    expect(plan({ id: 2, type: 'reply-thread', threadId: 'T', body: 'hi' }, true).params).toEqual({ threadId: 'T', body: 'hi' })
  })

  it('bounds string params and rejects controls', () => {
    expect(plan({ id: 3, type: 'reply-thread', threadId: 'T', body: 'x'.repeat(65537) }, true).reply.error.code).toBe('bad_params')
    expect(plan({ id: 3, type: 'reply-thread', threadId: 'T', body: 'a\u0000' }, true).reply.error.code).toBe('bad_params')
    expect(plan({ id: 3, type: 'pr-for-branch', branch: 'x'.repeat(256) }).reply.error.code).toBe('bad_params')
  })
})

describe('registry shape', () => {
  it('reports sorted capabilities and a protocol whose minor is the highest since (floor 3)', () => {
    expect(capabilitiesOf(REGISTRY)).toEqual([...REGISTRY.keys()].sort())
    expect(protocolOf(REGISTRY)).toEqual({ major: 1, minor: 3 })
    const bumped = buildRegistry([{ name: 'a', since: 4, write: false, params: {}, limits: {}, response: [], run() {} }])
    expect(protocolOf(bumped).minor).toBe(4)
  })

  it('keeps the legacy method set (since 0), adds the P4a reads (since 1), the P4b writes (since 2) and flags only the six write methods', () => {
    const legacy = ['invalidate', 'navigate', 'open-file', 'ping', 'pr-for-branch', 'reply-thread', 'resolve-thread', 'review-comments', 'state', 'subscribe', 'watch']
    const reads = ['checks', 'claims', 'collisions', 'evidence', 'issues-list', 'notifications-list', 'pr-diff', 'pr-files', 'prs-list', 'review-queue', 'run-log-tail', 'runs-list', 'story', 'why-red']
    const writes = ['notification-mark-read', 'review-submit', 'reviewers-request', 'run-rerun-failed']
    expect(capabilitiesOf(REGISTRY)).toEqual([...legacy, ...reads, ...writes].sort())
    expect(legacy.every(n => REGISTRY.get(n).since === 0)).toBe(true)
    expect(reads.every(n => REGISTRY.get(n).since === 1)).toBe(true)
    expect(writes.every(n => REGISTRY.get(n).since === 2)).toBe(true)
    expect([...REGISTRY.values()].filter(m => m.write).map(m => m.name).sort()).toEqual(['reply-thread', 'resolve-thread', ...writes].sort())
  })

  it('rejects duplicate, malformed and incomplete entries', () => {
    const m = { name: 'a-b', since: 0, write: false, params: {}, limits: {}, response: [], run() {} }
    expect(() => buildRegistry([m, m])).toThrow(/duplicate/)
    expect(() => buildRegistry([{ ...m, name: 'Bad_Name' }])).toThrow(/kebab/)
    expect(() => buildRegistry([{ ...m, run: undefined }])).toThrow(/missing/)
  })

  it('has a closed error enum', () => {
    expect(ERROR_CODES).toEqual(Object.values(IPC_ERR))
    expect(Object.isFrozen(IPC_ERR)).toBe(true)
  })
})

describe('ping', () => {
  it('derives repo info from state', () => {
    expect(repoInfo({ repo: 'o/r' }, '/work')).toEqual({ owner: 'o', name: 'r', root: '/work' })
    expect(repoInfo({ repo: 'weird' }, null)).toEqual({ owner: null, name: null, root: null })
    expect(repoInfo(undefined, '/w')).toEqual({ owner: null, name: null, root: '/w' })
  })
})
