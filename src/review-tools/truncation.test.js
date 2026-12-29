// Paging continuation in JSON (#827, D16): every cut list says so, and gives the call that
// continues it, or says there is none. Reads are stubbed; the CLI parser is the real one, so
// `next.command` is proven to be a command lazyhub accepts and that returns the rest.
import { describe, expect, it } from 'vitest'
import { parseReviewArgs } from '../cli/review.js'
import { reviewToolByCommand, runReviewTool } from './index.js'
import { DATA_SCHEMAS, ENVELOPE_SCHEMA } from './schemas.js'
import { validateSchema } from '../test/json-schema-lite.js'
import { continuation, shellQuote } from './truncation.js'

const REPO = 'octo/app'
const NOW = Date.parse('2026-11-20T10:05:00Z')
const run = (/** @type {string} */ name, /** @type {any} */ args, /** @type {any} */ reads) => runReviewTool(name, args, { defaultRepo: REPO, reads, now: () => NOW })

// Split a printed command into argv the way a shell would (single quotes only).
function argvOf(/** @type {string} */ command) {
  const out = []
  const re = /'((?:[^']|'\\'')*)'|(\S+)/g
  for (let m = re.exec(command); m; m = re.exec(command)) out.push(m[1] !== undefined ? m[1].replaceAll("'\\''", "'") : m[2])
  return out
}

// Run the printed command: parse it with the CLI parser, then call the tool with those args.
async function followCommand(/** @type {string} */ command, /** @type {any} */ reads) {
  const [bin, cmd, ...rest] = argvOf(command)
  expect(bin).toBe('lazyhub')
  const parsed = parseReviewArgs(cmd, rest)
  expect(parsed.error).toBeUndefined()
  expect(parsed.json).toBe(true)
  return run(reviewToolByCommand(cmd)?.name || '', parsed.args, reads)
}

const commit = (/** @type {number} */ i) => ({ oid: String(i).padStart(40, '0'), committedDate: `2026-11-${String(30 - i).padStart(2, '0')}T10:00:00Z`, messageHeadline: `change ${i}`, authorLogin: 'dev', authorName: 'Dev', pr: null })

/** 5 commits, served `cap` at a time by cursor "c<offset>". */
const fileHistoryReads = () => ({
  fetchFileHistory: async (/** @type {string} */ _repo, /** @type {string} */ _path, /** @type {any} */ { cap = 300, cursor } = {}) => {
    const from = cursor ? Number(cursor.slice(1)) : 0
    const commits = [0, 1, 2, 3, 4].slice(from, from + cap).map(commit)
    const more = from + cap < 5
    return { commits, truncation: more ? { capped: true, reason: `Stopped at ${commits.length} commits; GitHub has more`, nextCursor: `c${from + cap}` } : { capped: false } }
  },
})

const prRow = (/** @type {number} */ n) => ({ number: n, title: `pr ${n}`, url: `https://github.com/${REPO}/pull/${n}`, mergedAt: '2026-11-10T00:00:00Z', mergedBy: 'm', author: 'a', approvers: [], approversComplete: true, pathUnverified: false })
const mergedReads = (/** @type {{capAt?: number}} */ { capAt } = {}) => ({
  listMergedPRs: async (/** @type {string} */ _repo, /** @type {any} */ { limit = 50, cursor } = {}) => {
    const from = cursor ? Number(cursor.slice(1)) : 0
    const all = [1, 2, 3, 4, 5]
    const items = all.slice(from, from + limit).map(prRow)
    const more = from + limit < all.length
    if (capAt && more) return { items, totalCount: 5000, truncation: { kind: 'github_cap', capped: true, reason: 'GitHub search returns at most 1000 results; narrow the date' }, nextCursor: null }
    return { items, totalCount: all.length, truncation: more ? { kind: 'limit', capped: false, reason: `Stopped after ${items.length} PRs` } : null, nextCursor: more ? `c${from + limit}` : null }
  },
})

const search = (/** @type {number} */ returned, /** @type {string|null} */ cursor) => ({ total: 90, returned, has_more: Boolean(cursor), next_cursor: cursor })
const queueReads = () => ({
  fetchReviewQueueEvidence: async (/** @type {any} */ { after = {} } = {}) => ({
    account: 'me',
    host: 'github.com',
    items: [],
    rate_limit: { low: false },
    truncation: after.reviewRequested
      ? { review_requested: search(30, null), authored: search(30, after.authored ? null : 'A1') }
      : { review_requested: search(30, 'R1'), authored: search(30, 'A1') },
  }),
})

