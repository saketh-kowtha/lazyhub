// `lazyhub <review command> --json` (#627) in-process: argument parsing, exit codes, structured
// errors, and the same envelope the MCP tools return (the real core; only gh is the fixture).
import { describe, expect, it, vi } from 'vitest'

const gh = vi.hoisted(() => ({ calls: /** @type {string[][]} */ ([]) }))
vi.mock('execa', async () => {
  const { ghFixture } = await import('../test/review-gh-fixture.js')
  return {
    execa: vi.fn((_cmd, args = []) => {
      gh.calls.push([...args])
      const r = ghFixture(args)
      const result = 'err' in r ? { stdout: r.err.stdout || '', stderr: r.err.stderr, exitCode: r.err.code } : { stdout: r.out, stderr: '', exitCode: 0 }
      return Object.assign(Promise.resolve(result), { stdin: { write() {}, end() {} } })
    }),
  }
})

import { EXIT, REVIEW_COMMANDS, REVIEW_USAGE, parseReviewArgs, runReviewCli } from './review.js'
import { runReviewTool } from '../review-tools/index.js'
import { classifyGh } from '../daemon/protocol.js'
import { FORBIDDEN, MISSING, REPO } from '../test/review-gh-fixture.js'
import { validateSchema } from '../test/json-schema-lite.js'
import { ENVELOPE_SCHEMA, ERROR_SCHEMA } from '../review-tools/schemas.js'

const NOW = Date.parse('2026-11-20T10:05:00Z')

/**
 * @param {string} command
 * @param {string[]} argv
 * @param {{ok: boolean, message?: string}} [pre]
 */
async function cli(command, argv, pre = { ok: true }) {
  const out = { stdout: '', stderr: '' }
  const io = {
    stdout: { write: (/** @type {string} */ s, /** @type {any} */ cb) => { out.stdout += s; cb?.() } },
    stderr: { write: (/** @type {string} */ s, /** @type {any} */ cb) => { out.stderr += s; cb?.() } },
  }
  const preflight = vi.fn(async () => pre)
  const code = await runReviewCli(command, argv, {
    io,
    preflight,
    run: (name, args, o) => runReviewTool(name, args, { ...o, now: () => NOW }),
  })
  return { code, ...out, preflight }
}

