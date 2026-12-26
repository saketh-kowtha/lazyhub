/**
 * watch-only.test.js — fixture replay through the real runGh() chokepoint
 * (execa mocked), covering observe -> classify -> report and the read-only guarantee.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { readFileSync } from 'node:fs'

vi.mock('execa', () => ({ execa: vi.fn() }))

import { execa } from 'execa'
import { generateWatchOnlyReport } from './index.js'
import { observeRepo } from './observe.js'
import { classifyObservation } from './classify.js'
import { buildReport, explainReason, COVERAGE_STATES } from './report.js'
import { parseWatchOnlyArgs, formatWatchOnlyReport, runWatchOnly } from '../cli/watch-only.js'

const fixture = () => JSON.parse(readFileSync(new URL('./fixtures/pr-activity.json', import.meta.url), 'utf8'))
const reply = body => ({ exitCode: 0, stdout: JSON.stringify(body), stderr: '' })
const NOW = Date.parse('2026-10-21T10:40:00Z')
const run = (opts = {}) => generateWatchOnlyReport({ repo: 'acme/widgets', now: () => NOW, ...opts })
const op = (report, name) => report.operations.find(o => o.operation === name)
const events = (report, type, pred = () => true) => report.events.filter(e => e.type === type).filter(pred)

beforeEach(() => {
  execa.mockReset()
  execa.mockResolvedValue(reply(fixture()))
})

describe('classification (metadata only, evidence-bearing)', () => {
  it('attributes known Apps and bot accounts with registry evidence', async () => {
    const report = await run()
    const reviewer = events(report, 'pr_review', e => e.actors[0].login === 'copilot-pull-request-reviewer')[0]
    expect(reviewer.actors[0]).toMatchObject({ class: 'agent', registry_id: 'github-copilot-reviewer' })
    expect(reviewer.actors[0].evidence[0]).toMatchObject({ kind: 'registry_match' })
    const ci = events(report, 'check_run', e => e.detail.name === 'test')[0]
    expect(ci.actors[0]).toMatchObject({ class: 'automation', registry_id: 'github-actions', source: 'check_app' })
    expect(events(report, 'pr_review', e => e.actors[0].login === 'alice')[0].attribution).toBe('human')
    expect(events(report, 'force_push')[0]).toMatchObject({ attribution: 'agent', detail: { after: 'aaa111' } })
  })

  it('keeps unregistered bots, unlinked git identities and login/type mismatches as unknown', async () => {
    const report = await run()
    expect(events(report, 'pr_review', e => e.actors[0].login === 'mystery-bot')[0].attribution).toBe('unknown')
    expect(events(report, 'check_run', e => e.detail.name === 'build')[0].attribution).toBe('unknown')
    const botCommit = events(report, 'commit_push', e => e.pr === 102)[0]
    expect(botCommit.attribution).toBe('unknown')
    expect(botCommit.actors[0].evidence.map(x => x.kind)).toContain('self_declared_git_identity')
    const spoof = events(report, 'commit_push', e => e.pr === 103)[0]
    expect(spoof.actors[0].evidence[0].kind).toBe('registry_login_type_mismatch')
    expect(report.pull_requests.find(p => p.number === 103).author.class).toBe('unknown')
  })

  it('does not guess for a shared commit and marks human+agent events shared', async () => {
    const report = await run()
    const shared = events(report, 'commit_push', e => e.pr === 101)[0]
    expect(shared.actors).toHaveLength(2)
    expect(shared.attribution).toBe('unknown')

    const out = classifyObservation({
      pull_requests: [],
      events: [{ actors: [{ login: 'alice', type: 'User', source: 'github_actor' }, { login: 'claude', type: 'Bot', source: 'github_actor' }] }],
    })
    expect(out.events[0].attribution).toBe('shared')
  })
})

describe('report coverage', () => {
  it('never claims enforcement in watch-only and reports advisory for fully observed operations', async () => {
    const report = await run()
    expect(report).toMatchObject({ schema_version: 1, mode: 'watch_only' })
    const states = new Set(report.operations.map(o => o.coverage))
    expect(states.has('github_enforced')).toBe(false)
    expect(states.has('managed_gateway')).toBe(false)
    for (const name of ['pr_merge', 'pr_review', 'commit_push', 'force_push', 'check_run']) {
      expect(op(report, name)).toMatchObject({ coverage: 'advisory', observation: { complete: true, stale: false, gap_codes: [] }, downgrade_reasons: [] })
    }
    expect(op(report, 'pr_merge')).toMatchObject({ would_have_governed: true, observed: { total: 1 } })
    expect(op(report, 'non_github_paths').coverage).toBe('ungoverned')
    expect(op(report, 'push_without_pull_request').coverage).toBe('ungoverned')
    expect(report.observation).toMatchObject({ complete: true, truncated: false })
  })

  it('coverage does not depend on actor classification', async () => {
    const base = classifyObservation(await observeRepo({ repo: 'acme/widgets', now: () => NOW }))
    const reclassify = cls => ({ ...base, events: base.events.map(e => ({ ...e, attribution: cls })) })
    const coverage = r => buildReport(r, { now: () => NOW }).operations.map(o => o.coverage)
    expect(coverage(reclassify('agent'))).toEqual(coverage(reclassify('human')))
  })

  it('downgrades to ungoverned and records a gap when PR pages are truncated', async () => {
    const page = fixture()
    page.data.repository.pullRequests.pageInfo = { hasNextPage: true, endCursor: 'next' }
    execa.mockResolvedValue(reply(page))
    const report = await run({ maxPages: 1 })
    expect(report.observation).toMatchObject({ complete: false, truncated: true })
    expect(report.observation.gaps.map(g => g.code)).toContain('pr_page_limit')
    expect(op(report, 'pr_merge')).toMatchObject({ coverage: 'ungoverned', observation: { complete: false } })
    expect(op(report, 'pr_merge').downgrade_reasons).toContain('observation_gap:pr_page_limit')
    expect(execa).toHaveBeenCalledTimes(1)
  })

  it('attributes per-connection truncation only to the operations it affects', async () => {
    const page = fixture()
    page.data.repository.pullRequests.nodes[0].reviews.pageInfo.hasNextPage = true
    execa.mockResolvedValue(reply(page))
    const report = await run()
    expect(op(report, 'pr_review').coverage).toBe('ungoverned')
    expect(op(report, 'commit_push').coverage).toBe('advisory')
    expect(report.observation.gaps[0]).toMatchObject({ code: 'reviews_truncated', pr: 101 })
  })

  it('reports rate limiting mid-run as a gap instead of failing', async () => {
    const page = fixture()
    page.data.repository.pullRequests.pageInfo = { hasNextPage: true, endCursor: 'next' }
    execa.mockResolvedValueOnce(reply(page)).mockResolvedValueOnce({ exitCode: 1, stdout: '', stderr: 'API rate limit exceeded' })
    const report = await run()
    expect(report.observation.gaps.map(g => g.code)).toContain('rate_limited')
    expect(report.events.length).toBeGreaterThan(0)
  })

  it('downgrades every observed operation to ungoverned when the data is stale', async () => {
    const classified = classifyObservation(await observeRepo({ repo: 'acme/widgets', now: () => NOW }))
    expect(buildReport(classified, { now: () => NOW }).staleness.stale).toBe(false)
    const stale = buildReport(classified, { now: () => NOW + 3_600_000 })
    expect(stale.staleness).toMatchObject({ stale: true, age_seconds: 3600 })
    expect(op(stale, 'pr_merge')).toMatchObject({ coverage: 'ungoverned', observation: { complete: true, stale: true }, downgrade_reasons: ['stale_observation'] })
  })
})

const readOnlyViolations = ([bin, args]) => {
  const query = args.find(a => a.startsWith('query=')) || ''
  const bad = []
  if (bin !== 'gh') bad.push('binary')
  if (args.slice(0, 2).join(' ') !== 'api graphql') bad.push('not graphql')
  if (args.some(a => ['-X', '--method', '--input'].includes(a))) bad.push('method/input flag')
  if (!/^\s*query\b/.test(query) || /\bmutation\b/i.test(query)) bad.push('not a pure query')
  return bad
}

describe('read-only guarantee', () => {
  it('issues only pure GraphQL queries with integer -F variables', async () => {
    await run()
    expect(execa).toHaveBeenCalled()
    for (const call of execa.mock.calls) {
      expect(readOnlyViolations(call)).toEqual([])
      expect(call[1][call[1].indexOf('limit=20') - 1]).toBe('-F')
    }
  })

  it('the read-only check itself rejects writes', () => {
    expect(readOnlyViolations(['gh', ['api', 'graphql', '-f', 'query=mutation { mergePullRequest(input:{}) { clientMutationId } }']])).toContain('not a pure query')
    expect(readOnlyViolations(['gh', ['api', 'repos/a/b/merges', '-X', 'POST']])).toEqual(expect.arrayContaining(['not graphql', 'method/input flag']))
  })
})

describe('cli surface', () => {
  it('parses flags and rejects bad input', () => {
    expect(parseWatchOnlyArgs(['--json', '--repo=acme/widgets', '--limit', '5'])).toMatchObject({ json: true, repo: 'acme/widgets', limit: 5 })
    expect(parseWatchOnlyArgs(['--bogus']).error).toMatch(/unknown/)
    expect(parseWatchOnlyArgs(['--repo', 'nope']).error).toMatch(/owner\/name/)
    for (const args of [['--repo'], ['--repo='], ['--repo', '--json']]) {
      expect(parseWatchOnlyArgs(args).error, args.join(' ')).toBe('--repo needs owner/name')
    }
  })

  it('renders human text and sanitizes GitHub-sourced strings', async () => {
    const report = await run()
    report.actors[0].login = 'evil\u001b[31mred'
    const text = formatWatchOnlyReport(report)
    expect(text).toContain('pr_merge')
    expect(text).toContain('advisory')
    expect(text).not.toContain('\u001b')
  })
})

describe('report wording keeps attribution, observation and enforcement distinct (#281)', () => {
  const textOf = report => formatWatchOnlyReport(report)
  const opBlock = (text, name) => text.split(/\n {2}(?! )/).find(b => b.startsWith(name))
  const flat = text => text.replace(/\n\s*/g, ' ')

  it('unknown actor + complete observation: advisory coverage, attribution never read as safety or coverage', async () => {
    const text = textOf(await run())
    expect(text).toContain('Enforcement: none')
    expect(text).toContain('unattributed')
    expect(text).not.toMatch(/unknown is not safe|counts as ungoverned/)
    expect(opBlock(text, 'pr_review')).toMatch(/coverage: advisory\n\s+observation: complete, fresh/)
    expect(opBlock(text, 'pr_review')).toContain('attribution:')
  })

  it('labels never present a GitHub user account as a verified human', async () => {
    const text = textOf(await run())
    expect(text).toContain('GitHub user (not proof of a human)')
    expect(text).not.toMatch(/\bhuman \d/)
    expect(flat(text)).toContain('does not prove a human wrote the change')
  })

  it('known actor + incomplete observation: ungoverned with a plain-language reason, next step and the raw code', async () => {
    const page = fixture()
    page.data.repository.pullRequests.nodes[0].reviews.pageInfo.hasNextPage = true
    execa.mockResolvedValue(reply(page))
    const block = opBlock(textOf(await run()), 'pr_review')
    expect(block).toContain('coverage: ungoverned')
    expect(block).toContain('INCOMPLETE')
    expect(block).toContain('observation_gap:reviews_truncated')
    expect(flat(block)).toMatch(/activity beyond the read window was not observed\. next: re-run/)
  })

  it('stale data is shown as stale with a refresh step, independent of attribution', async () => {
    const classified = classifyObservation(await observeRepo({ repo: 'acme/widgets', now: () => NOW }))
    const text = textOf(buildReport(classified, { now: () => NOW + 3_600_000 }))
    expect(opBlock(text, 'pr_merge')).toContain('STALE')
    expect(flat(text)).toContain('older than 10 minutes. next: re-run to refresh')
  })

  it('permission and rate-limit gaps explain themselves', async () => {
    const page = fixture()
    page.data.repository.pullRequests.pageInfo = { hasNextPage: true, endCursor: 'next' }
    execa.mockResolvedValueOnce(reply(page)).mockResolvedValueOnce({ exitCode: 1, stdout: '', stderr: 'API rate limit exceeded' })
    const text = flat(textOf(await run()))
    expect(text).toContain('rate_limited')
    expect(text).toContain('GitHub rate limit reached; observation stopped early. next: wait for the limit to reset')
    expect(explainReason('permission_missing')[1]).toMatch(/gh auth status/)
  })

  it('renders within 80 columns without dropping the explanation', async () => {
    const report = await run()
    report.observation.gaps.push({ code: 'permission_missing', scope: 'pull_requests', operations: ['pr_merge'], detail: 'x'.repeat(150) })
    const lines = textOf(report).split('\n')
    expect(lines.filter(l => l.length > 80)).toEqual([])
    expect(lines.join('').replace(/\s/g, '')).toContain('x'.repeat(150))
  })

  it('keeps JSON enums and shape: notes gain the attribution caveat only', async () => {
    const report = await run()
    expect(report.schema_version).toBe(1)
    expect(report.operations.map(o => o.coverage).every(c => ['advisory', 'ungoverned'].includes(c))).toBe(true)
    expect(report.notes.join(' ')).toContain('unattributed activity neither grants authority nor changes coverage')
  })
})