describe('paging continuation: the envelope shape (#827)', () => {
  it('a complete read has no truncation key', async () => {
    const out = await run('file_history', { path: 'src/a.js', limit: 10 }, fileHistoryReads())
    expect(out.complete).toBe(true)
    expect(out).not.toHaveProperty('truncation')
  })

  it('file_history: a cut gives next.command and next.mcp; following it returns the rest, complete', async () => {
    const first = await run('file_history', { path: 'src/a b.js', limit: 3 }, fileHistoryReads())
    expect(first.complete).toBe(false)
    expect(validateSchema(first, ENVELOPE_SCHEMA)).toEqual([])
    expect(validateSchema(first.data, DATA_SCHEMAS.file_history, '$.data')).toEqual([])
    expect(first.truncation).toEqual([{
      path: 'data.commits',
      shown: 3,
      total: null,
      reason: expect.stringContaining('GitHub has more'),
      next: {
        cursor: 'c3',
        command: "lazyhub file-history 'src/a b.js' --repo octo/app --limit 3 --cursor c3 --json",
        mcp: { tool: 'file_history', arguments: { repo: REPO, path: 'src/a b.js', limit: 3, cursor: 'c3' } },
      },
    }])
    expect(first.notices.join(' ')).toContain(first.truncation[0].next.command)
    const rest = await followCommand(first.truncation[0].next.command, fileHistoryReads())
    expect(rest.complete).toBe(true)
    expect(rest).not.toHaveProperty('truncation')
    expect(rest.data.commits.map((/** @type {any} */ c) => c.headline)).toEqual(['change 3', 'change 4'])
    // The MCP call is accepted as is, too.
    const viaMcp = await run(first.truncation[0].next.mcp.tool, first.truncation[0].next.mcp.arguments, fileHistoryReads())
    expect(viaMcp.data.commits).toHaveLength(2)
  })

  it('merged_prs: a limit cut continues with the path and since carried over', async () => {
    const first = await run('merged_prs', { since: '2026-11-01', path: 'src', limit: 2 }, mergedReads())
    expect(first.complete).toBe(false)
    expect(first.truncation[0]).toMatchObject({ path: 'data.items', shown: 2, total: null, next: { cursor: 'c2', command: 'lazyhub merged 2026-11-01 --repo octo/app --path src --limit 2 --cursor c2 --json' } })
    const second = await followCommand(first.truncation[0].next.command, mergedReads())
    expect(second.complete).toBe(false)
    const third = await followCommand(second.truncation[0].next.command, mergedReads())
    expect(third.complete).toBe(true)
    expect(third.data.items.map((/** @type {any} */ i) => i.number)).toEqual([5])
  })

  it('--fields and --compact are carried into next.command and next.mcp (#826)', async () => {
    const withFields = await run('file_history', { path: 'src/a.js', limit: 3, fields: ['commits.oid', 'next_cursor'] }, fileHistoryReads())
    expect(withFields.truncation[0].next.command).toBe('lazyhub file-history src/a.js --repo octo/app --limit 3 --fields commits.oid,next_cursor --cursor c3 --json')
    expect(withFields.truncation[0].next.mcp.arguments).toMatchObject({ fields: ['commits.oid', 'next_cursor'], cursor: 'c3' })
    const rest = await followCommand(withFields.truncation[0].next.command, fileHistoryReads())
    expect(rest.selection).toEqual({ mode: 'fields', fields: ['commits.oid', 'next_cursor'] })
    expect(rest.complete).toBe(true)
    const compact = await run('merged_prs', { since: '2026-11-01', limit: 2, compact: true }, mergedReads())
    expect(compact.truncation[0].next.command).toBe('lazyhub merged 2026-11-01 --repo octo/app --limit 2 --compact --cursor c2 --json')
    const next = await followCommand(compact.truncation[0].next.command, mergedReads())
    expect(next.selection).toEqual({ mode: 'compact' })
  })

  it('merged_prs: GitHub search cap has next null and says how to narrow', async () => {
    const out = await run('merged_prs', { since: '2020-01-01', limit: 2 }, mergedReads({ capAt: 1 }))
    expect(out.complete).toBe(false)
    expect(out.truncation).toEqual([{ path: 'data.items', shown: 2, total: 5000, reason: expect.stringContaining('narrow the date'), next: null }])
    expect(out.notices.join(' ')).not.toContain('Continue with')
  })

  it('review_queue: both cursors ride in one command; following it completes the queue', async () => {
    const first = await run('review_queue', { limit: 30 }, queueReads())
    expect(first.complete).toBe(false)
    expect(first.truncation.map((/** @type {any} */ t) => t.source)).toEqual(['review_requested', 'authored'])
    expect(first.truncation[0]).toMatchObject({ path: 'data.groups[].items[]', shown: 30, total: 90, next: { command: 'lazyhub queue --limit 30 --after-review-requested R1 --after-authored A1 --json' } })
    expect(first.truncation[1].next.command).toBe(first.truncation[0].next.command)
    const rest = await followCommand(first.truncation[0].next.command, queueReads())
    expect(rest.complete).toBe(true)
    expect(rest).not.toHaveProperty('truncation')
  })

  it('review_queue: a search GitHub withheld has no cursor, so next is null; the other search still continues', async () => {
    const reads = { fetchReviewQueueEvidence: async () => ({ items: [], truncation: { review_requested: { total: 'unknown', returned: 0, has_more: true, next_cursor: null, unreadable: 'unknown', unavailable: 'SAML' }, authored: search(30, 'A1') } }) }
    const out = await run('review_queue', { org: 'acme' }, reads)
    const [withheld, more] = out.truncation
    expect(withheld).toMatchObject({ source: 'review_requested', total: null, next: null })
    expect(withheld.reason).toMatch(/narrow with repo or org/)
    expect(more.next.command).toBe('lazyhub queue --org acme --after-authored A1 --json')
  })

  it('pr_evidence: a file list over 300 is capped with next null, pointing at story', async () => {
    const reads = { loadEvidenceDetail: async () => ({ schema_version: 1, record: {}, files: { value: { items: [], total: 450, returned: 300, truncated: true } }, required_checks: { value: { truncated: true, total: 100 } }, head: 'abc', errors: [], fetched_at: 'now' }) }
    const out = await run('pr_evidence', { number: 7 }, reads)
    expect(out.complete).toBe(false)
    expect(out.truncation.map((/** @type {any} */ t) => [t.path, t.next])).toEqual([['data.files.value.items', null], ['data.required_checks.value', null]])
    expect(out.truncation[0]).toMatchObject({ shown: 300, total: 450 })
    expect(out.truncation[0].reason).toContain('lazyhub story 7')
  })

  it('why_ci_red: 8 failing checks, 5 analysed, the cut says so', async () => {
    const checks = Array.from({ length: 8 }, (_, i) => ({ name: `job ${i}`, status: 'completed', conclusion: 'failure', appName: 'Other' }))
    const reads = { getPR: async () => ({ baseRefName: 'main' }), getPRChecks: async () => checks, getFailedLog: async () => ({ state: 'unavailable', text: '', detail: '' }), listPRChangedPaths: async () => ({ files: [], truncated: false, error: null }), getPRFilePatch: async () => ({ status: 'none', patch: null }), getBaseCheckHistory: async () => null }
    const out = await run('why_ci_red', { number: 7 }, reads)
    expect(out.complete).toBe(false)
    expect(out.truncation).toEqual([expect.objectContaining({ path: 'data.checks', shown: 5, total: 8, next: null })])
  })

  it('claims_check: a cut file list is reported with next null', async () => {
    const reads = { getPR: async () => ({ title: 'x', body: 'Adds tests.' }), getClaimsContext: async () => ({ files: [{ path: 'a.js' }], filesTruncated: true, closing: [], issues: {} }) }
    const out = await run('claims_check', { number: 7 }, reads)
    expect(out.complete).toBe(false)
    expect(out.truncation).toEqual([expect.objectContaining({ path: 'data.claims[].evidence', shown: 1, total: null, next: null })])
  })

  it('collisions: unscanned open PRs are reported with next null (no stateless cursor exists)', async () => {
    const reads = { listOpenPRsWithFiles: async () => ({ prs: [], totalCount: 400, hasNextPage: false, endCursor: null }) }
    const out = await run('collisions', {}, reads)
    expect(out.complete).toBe(false)
    expect(out.truncation).toEqual([expect.objectContaining({ path: 'data.prs', shown: 0, total: 400, next: null })])
  })

  it('review_story: a file list GitHub cut at 3000 has next null and a way to narrow', async () => {
    const files = Array.from({ length: 100 }, (_, i) => ({ path: `src/f${i}.js`, additions: 1, deletions: 0, changeType: 'MODIFIED' }))
    const reads = { listPRFilesPage: async () => ({ files, totalCount: 3200, hasNextPage: false, endCursor: null }), getReviewDelta: async () => ({ status: 'same', reason: '' }) }
    const out = await run('review_story', { number: 7 }, reads)
    expect(out.complete).toBe(false)
    expect(out.truncation).toEqual([expect.objectContaining({ path: 'data.steps[].files', shown: 100, total: 3200, next: null })])
    expect(out.truncation[0].reason).toMatch(/3000/)
  })

  it('merge_readiness: a review list GitHub cut is reported with next null', async () => {
    const facts = { state: 'OPEN', isDraft: false, mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN', reviewDecision: 'APPROVED', latestReviews: { totalCount: 150, nodes: Array.from({ length: 100 }, () => ({ state: 'APPROVED', author: { login: 'r' } })) }, reviewRequests: { totalCount: 0, nodes: [] }, contexts: [] }
    const out = await run('merge_readiness', { number: 7 }, { getMergeReadinessFacts: async () => facts })
    expect(out.complete).toBe(false)
    expect(out.truncation).toEqual([expect.objectContaining({ path: 'data.reviews', shown: 100, total: 150, next: null })])
  })
})

describe('paging continuation: command building (#827)', () => {
  const tool = { name: 'file_history', command: 'file-history' }
  it('quotes anything a shell would split or expand, and a leading dash', () => {
    expect(shellQuote('src/a.js')).toBe('src/a.js')
    expect(shellQuote("it's $HOME;rm")).toBe("'it'\\''s $HOME;rm'")
    expect(shellQuote('-x')).toBe("'-x'")
  })
  it('puts the cursor last, after every carried argument', () => {
    expect(continuation(tool, REPO, { path: 'a.js', cursor: 'old', since: '2026-01-01' }, { cursor: 'new' }).command)
      .toBe('lazyhub file-history a.js --repo octo/app --since 2026-01-01 --cursor new --json')
  })
})