describe('lazyhub review commands --json (#627)', () => {
  it.each([
    ['queue', ['--json']],
    ['evidence', ['7', '--repo', REPO, '--json']],
    ['why-red', ['#7', `--repo=${REPO}`, '--json', '--base-runs', '2']],
    ['claims', [`${REPO}#7`, '--json']],
    ['collisions', ['--json', '--repo', REPO]],
    ['collisions', [`https://github.com/${REPO}/pull/7`, '--json']],
    ['story', ['7', '--repo', REPO, '--json']],
    ['merge-readiness', ['7', '--repo', REPO, '--json']],
    ['file-history', ['src/app.js', '--repo', REPO, '--since', '2026-11-01', '--limit', '5', '--json']],
    ['merged', ['2026-11-01', '--repo', REPO, '--path', 'src', '--json']],
  ])('%s %j prints one envelope on stdout and exits 0', async (command, argv) => {
    gh.calls.length = 0
    const r = await cli(command, argv)
    expect(r.stderr).toBe('')
    expect(r.code).toBe(EXIT.OK)
    expect(r.stdout.endsWith('\n')).toBe(true)
    expect(r.stdout.trim().split('\n')).toHaveLength(1)
    const body = JSON.parse(r.stdout)
    expect(validateSchema(body, ENVELOPE_SCHEMA)).toEqual([])
    expect(r.stdout).not.toMatch(FORBIDDEN)
    for (const call of gh.calls) expect(classifyGh(call)).toBe('read')
  })

  it('returns exactly what the MCP tool returns for the same input', async () => {
    const r = await cli('evidence', ['7', '--repo', REPO, '--json'])
    const direct = await runReviewTool('pr_evidence', { repo: REPO, number: 7 }, { now: () => NOW })
    expect(JSON.parse(r.stdout)).toEqual(direct)
  })

  it.each([
    ['evidence', ['--json'], /needs a PR number/],
    ['evidence', ['7', '8', '--json'], /at most one/],
    ['evidence', ['7', '--bogus', '--json'], /unknown option: --bogus/],
    ['evidence', ['7', '--repo', '--json'], /--repo needs a value/],
    ['evidence', ['7', '--repo', 'a/b', '--repo', 'c/d', '--json'], /only once/],
    ['evidence', ['c/d#7', '--repo', 'a/b', '--json'], /conflicts/],
    ['evidence', [`https://github.com/${REPO}/issues/7`, '--json'], /not an issue/],
    ['evidence', ['nope', '--json'], /not a PR or issue reference/],
    ['queue', ['7', '--json'], /takes no PR reference/],
    ['queue', ['--base-runs', '2', '--json'], /does not apply to queue/],
    ['queue', ['--limit', '99', '--json'], /between 1 and 50/],
    ['queue', ['--limit', 'many', '--json'], /between 1 and 50/],
    ['evidence', ['7', '--repo', 'not a repo', '--json'], /owner\/name/],
    ['merge-readiness', ['--json'], /needs a PR number/],
    ['file-history', ['--json'], /needs a file path/],
    ['file-history', ['a.js', 'b.js', '--json'], /expected one path/],
    ['merged', ['2026-11-01', '2026-11-02', '--json'], /expected one date, YYYY-MM-DD/],
    ['file-history', ['a.js', '--since', 'yesterday', '--json'], /YYYY-MM-DD/],
    ['file-history', ['a.js', '--path', 'x', '--json'], /does not apply to file-history/],
    ['file-history', ['a.js', '--limit', '0', '--json'], /between 1 and 1000/],
    ['merged', ['--json'], /needs a date/],
    ['merged', ['2026-13-01', '--json'], /YYYY-MM-DD/],
    ['merged', ['2026-11-01', '--since', '2026-11-02', '--json'], /does not apply to merged/],
    ['merged', ['2026-11-01', '--cursor', 'a b', '--json'], /next_cursor/],
    ['queue', ['--cursor', 'QQ==', '--json'], /does not apply to queue/],
  ])('%s %j: exit 2, structured error, no gh call', async (command, argv, msg) => {
    gh.calls.length = 0
    const r = await cli(command, argv)
    expect(r.code).toBe(EXIT.USAGE)
    const body = JSON.parse(r.stdout)
    expect(validateSchema(body, ERROR_SCHEMA)).toEqual([])
    expect(body.error.message).toMatch(msg)
    expect(r.stderr).toMatch(/^lazyhub: /)
    expect(r.preflight).not.toHaveBeenCalled()
    expect(gh.calls).toEqual([])
  })

  it('a cut list: complete false, next_cursor and a notice with the exact next command (D16, #837)', async () => {
    const r = await cli('file-history', ['src/big.js', '--repo', REPO, '--limit', '2', '--json'])
    expect(r.code).toBe(EXIT.OK)
    const body = JSON.parse(r.stdout)
    expect(body).toMatchObject({ tool: 'file_history', complete: false, data: { next_cursor: 'Y3Vyc29yOjI=' } })
    expect(body.notices.join(' ')).toContain('lazyhub file-history src/big.js --repo octo/app --limit 2 --cursor Y3Vyc29yOjI= --json')
  })

  it('a missing PR is a not_found error with exit 1', async () => {
    const r = await cli('merge-readiness', ['999', '--repo', REPO, '--json'])
    expect(r.code).toBe(EXIT.GITHUB)
    expect(JSON.parse(r.stdout)).toMatchObject({ tool: 'merge_readiness', error: { code: 'GITHUB_ERROR', class: 'not_found' } })
  })

  it('without --json: exit 2 with a hint, nothing on stdout', async () => {
    const r = await cli('evidence', ['7'])
    expect(r.code).toBe(EXIT.USAGE)
    expect(r.stdout).toBe('')
    expect(r.stderr).toMatch(/add --json/)
  })

  it('--help prints the command usage and exits 0', async () => {
    const r = await cli('why-red', ['--help'])
    expect(r.code).toBe(EXIT.OK)
    expect(r.stdout.startsWith(REVIEW_USAGE)).toBe(true)
    for (const [command] of REVIEW_COMMANDS) expect(REVIEW_USAGE).toContain(`  ${command}`)
  })

  it('setup problems: exit 3 and a SETUP error, never a prompt', async () => {
    const r = await cli('evidence', ['7', '--repo', REPO, '--json'], { ok: false, message: 'lazyhub --mcp: not authenticated with github.com; run `gh auth login`, then restart' })
    expect(r.code).toBe(EXIT.SETUP)
    const body = JSON.parse(r.stdout)
    expect(body.error).toMatchObject({ code: 'SETUP', class: 'auth', message: expect.stringMatching(/^not authenticated/) })
  })

  it('a failed GitHub read: exit 1 and a GITHUB_ERROR with its kind', async () => {
    const r = await cli('evidence', [String(MISSING), '--repo', REPO, '--json'])
    expect(r.code).toBe(EXIT.GITHUB)
    const body = JSON.parse(r.stdout)
    expect(body.error.code).toBe('GITHUB_ERROR')
    expect(typeof body.error.kind).toBe('string')
    expect(body.error.class).toBe('not_found')
    expect(validateSchema(body, ERROR_SCHEMA)).toEqual([])
  })

  it('no repository resolved: exit 2 with INVALID_REPO', async () => {
    const saved = process.env.GHUI_REPO
    delete process.env.GHUI_REPO
    try {
      const r = await cli('story', ['7', '--json'])
      expect(r.code).toBe(EXIT.USAGE)
      expect(JSON.parse(r.stdout).error).toMatchObject({ code: 'INVALID_REPO', class: 'invalid_args' })
    } finally {
      if (saved !== undefined) process.env.GHUI_REPO = saved
    }
  })

  it('an unexpected throw is still a structured GitHub error', async () => {
    const out = { stdout: '' }
    const io = { stdout: { write: (/** @type {string} */ s, /** @type {any} */ cb) => { out.stdout += s; cb?.() } }, stderr: { write: (/** @type {string} */ _s, /** @type {any} */ cb) => cb?.() } }
    const code = await runReviewCli('queue', ['--json'], { io, preflight: async () => ({ ok: true }), run: async () => { throw new Error('boom\u001b[31m') } })
    expect(code).toBe(EXIT.GITHUB)
    expect(JSON.parse(out.stdout).error).toMatchObject({ code: 'GITHUB_ERROR', class: 'internal', message: 'boom' })
  })

  it('an unknown command prints usage and exits 2', async () => {
    const r = await cli('nope', ['--json'])
    expect(r.code).toBe(EXIT.USAGE)
    expect(r.stderr).toContain('Usage: lazyhub <command>')
  })

  it('parseReviewArgs maps flags to core inputs', () => {
    expect(parseReviewArgs('queue', ['--json', '--org', 'octo', '--limit=5', '--after-authored', 'Y3Vy', '--after-review-requested=QQ=='])).toEqual({
      json: true, args: { org: 'octo', limit: 5, after_authored: 'Y3Vy', after_review_requested: 'QQ==' },
    })
    expect(parseReviewArgs('collisions', ['--json']).args).toEqual({})
    expect(parseReviewArgs('file-history', ['src/a b.js', '--since=2026-11-01', '--limit', '7', '--cursor', 'QQ==', '--json']).args).toEqual({ path: 'src/a b.js', since: '2026-11-01', limit: 7, cursor: 'QQ==' })
    expect(parseReviewArgs('merged', ['2026-11-01', '--path', 'src', '--json']).args).toEqual({ since: '2026-11-01', path: 'src' })
    expect(parseReviewArgs('merge-readiness', ['#7', '--json']).args).toEqual({ number: 7 })
    expect(parseReviewArgs('evidence', ['https://ghe.example.com/a/b/pull/3', '--json'], { hosts: ['ghe.example.com'] }).args).toEqual({ repo: 'a/b', number: 3 })
  })
})

