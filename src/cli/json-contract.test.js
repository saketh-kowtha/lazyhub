// The --json contract of the non-review commands (#825): schema_version on every document, and a JSON
// error `{schema_version, error:{code, class, message}}` on stdout with the exit code each command
// already used. The review commands' own contract is tested in review.test.js.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../config.js', () => ({ loadConfig: () => ({}) }))
vi.mock('../daemon/server.js', () => ({ startDaemon: vi.fn() }))
vi.mock('../daemon/lifecycle.js', () => ({
  daemonSocketPath: () => '/tmp/lh-contract.sock',
  daemonTokenPath: () => '/tmp/lh-contract.token',
  requestDaemon: vi.fn(),
}))
vi.mock('../executor/activity.js', () => ({ resolveCurrentRepo: vi.fn() }))
vi.mock('../watch-only/index.js', () => ({ generateWatchOnlyReport: vi.fn() }))
vi.mock('./doctor/gh.js', () => ({ checkGh: vi.fn(async () => ({ ok: true, checks: [] })) }))
vi.mock('./doctor/coverage.js', () => ({ checkCoverage: vi.fn(), formatCoverageReport: vi.fn() }))

const { runServe } = await import('./serve.js')
const { runStatus } = await import('./status.js')
const { runWatchOnly } = await import('./watch-only.js')
const { runDoctor } = await import('./doctor/index.js')
const { requestDaemon } = await import('../daemon/lifecycle.js')
const { generateWatchOnlyReport } = await import('../watch-only/index.js')
const { resolveCurrentRepo } = await import('../executor/activity.js')
const { checkCoverage } = await import('./doctor/coverage.js')

const ESC = String.fromCharCode(27)
const sink = () => { const c = []; return { write: s => { c.push(String(s)) }, text: () => c.join('') } }
const oneDoc = text => { expect(text.trim().split('\n')).toHaveLength(1); return JSON.parse(text) }
const noColor = text => expect(text).not.toContain(ESC)

describe('serve --json', () => {
  let out
  let err
  beforeEach(() => {
    out = []
    err = []
    vi.spyOn(process.stdout, 'write').mockImplementation(s => { out.push(String(s)); return true })
    vi.spyOn(process.stderr, 'write').mockImplementation(s => { err.push(String(s)); return true })
    requestDaemon.mockReset()
  })
  afterEach(() => vi.restoreAllMocks())

  it('--status running carries schema_version and the daemon fields', async () => {
    requestDaemon.mockResolvedValue({ status: { pid: 42, clients: 1, socketPath: '/s' } })
    expect(await runServe(['--status', '--json'])).toBe(0)
    expect(JSON.parse(out.join(''))).toEqual({ schema_version: 1, pid: 42, clients: 1, socketPath: '/s' })
  })

  it('--status not running is a state, not an error: running:false and the string error stay', async () => {
    requestDaemon.mockRejectedValue(new Error('ECONNREFUSED'))
    expect(await runServe(['--status', '--json'])).toBe(1)
    const body = JSON.parse(out.join(''))
    expect(body).toMatchObject({ schema_version: 1, running: false, error: 'ECONNREFUSED' })
  })

  it('--stop success carries schema_version', async () => {
    requestDaemon.mockResolvedValue({})
    expect(await runServe(['--stop', '--json'])).toBe(0)
    expect(JSON.parse(out.join(''))).toEqual({ schema_version: 1, ok: true })
  })

  it('--stop failure: exit 1 and a JSON error on stdout (plain line stays on stderr)', async () => {
    requestDaemon.mockRejectedValue(new Error('unauthorized'))
    expect(await runServe(['--stop', '--json'])).toBe(1)
    const body = oneDoc(out.join(''))
    expect(body).toMatchObject({ schema_version: 1, error: { class: 'internal', message: expect.stringContaining('unauthorized') } })
    expect(err.join('')).toContain('stop failed: unauthorized')
  })

  it('--stop failure without --json prints no JSON', async () => {
    requestDaemon.mockRejectedValue(new Error('unauthorized'))
    expect(await runServe(['--stop'])).toBe(1)
    expect(out.join('')).toBe('')
  })
})