// gh 2.89 answers a partly failed GraphQL query with exit 1 and the whole response on stdout.
const partialReply = (mutate, errors) => {
  const body = fixture()
  mutate(body.data.repository.pullRequests.nodes, body.data)
  return { exitCode: 1, stdout: JSON.stringify({ ...body, errors }), stderr: `gh: ${errors[0].message}` }
}
const prPath = (i, ...rest) => ['repository', 'pullRequests', 'nodes', i, ...rest]
const SAML = { type: 'FORBIDDEN', message: 'Resource protected by organization SAML enforcement.' }
const OBSERVED = ['pr_merge', 'pr_review', 'commit_push', 'force_push', 'check_run']

describe('partial GitHub answers (#175): not observed is never "none"', () => {
  it('a PR whose reviews GitHub refused: pr_review is ungoverned with the reason, never "no reviews"', async () => {
    execa.mockResolvedValue(partialReply(nodes => { nodes[0].reviews = null }, [{ ...SAML, path: prPath(0, 'reviews') }]))
    const report = await run()
    expect(op(report, 'pr_review')).toMatchObject({ coverage: 'ungoverned', observation: { complete: false } })
    expect(op(report, 'pr_review').downgrade_reasons).toContain('observation_gap:reviews_unreadable')
    expect(report.observation.gaps).toContainEqual(expect.objectContaining({ code: 'reviews_unreadable', pr: 101, operations: ['pr_review'] }))
    expect(report.observation.gaps.find(g => g.code === 'reviews_unreadable').detail).toMatch(/^reviews: not readable \(FORBIDDEN: Resource protected by organization SAML/)
    // Only what errored is downgraded: the rest of PR 101 and the other PRs stand.
    for (const name of ['commit_push', 'force_push', 'check_run', 'pr_merge']) expect(op(report, name).coverage, name).toBe('advisory')
    expect(report.pull_requests.find(p => p.number === 101).unreadable).toEqual([{ part: 'reviews', reason: expect.stringMatching(/^not readable \(FORBIDDEN/) }])
    expect(report.pull_requests.find(p => p.number === 102).unreadable).toBeUndefined()
    expect(report.observation).toMatchObject({ complete: false, truncated: true })
  })

  it('a check suite read that errored makes check_run ungoverned instead of "no checks"', async () => {
    execa.mockResolvedValue(partialReply(nodes => { nodes[0].headCommit.nodes[0].commit.checkSuites = null }, [{ ...SAML, path: prPath(0, 'headCommit', 'nodes', 0, 'commit', 'checkSuites') }]))
    const report = await run()
    expect(op(report, 'check_run')).toMatchObject({ coverage: 'ungoverned', observation: { gap_codes: ['check_runs_unreadable'] } })
    expect(op(report, 'pr_review').coverage).toBe('advisory')
  })

  it('a PR GitHub withheld entirely downgrades every observed operation and is not counted as examined', async () => {
    execa.mockResolvedValue(partialReply(nodes => { nodes[1] = null }, [{ ...SAML, path: prPath(1) }]))
    const report = await run()
    for (const name of OBSERVED) {
      expect(op(report, name).coverage, name).toBe('ungoverned')
      expect(op(report, name).observation.gap_codes, name).toContain('pull_request_unreadable')
    }
    // PR 102 held the only merge: its absence must not read as "nothing was merged" with full coverage.
    expect(events(report, 'pr_merge')).toEqual([])
    expect(report.observation.pull_requests_examined).toBe(2)
    expect(report.observation.gaps.find(g => g.code === 'pull_request_unreadable')).toMatchObject({ scope: 'pull_request', detail: expect.stringMatching(/^page 1, position 2: not readable \(FORBIDDEN/) })
  })

  it('an error under a field the observer does not map hides the whole PR rather than part of it', async () => {
    execa.mockResolvedValue(partialReply(nodes => { nodes[0].updatedAt = null }, [{ type: 'INTERNAL', message: 'boom', path: prPath(0, 'updatedAt') }]))
    const report = await run()
    expect(report.pull_requests.map(p => p.number)).toEqual([102, 103])
    expect(report.observation.gaps).toContainEqual(expect.objectContaining({ code: 'pull_request_unreadable', pr: 101 }))
    expect(events(report, 'pr_review', e => e.pr === 101)).toEqual([])
    expect(op(report, 'pr_review').coverage).toBe('ungoverned')
  })

  it('a null PR node with no error is still a gap, never silently skipped', async () => {
    const body = fixture()
    body.data.repository.pullRequests.nodes[2] = null
    execa.mockResolvedValue(reply(body))
    const report = await run()
    expect(report.observation.gaps).toContainEqual(expect.objectContaining({ code: 'pull_request_unreadable', detail: expect.stringContaining('GitHub returned no data') }))
    expect(op(report, 'commit_push').coverage).toBe('ungoverned')
  })

  it('an unreadable PR author is an observation gap but changes no coverage (attribution is metadata)', async () => {
    execa.mockResolvedValue(partialReply(nodes => { nodes[0].author = null }, [{ ...SAML, path: prPath(0, 'author') }]))
    const report = await run()
    for (const name of OBSERVED) expect(op(report, name).coverage, name).toBe('advisory')
    expect(report.observation.complete).toBe(false)
    expect(report.observation.gaps).toContainEqual(expect.objectContaining({ code: 'pr_author_unreadable', pr: 101, operations: [] }))
    expect(report.pull_requests.find(p => p.number === 101)).toMatchObject({ author: { login: null }, unreadable: [{ part: 'pr_author' }] })
  })

  it('a rateLimit read error only loses the budget numbers', async () => {
    execa.mockResolvedValue(partialReply((_nodes, data) => { data.rateLimit = null }, [{ type: 'INTERNAL', message: 'x', path: ['rateLimit'] }]))
    const report = await run()
    expect(report.observation).toMatchObject({ complete: true, rate_limit: null })
  })

  it('errors that cannot be placed still fail the read as before', async () => {
    const cases = [
      partialReply(() => {}, [{ type: 'INTERNAL', message: 'no path' }]),
      partialReply((_nodes, data) => { data.repository = null }, [{ type: 'NOT_FOUND', message: 'Could not resolve to a Repository', path: ['repository'] }]),
      partialReply((_nodes, data) => { data.repository.pullRequests = null }, [{ ...SAML, path: ['repository', 'pullRequests'] }]),
    ]
    for (const c of cases) {
      execa.mockResolvedValue(c)
      await expect(run()).rejects.toThrow(/could not read pull request activity/)
    }
  })

  it('a rate-limit error inside a partial answer stays a rate limit: nothing from that page is used', async () => {
    execa.mockResolvedValue(partialReply(nodes => { nodes[0].reviews = null }, [{ type: 'RATE_LIMITED', message: 'API rate limit exceeded', path: prPath(0, 'reviews') }]))
    const report = await run()
    expect(report.observation.gaps.map(g => g.code)).toEqual(['rate_limited'])
    expect(report.pull_requests).toEqual([])
    for (const name of OBSERVED) expect(op(report, name).coverage, name).toBe('ungoverned')
  })

  it('a second page that cannot be placed is a fetch_failed gap, the first page stands', async () => {
    const first = fixture()
    first.data.repository.pullRequests.pageInfo = { hasNextPage: true, endCursor: 'next' }
    execa.mockResolvedValueOnce(reply(first)).mockResolvedValueOnce(partialReply((_n, data) => { data.repository = null }, [{ type: 'NOT_FOUND', message: 'gone', path: ['repository'] }]))
    const report = await run()
    expect(report.observation.gaps.map(g => g.code)).toEqual(['fetch_failed'])
    expect(report.pull_requests).toHaveLength(3)
  })

  it('the --json output carries the gap, the downgrade and the per-PR reason, with no control characters', async () => {
    const hostile = { type: 'FORBIDDEN', message: `SAML \u001b[31mred‮ ${'a'.repeat(45)}`, path: prPath(0, 'reviews') }
    execa.mockResolvedValue(partialReply(nodes => { nodes[0].reviews = null }, [hostile]))
    const chunks = []
    const code = await runWatchOnly(['--repo', 'acme/widgets', '--json'], { out: { write: s => chunks.push(s) }, err: { write: () => {} } })
    expect(code).toBe(0)
    const text = chunks.join('')
    // eslint-disable-next-line no-control-regex
    expect(text).not.toMatch(/[\u0000-\u0008\u000b-\u001f\u007f‮]|\\u001b|\\u202e/)
    expect(text).not.toContain('a'.repeat(45))
    const json = JSON.parse(text)
    expect(json.schema_version).toBe(1)
    expect(json.operations.find(o => o.operation === 'pr_review')).toMatchObject({ coverage: 'ungoverned', observation: { complete: false, gap_codes: ['reviews_unreadable'] }, downgrade_reasons: ['observation_gap:reviews_unreadable'] })
    expect(json.observation.gaps[0]).toMatchObject({ code: 'reviews_unreadable', scope: 'reviews', pr: 101, operations: ['pr_review'] })
    expect(json.pull_requests.find(p => p.number === 101).unreadable[0]).toMatchObject({ part: 'reviews', reason: expect.stringContaining('[REDACTED]') })
    expect(json.operations.map(o => o.coverage).every(c => COVERAGE_STATES.includes(c))).toBe(true)
  })

  it('the text report says the activity was not observed and is not counted as none', async () => {
    execa.mockResolvedValue(partialReply(nodes => { nodes[0].reviews = null }, [{ ...SAML, path: prPath(0, 'reviews') }]))
    const text = formatWatchOnlyReport(await run())
    const block = text.split(/\n {2}(?! )/).find(b => b.startsWith('pr_review'))
    expect(block).toContain('coverage: ungoverned')
    expect(block).toContain('INCOMPLETE')
    expect(block.replace(/\n\s*/g, ' ')).toContain('not observed; it is not counted as none')
    expect(text.replace(/\n\s*/g, ' ')).toMatch(/reviews_unreadable \(PR #101\): reviews: not readable/)
    expect(text.split('\n').filter(l => l.length > 80)).toEqual([])
  })
})
