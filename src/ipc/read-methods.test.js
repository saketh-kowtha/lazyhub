// The P4a read methods (#716, D2): per-method param validation through the real registry, plus behaviour with
// injected reads (no gh, no sockets). The payload-equals-CLI check lives in review-shape.test.js.
import { describe, expect, it, vi } from 'vitest'
import { REGISTRY, planRequest } from './registry.js'
import { createReads } from './reads.js'

const READS = ['prs-list', 'issues-list', 'notifications-list', 'review-queue', 'checks', 'why-red', 'evidence', 'claims', 'story', 'collisions', 'pr-files', 'pr-diff', 'runs-list', 'run-log-tail']

const plan = (msg, writesEnabled = false) => planRequest(REGISTRY, { id: 1, ...msg }, { writesEnabled })
const bad = (type, params) => plan({ type, ...params }).reply?.error?.code === 'bad_params'

// One row per method: a valid minimal call, and calls that must be refused (unknown key, wrong type, out of range).
const CASES = {
  'prs-list': [{}, [{ repo: 'o/r' }, { state: 'nope' }, { scope: 'x' }, { author: 'a b' }, { limit: 0 }, { limit: 101 }, { cursor: 'a b' }, { cursor: 'x'.repeat(201) }, { sort: 'random' }]],
  'issues-list': [{}, [{ repo: 'o/r' }, { state: 'merged' }, { author: '-x y' }, { label: 'x'.repeat(101) }, { label: 'a\u0000' }, { limit: 101 }, { cursor: '' }]],
  'notifications-list': [{}, [{ all: 'yes' }, { repo: 'o/r' }, { limit: 5 }]],
  'review-queue': [{}, [{ repo: 'o/r' }, { org: 'x' }, { limit: 51 }, { limit: 0 }, { afterAuthored: 'a b' }, { afterReviewRequested: 5 }, { allRepos: 1 }]],
  checks: [{ pr: 1 }, [{}, { pr: 0 }, { pr: '1' }, { pr: 2 ** 31 + 1 }, { pr: 1, repo: 'o/r' }]],
  'why-red': [{ pr: 1 }, [{}, { pr: 1, baseRuns: 11 }, { pr: 1, baseRuns: 0 }, { pr: 1, base_runs: 3 }]],
  evidence: [{ pr: 1 }, [{}, { pr: -1 }, { pr: 1.5 }, { pr: 1, repo: 'o/r' }]],
  claims: [{ pr: 1 }, [{}, { pr: null }, { pr: 1, repo: 'o/r' }]],
  story: [{ pr: 1 }, [{}, { pr: [] }, { pr: 1, extra: true }]],
  collisions: [{}, [{ pr: 0 }, { pr: 'x' }, { repo: 'o/r' }]],
  'pr-files': [{ pr: 1 }, [{}, { pr: 1, limit: 101 }, { pr: 1, cursor: 'a b' }, { pr: 1, path: 'a' }]],
  'pr-diff': [{ pr: 1, path: 'src/a.js' }, [{ pr: 1 }, { path: 'a' }, { pr: 1, path: '' }, { pr: 1, path: 'x'.repeat(1025) }, { pr: 1, path: 'a\u0000b' }, { pr: 1, path: 'a', repo: 'o/r' }]],
  'runs-list': [{}, [{ branch: '--help' }, { branch: 'a b' }, { workflow: '-x' }, { status: 'nope' }, { status: 'success', repo: 'o/r' }, { branch: 'x'.repeat(256) }]],
  'run-log-tail': [{ run: 5 }, [{}, { run: 5, lines: 2001 }, { run: 5, lines: 0 }, { run: 5, attempt: 0 }, { run: 5, attempt: 1001 }, { run: 'x' }]],
}

describe('read methods: registry', () => {
  it('registers exactly the D2 read list, all since 1 and read-only, with a validation case each', () => {
    expect(Object.keys(CASES).sort()).toEqual([...READS].sort())
    for (const name of READS) {
      const m = REGISTRY.get(name)
      expect(m, name).toBeTruthy()
      expect(m).toMatchObject({ since: 1, write: false })
      expect(m.response).toContain('ok')
    }
  })

  it('never accepts a repo, owner or host param (D3.2)', () => {
    for (const name of READS) {
      const keys = Object.keys(REGISTRY.get(name).params)
      expect(keys.filter(k => /^(repo|owner|name|host|org)$/i.test(k)), name).toEqual([])
    }
  })
})

describe.each(READS)('%s: params', (name) => {
  const [valid, invalid] = CASES[name]
  it('accepts a valid call', () => {
    const r = plan({ type: name, ...valid })
    expect(r.reply, JSON.stringify(r.reply)).toBeUndefined()
    expect(r.params).toEqual(valid)
  })
  it.each(invalid.map(p => [JSON.stringify(p).slice(0, 50), p]))('rejects %s', (_label, params) => {
    expect(bad(name, params)).toBe(true)
  })
  it('is not gated by allow_writes', () => {
    expect(plan({ type: name, ...valid }, false).reply).toBeUndefined()
  })
})