describe('--fields and --compact (#826)', () => {
  it('parses --fields (both spellings) and --compact into core inputs', () => {
    expect(parseReviewArgs('why-red', ['7', '--fields', 'state, checks.name', '--compact', '--json']).args).toEqual({ number: 7, fields: ['state', 'checks.name'], compact: true })
    expect(parseReviewArgs('queue', ['--fields=truncation', '--json']).args).toEqual({ fields: ['truncation'] })
    expect(parseReviewArgs('queue', ['--compact', '--compact', '--json']).error).toMatch(/--compact may be given only once/)
    expect(parseReviewArgs('queue', ['--fields', 'a', '--fields', 'b', '--json']).error).toMatch(/only once/)
    expect(parseReviewArgs('queue', ['--fields', '--json']).error).toMatch(/--fields needs a value/)
  })

  it('--fields prints the selected data inside the full envelope', async () => {
    const r = await cli('merge-readiness', ['7', '--repo', REPO, '--fields', 'ready,checks.state', '--json'])
    expect(r.code).toBe(EXIT.OK)
    const body = JSON.parse(r.stdout)
    expect(Object.keys(body.data)).toEqual(['ready', 'checks'])
    expect(Object.keys(body.data.checks)).toEqual(['state'])
    expect(body).toMatchObject({ schema_version: 1, tool: 'merge_readiness', selection: { mode: 'fields', fields: ['ready', 'checks.state'] } })
    expect(validateSchema(body, ENVELOPE_SCHEMA)).toEqual([])
  })

  it('--compact prints fewer bytes than the default, on one line', async () => {
    const full = await cli('why-red', ['7', '--repo', REPO, '--json'])
    const compact = await cli('why-red', ['7', '--repo', REPO, '--compact', '--json'])
    expect(compact.code).toBe(EXIT.OK)
    expect(compact.stdout.trim().split('\n')).toHaveLength(1)
    expect(compact.stdout.length).toBeLessThan(full.stdout.length)
    expect(JSON.parse(compact.stdout).selection).toEqual({ mode: 'compact' })
  })

  it('an unknown field is invalid_args, exit 2, listing the valid names, with no gh call', async () => {
    gh.calls.length = 0
    const r = await cli('why-red', ['7', '--repo', REPO, '--fields', 'state,bogus', '--json'])
    expect(r.code).toBe(EXIT.USAGE)
    expect(r.preflight).not.toHaveBeenCalled()
    expect(gh.calls).toEqual([])
    const body = JSON.parse(r.stdout)
    expect(validateSchema(body, ERROR_SCHEMA)).toEqual([])
    expect(body.error).toMatchObject({ code: 'INVALID_ARGUMENTS', class: 'invalid_args' })
    expect(body.error.message).toMatch(/unknown field "bogus" for why_ci_red; valid top-level fields: state, base_branch, total_failing, pending, not_analysed, checks/)
  })

  it('the help text documents both flags', () => {
    expect(REVIEW_USAGE).toMatch(/--fields a,b\.c/)
    expect(REVIEW_USAGE).toMatch(/--compact/)
  })
})