describe('status --format json', () => {
  const capture = async args => {
    const out = []
    const err = []
    const o = vi.spyOn(process.stdout, 'write').mockImplementation(s => { out.push(String(s)); return true })
    const e = vi.spyOn(process.stderr, 'write').mockImplementation(s => { err.push(String(s)); return true })
    try { return { code: await runStatus(args), out: out.join(''), err: err.join('') } } finally { o.mockRestore(); e.mockRestore() }
  }

  it('success document has schema_version and no color', async () => {
    const r = await capture(['--format', 'json'])
    expect(r.code).toBe(0)
    expect(oneDoc(r.out).schema_version).toBe(1)
    noColor(r.out)
  })

  it('invalid args in JSON mode: exit 2 and a JSON error on stdout', async () => {
    const r = await capture(['--format=json', '--wat'])
    expect(r.code).toBe(2)
    expect(oneDoc(r.out)).toMatchObject({ schema_version: 1, error: { code: 'INVALID_ARGUMENTS', class: 'invalid_args', message: expect.stringContaining('--wat') } })
  })

  it('invalid args outside JSON mode print no JSON', async () => {
    const r = await capture(['--format=csv'])
    expect(r.code).toBe(2)
    expect(r.out).toBe('')
  })
})

describe('watch-only --json', () => {
  afterEach(() => vi.resetAllMocks())

  it('invalid args: exit 2 and a JSON error', async () => {
    const out = sink()
    expect(await runWatchOnly(['--json', '--limit', '0'], { out, err: sink() })).toBe(2)
    expect(oneDoc(out.text())).toMatchObject({ schema_version: 1, error: { code: 'INVALID_ARGUMENTS', class: 'invalid_args' } })
  })

  it.each([
    ['HTTP 404: Not Found', 'gh: Not Found (HTTP 404)', 'not_found'],
    ['HTTP 403: API rate limit exceeded', 'gh: API rate limit exceeded for user (HTTP 403)', 'rate_limited'],
    ['HTTP 401', 'To get started with GitHub CLI, please run:  gh auth login', 'auth'],
  ])('a failed GitHub read (%s): exit 1 and class %s', async (message, stderr, klass) => {
    generateWatchOnlyReport.mockRejectedValueOnce(Object.assign(new Error(message), { stderr, exitCode: 1, args: ['api', 'repos/o/r/pulls'] }))
    const out = sink()
    expect(await runWatchOnly(['--json', '--repo', 'o/r'], { out, err: sink() })).toBe(1)
    const body = oneDoc(out.text())
    expect(body).toMatchObject({ schema_version: 1, error: { code: 'GITHUB_ERROR', class: klass, kind: expect.any(String) } })
    noColor(out.text())
  })

  it('success keeps the report and its schema_version', async () => {
    generateWatchOnlyReport.mockResolvedValueOnce({ schema_version: 1, mode: 'watch_only' })
    const out = sink()
    expect(await runWatchOnly(['--json', '--repo', 'o/r'], { out, err: sink() })).toBe(0)
    expect(JSON.parse(out.text()).schema_version).toBe(1)
  })

  it('without --json a failure prints nothing on stdout', async () => {
    generateWatchOnlyReport.mockRejectedValueOnce(new Error('x'))
    const out = sink()
    expect(await runWatchOnly(['--repo', 'o/r'], { out, err: sink() })).toBe(1)
    expect(out.text()).toBe('')
  })
})

describe('doctor --json', () => {
  afterEach(() => vi.resetAllMocks())

  it('--config document has schema_version first', async () => {
    const { checkGh } = await import('./doctor/gh.js')
    checkGh.mockResolvedValue({ ok: true, checks: [] })
    const out = sink()
    await runDoctor(['--config', '--json'], out, sink())
    const body = JSON.parse(out.text())
    expect(body.schema_version).toBe(1)
    expect(Object.keys(body)[0]).toBe('schema_version')
    expect(body).toHaveProperty('checks')
  })

  it('invalid args: exit 2 and a JSON error', async () => {
    const out = sink()
    expect(await runDoctor(['--json', '--wat'], out, sink())).toBe(2)
    expect(oneDoc(out.text())).toMatchObject({ schema_version: 1, error: { code: 'INVALID_ARGUMENTS', class: 'invalid_args' } })
  })

  it('invalid args without --json print nothing on stdout', async () => {
    const out = sink()
    expect(await runDoctor(['--wat'], out, sink())).toBe(2)
    expect(out.text()).toBe('')
  })

  it('--coverage failure: exit 1 and a classified JSON error', async () => {
    resolveCurrentRepo.mockResolvedValue('o/r')
    checkCoverage.mockRejectedValue(Object.assign(new Error('HTTP 404: Not Found'), { stderr: 'gh: Not Found (HTTP 404)', exitCode: 1, args: ['api', 'repos/o/r'] }))
    const out = sink()
    expect(await runDoctor(['--coverage', '--json'], out, sink())).toBe(1)
    expect(oneDoc(out.text())).toMatchObject({ schema_version: 1, error: { code: 'GITHUB_ERROR', class: 'not_found' } })
  })
})