// A ctx whose reads are fully injected.
const ctxWith = ({ repo = 'o/r', gh = {} } = {}) => ({ reads: createReads(() => ({ repo }), { gh }) })
const call = (name, params, ctx) => REGISTRY.get(name).run(plan({ type: name, ...params }).params, ctx)

describe('read methods: behaviour', () => {
  it('bind every read to the app repo, never one from the client', async () => {
    const gh = { listPRsPage: vi.fn(async () => ({ items: [{ number: 1 }], hasNextPage: true, endCursor: 'c1', totalCount: 7, exactTotal: true })) }
    const out = await call('prs-list', { state: 'all', limit: 5 }, ctxWith({ gh }))
    expect(gh.listPRsPage).toHaveBeenCalledWith('o/r', { states: ['open', 'closed', 'merged'], limit: 5 })
    expect(out).toEqual({ ok: true, data: { items: [{ number: 1 }], hasNextPage: true, nextCursor: 'c1', totalCount: 7, exactTotal: true } })
  })

  it('answers not_found when the app has no repo', async () => {
    for (const [name, params] of [['prs-list', {}], ['checks', { pr: 1 }], ['pr-diff', { pr: 1, path: 'a' }], ['run-log-tail', { run: 1 }], ['evidence', { pr: 1 }]]) {
      const out = await call(name, params, ctxWith({ repo: null }))
      expect(out).toEqual({ ok: false, error: { code: 'not_found', message: 'no repository is open in lazyhub' } })
    }
    expect(createReads(() => ({ repo: 'not a slug' })).repo()).toBeNull()
    })

  it('issues-list, notifications-list and checks map their pages', async () => {
    const gh = {
      listIssuesPage: vi.fn(async () => ({ items: [], hasNextPage: false, endCursor: null, totalCount: 0 })),
      listNotifications: vi.fn(async () => Object.assign([{ id: '9' }], { truncated: false, partialError: null })),
      getPRChecks: vi.fn(async () => Object.assign([{ name: 'ci', status: 'completed' }], { truncated: false, error: null })),
    }
    const ctx = ctxWith({ gh })
    expect(await call('issues-list', { label: 'bug', cursor: 'abc' }, ctx)).toEqual({ ok: true, data: { items: [], hasNextPage: false, nextCursor: null, totalCount: 0 } })
    expect(gh.listIssuesPage).toHaveBeenCalledWith('o/r', { state: 'open', label: 'bug', limit: 30, after: 'abc' })
    expect((await call('notifications-list', { all: true }, ctx)).data).toEqual({ notifications: [{ id: '9' }], truncated: false, partial: false })
    expect(gh.listNotifications).toHaveBeenCalledWith({ all: true })
    expect((await call('checks', { pr: 4 }, ctx)).data.checks).toEqual([{ name: 'ci', status: 'completed' }])
    expect(gh.getPRChecks).toHaveBeenCalledWith('o/r', 4)
  })

  it('pr-files returns a page without patch text', async () => {
    const gh = { listPRFilesPage: vi.fn(async () => ({ files: [{ path: 'a', additions: 1, deletions: 0, changeType: 'ADDED' }], hasNextPage: true, endCursor: 'n', totalCount: 150, headRefOid: 'abc' })) }
    const out = await call('pr-files', { pr: 3, limit: 10, cursor: 'zz' }, ctxWith({ gh }))
    expect(gh.listPRFilesPage).toHaveBeenCalledWith('o/r', 3, { after: 'zz', limit: 10 })
    expect(out.data).toEqual({ files: [{ path: 'a', additions: 1, deletions: 0, changeType: 'ADDED' }], hasNextPage: true, nextCursor: 'n', totalCount: 150, headRefOid: 'abc' })
  })

  it('pr-diff refuses a path outside the repo before any read, and caps the patch', async () => {
    const getPRFilePatch = vi.fn(async () => ({ status: 'ok', patch: Array.from({ length: 40000 }, (_, i) => `+row ${i}`).join('\n'), oldPath: null, additions: 40000, deletions: 0, headSha: 'a'.repeat(40) }))
    const ctx = ctxWith({ gh: { getPRFilePatch } })
    for (const path of ['../x', '/etc/passwd', 'a/../../b', 'a\\b']) {
      expect(await call('pr-diff', { pr: 1, path }, ctx)).toEqual({ ok: false, error: { code: 'bad_params', message: 'invalid param: path' } })
    }
    expect(getPRFilePatch).not.toHaveBeenCalled()
    const out = await call('pr-diff', { pr: 1, path: 'src/a.js' }, ctx)
    expect(getPRFilePatch).toHaveBeenCalledWith('o/r', 1, 'src/a.js')
    expect(out.data).toMatchObject({ status: 'ok', path: 'src/a.js', truncated: true })
    expect(Buffer.byteLength(out.data.patch)).toBeLessThanOrEqual(262144)
    expect(out.data.patchBytes).toBeGreaterThan(262144)
  })

  it('pr-diff reports a file without patch text as null', async () => {
    const gh = { getPRFilePatch: async () => ({ status: 'omitted', patch: null, oldPath: null, additions: 5, deletions: 1 }) }
    expect((await call('pr-diff', { pr: 1, path: 'big.bin' }, ctxWith({ gh }))).data).toMatchObject({ status: 'omitted', patch: null, truncated: false, headSha: null })
  })

  it('runs-list passes only the declared filters', async () => {
    const gh = { listRuns: vi.fn(async () => [{ databaseId: 1 }]) }
    expect((await call('runs-list', { branch: 'main', status: 'failure' }, ctxWith({ gh }))).data).toEqual({ runs: [{ databaseId: 1 }] })
    expect(gh.listRuns).toHaveBeenCalledWith('o/r', { branch: 'main', status: 'failure' })
  })

  it('run-log-tail returns at most the requested lines and never raw stderr', async () => {
    const text = Array.from({ length: 5000 }, (_, i) => `l${i}`).join('\n')
    const gh = { runLog: vi.fn(async () => ({ state: 'ok', text, detail: '' })) }
    const out = await call('run-log-tail', { run: 12, attempt: 2, lines: 3 }, ctxWith({ gh }))
    expect(gh.runLog).toHaveBeenCalledWith('o/r', 12, 2)
    expect(out.data).toMatchObject({ run: 12, state: 'ok', lines: ['l4997', 'l4998', 'l4999'], totalLines: 5000, truncated: true })
    const dflt = await call('run-log-tail', { run: 12 }, ctxWith({ gh }))
    expect(dflt.data.lines).toHaveLength(200)
    const gone = await call('run-log-tail', { run: 12 }, ctxWith({ gh: { runLog: async () => ({ state: 'expired', text: '', detail: 'Log not found or expired' }) } }))
    expect(gone.data).toEqual({ run: 12, state: 'expired', detail: 'Log not found or expired', lines: [], totalLines: 0, truncated: false })
  })

  it('maps a failing gh read to a fixed error, dropping gh stderr and tokens', async () => {
    const err = Object.assign(new Error('gh: HTTP 502 ghp_SECRET1234567890 https://x'), { stderr: 'secret stderr gho_ABCDEF', args: ['api', 'x'] })
    const ctx = ctxWith({ gh: { listPRsPage: async () => { throw err }, getPRChecks: async () => { throw Object.assign(new Error('x'), { stderr: 'HTTP 404 Not Found' }) } } })
    const a = await call('prs-list', {}, ctx)
    const b = await call('checks', { pr: 1 }, ctx)
    expect(a).toEqual({ ok: false, error: { code: 'upstream', message: 'GitHub request failed' } })
    expect(b.error.code).toBe('not_found')
    expect(JSON.stringify([a, b])).not.toMatch(/SECRET|ABCDEF|stderr|502/)
  })

  it('review kinds scope to the app repo and map tool errors', async () => {
    const seen = []
    const reads = { repo: () => 'o/r', gh: {}, review: async (tool, args) => { seen.push([tool, args]); return { schema_version: 1, tool } } }
    const run = (name, params) => REGISTRY.get(name).run(plan({ type: name, ...params }).params, { reads })
    expect(await run('review-queue', { limit: 5, afterAuthored: 'cur' })).toEqual({ ok: true, data: { schema_version: 1, tool: 'review_queue' } })
    await run('review-queue', { allRepos: true })
    await run('evidence', { pr: 7 })
    await run('why-red', { pr: 7, baseRuns: 2 })
    await run('collisions', {})
    await run('collisions', { pr: 3 })
    await run('claims', { pr: 7 })
    await run('story', { pr: 7 })
    expect(seen).toEqual([
      ['review_queue', { repo: 'o/r', limit: 5, after_authored: 'cur' }],
      ['review_queue', {}],
      ['pr_evidence', { number: 7 }],
      ['why_ci_red', { number: 7, base_runs: 2 }],
      ['collisions', {}],
      ['collisions', { number: 3 }],
      ['claims_check', { number: 7 }],
      ['review_story', { number: 7 }],
    ])
    reads.review = async () => { throw Object.assign(new Error('raw gh stderr ghp_x'), { code: 'GITHUB_ERROR', extra: { kind: 'sso' } }) }
    const out = await run('evidence', { pr: 7 })
    expect(out).toEqual({ ok: false, error: { code: 'upstream', message: 'GitHub access needs SAML authorization' } })
    reads.review = async () => { throw new Error('boom ghp_x') }
    expect(JSON.stringify(await run('story', { pr: 1 }))).not.toMatch(/boom|ghp_/)
  })
})
