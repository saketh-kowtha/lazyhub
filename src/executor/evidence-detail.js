/**
 * executor/evidence-detail.js - the read-only evidence DETAIL for one PR (#175, #127).
 *
 * Builds on the per-PR record in evidence.js / activity.js (`fetchPRReviewEvidence`) and adds
 * what that record does not carry: file-level diff facts, the required-checks read, and the
 * inspected-revision / freshness comparison. Display evidence only: nothing here is an
 * authorization input and nothing is written (ARCHITECT_DECISIONS D1, THREAT_MODEL T1/T3/T7).
 * Exact binding to a head stays with the approval work (#235/#244/#278).
 *
 * STABLE API (the review queue, #177, may consume these; names and shapes will not change
 * without a bump of EVIDENCE_DETAIL_VERSION):
 *
 *   loadEvidenceDetail(repo, number, { cache?, force?, inspectedHead?, inspectedBase?, now? })
 *       -> Promise<EvidenceDetail>
 *      Three independent reads (record, files, required checks). The record failing throws; the
 *      other two degrade to an explicit `unknown` fact plus an entry in `errors`, never a guess.
 *   classifyPath(path) -> 'test' | 'docs' | 'ci' | 'lockfile' | 'manifest' | 'source'
 *   fileObservations(files) -> observation[]            deterministic, each cites a path
 *   compareHead(inspectedHead, currentHead) -> { state: 'current'|'stale'|'unknown', inspected, current }
 *   compareBase(inspectedBase, currentBase) -> the same shape for the base branch (a retarget)
 *   freshness(fetchedAt, now?, ttlMs?) -> { age_ms, stale }
 *   evidenceRows(detail, { now? }) -> Row[]             the flat, ordered, display-ready model
 *      Sections follow GitHub's PR tabs (EVIDENCE_SECTIONS): Attention, then Conversation, Commits,
 *      Checks and Files changed, then the author's own words and anything not read.
 *   evidenceStrip(snapshot, { now?, diffHead? }) -> Part[]   the one-line summary the read-only diff
 *      shows above the patch: warnings (moved head, retargeted base, unknown facts, stale reading)
 *      first, then the checks / review / thread facts. Part: { tone, text }.
 *   returnTarget({ view, position, filter, key }) -> frozen { view, position, filter, key }
 *      The shape a caller (queue or detail) passes to the evidence view to get back where it was.
 *
 * EvidenceDetail:
 *   { schema_version, record, files, required_checks, head: compareHead(...), base: compareBase(...), errors: [{part, message}], fetched_at }
 *   record          the evidence.js record with facts.required_checks replaced by `required_checks`
 *   files           fact whose value is { items[{path,additions,deletions,change_type,kind}], total,
 *                   returned, truncated, head } (value 'unknown' when it could not be read)
 *   required_checks fact whose value is { required, passing, failing, pending, total, truncated, head }
 *
 * Row: { section, label, value, tone: 'ok'|'bad'|'warn'|'muted'|'plain', source, fetched_at, untrusted?, explain }
 *   `untrusted` rows hold author-written prose (already cleaned by sanitize()); they are display
 *   only. Every other row is a computed fact with its source and read time. `explain` is a fixed
 *   plain-language sentence for the row (evidence-explain.js), never GitHub text.
 *   ageText(ageMs) -> '12s ago' | '4m ago' | '2h ago' | '3d ago' | 'time unknown'
 *
 * D16: file lists are read by cursor to FILE_CEILING and `truncated` says so with the total;
 * counts that cover only fetched checks/threads are marked as lower bounds, never as totals.
 */

import { runGh } from './core.js'
import { compatHost, withSchemaFallback } from './schema-compat.js'
import { isOwnerName } from '../config/schema.js'
import { sanitize, sanitizePath, sanitizeRaw } from '../utils-core.js'
import { UNKNOWN, fact, attentionReasons, queueGroup } from './evidence.js'
import { fetchPRReviewEvidence } from './activity.js'
import { explainRow } from './evidence-explain.js'

export const EVIDENCE_DETAIL_VERSION = 1
const FILES_PAGE = 100
/** Files read per PR (3 cursor pages). GitHub caps a PR at 3000; the rest is reported, not hidden. */
export const FILE_CEILING = 300
const CHECKS_PAGE = 100
/** Record older than this is shown as stale and is not trusted as current. */
export const FRESH_MS = 60_000

const FILES_QUERY = `
query($owner: String!, $name: String!, $number: Int!, $limit: Int!, $after: String) {
  repository(owner: $owner, name: $name) {
    pullRequest(number: $number) {
      headRefOid
      files(first: $limit, after: $after) {
        totalCount
        pageInfo { hasNextPage endCursor }
        nodes { path additions deletions changeType }
      }
    }
  }
}`

// isRequired is evaluated by GitHub for this PR, so it needs no branch-protection admin read.
const REQUIRED_QUERY = `
query($owner: String!, $name: String!, $number: Int!, $limit: Int!) {
  repository(owner: $owner, name: $name) {
    pullRequest(number: $number) {
      headRefOid
      commits(last: 1) { nodes { commit { statusCheckRollup { contexts(first: $limit) {
        totalCount
        pageInfo { hasNextPage }
        nodes {
          __typename
          ... on CheckRun { name status conclusion isRequired(pullRequestNumber: $number) }
          ... on StatusContext { context state isRequired(pullRequestNumber: $number) }
        }
      } } } } }
    }
  }
}`

const PATH_KINDS = /** @type {const} */ ([
  ['ci', /^\.github\/workflows\//],
  ['lockfile', /(^|\/)(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|Cargo\.lock|go\.sum|poetry\.lock|Gemfile\.lock|composer\.lock)$/],
  ['manifest', /(^|\/)(package\.json|go\.mod|Cargo\.toml|requirements\.txt|pyproject\.toml|Gemfile|composer\.json|pom\.xml)$/],
  ['test', /(^|\/)(tests?|__tests__|spec|specs)\/|\.(test|spec)\.[cm]?[jt]sx?$|_test\.go$|(^|\/)test_[^/]*\.py$|_spec\.rb$/],
  ['docs', /(^|\/)docs?\/|\.(md|mdx|rst|txt)$/i],
])

/**
 * Deterministic, path-only classification. It says what a path LOOKS like, not what the change does.
 * @param {string} path
 * @returns {'test'|'docs'|'ci'|'lockfile'|'manifest'|'source'}
 */
export function classifyPath(path) {
  const p = String(path || '')
  for (const [kind, re] of PATH_KINDS) if (re.test(p)) return kind
  return 'source'
}

/**
 * Neutral observations about the changed files. Each cites the paths it came from and is a
 * pointer for a human, not a verdict.
 * @param {{path: string, change_type: string, kind: string}[]} files
 */
export function fileObservations(files) {
  /** @type {{code: string, paths: string[]}[]} */
  const out = []
  const pick = (/** @type {(f: any) => boolean} */ pred) => files.filter(pred).map(f => f.path)
  const testsRemoved = pick(f => f.kind === 'test' && f.change_type === 'DELETED')
  if (testsRemoved.length) out.push({ code: 'tests_removed', paths: testsRemoved })
  const ci = pick(f => f.kind === 'ci')
  if (ci.length) out.push({ code: 'ci_workflow_changed', paths: ci })
  const manifests = files.some(f => f.kind === 'manifest')
  const locks = pick(f => f.kind === 'lockfile')
  if (locks.length && !manifests) out.push({ code: 'lockfile_without_manifest', paths: locks })
  if (files.length > 0 && !files.some(f => f.kind === 'test') && files.some(f => f.kind === 'source')) out.push({ code: 'no_test_files_changed', paths: [] })
  return out
}

/**
 * Inspected revision vs the revision GitHub reports now.
 * @param {string|null|undefined} inspectedHead
 * @param {string|null|undefined} currentHead
 * @returns {{state: 'current'|'stale'|'unknown', inspected: string|null, current: string|null}}
 */
export function compareHead(inspectedHead, currentHead) {
  const inspected = inspectedHead && inspectedHead !== UNKNOWN ? inspectedHead : null
  const current = currentHead && currentHead !== UNKNOWN ? currentHead : null
  if (!inspected || !current) return { state: 'unknown', inspected, current }
  return { state: inspected === current ? 'current' : 'stale', inspected, current }
}

/**
 * Base branch the user first inspected vs the one GitHub reports now. A retarget changes what the
 * diff, the checks and the reviews are judged against; the base branch moving forward does not
 * change GitHub's PR diff (it is computed from the merge base), so only the branch name is compared.
 * @param {string|null|undefined} inspectedBase
 * @param {string|null|undefined} currentBase
 * @returns {{state: 'current'|'stale'|'unknown', inspected: string|null, current: string|null}}
 */
export function compareBase(inspectedBase, currentBase) {
  return compareHead(inspectedBase, currentBase)
}

/**
 * @param {string|null|undefined} fetchedAt ISO time
 * @param {number} [now]
 * @param {number} [ttlMs]
 */
export function freshness(fetchedAt, now = Date.now(), ttlMs = FRESH_MS) {
  const at = Date.parse(String(fetchedAt || ''))
  if (!Number.isFinite(at)) return { age_ms: /** @type {number|null} */ (null), stale: true }
  const age = Math.max(0, now - at)
  return { age_ms: /** @type {number|null} */ (age), stale: age > ttlMs }
}

/**
 * Short age of a reading: `12s ago`, `4m ago`, `2h ago`; `time unknown` without a valid age.
 * @param {number|null|undefined} ageMs
 */
export function ageText(ageMs) {
  if (ageMs == null || !Number.isFinite(ageMs) || ageMs < 0) return 'time unknown'
  const s = Math.floor(ageMs / 1000)
  if (s < 60) return `${s}s ago`
  if (s < 3600) return `${Math.floor(s / 60)}m ago`
  if (s < 86_400) return `${Math.floor(s / 3600)}h ago`
  return `${Math.floor(s / 86_400)}d ago`
}

/**
 * @param {{view?: string, position?: number, filter?: string, key?: string}} [t]
 */
export function returnTarget({ view = 'detail', position = 0, filter = '', key = '' } = {}) {
  return Object.freeze({ view: String(view), position: Math.max(0, Math.trunc(Number(position)) || 0), filter: String(filter), key: String(key) })
}

/**
 * @param {string} repo
 * @param {number} number
 */
function validate(repo, number) {
  const [owner, name] = String(repo || '').split('/')
  const n = Number(number)
  if (!owner || !name || !isOwnerName(repo)) throw new Error(`invalid repo "${repo}", expected owner/name`)
  if (!Number.isInteger(n) || n < 1) throw new Error(`invalid pull request number "${number}"`)
  return { owner, name, n }
}

/**
 * File-level diff facts, read by cursor up to FILE_CEILING. Paths only (no patch text).
 * @param {string} repo
 * @param {number} number
 * @param {{now?: () => number}} [opts]
 */
export async function fetchFileEvidence(repo, number, { now = Date.now } = {}) {
  const { owner, name, n } = validate(repo, number)
  /** @type {any[]} */
  const items = []
  let after = null
  let total = 0
  let head = null
  let hasMore = false
  while (items.length < FILE_CEILING) {
    const args = ['api', 'graphql', '-f', `query=${FILES_QUERY}`, '-f', `owner=${owner}`, '-f', `name=${name}`, '-F', `number=${n}`, '-F', `limit=${FILES_PAGE}`]
    if (after) args.push('-f', `after=${after}`)
    const result = await runGh(args)
    const pr = result?.data?.repository?.pullRequest
    if (!pr) throw new Error(`could not read files for ${repo}#${n}: ${result?.errors?.[0]?.message || 'not found or not readable'}`)
    const conn = pr.files || {}
    if (head && pr.headRefOid && head !== pr.headRefOid) throw new Error('head moved while reading files; refresh to read a consistent set')
    head = pr.headRefOid || head
    total = Number(conn.totalCount ?? 0)
    for (const f of conn.nodes || []) {
      if (!f || typeof f.path !== 'string' || !f.path) continue
      items.push({ path: f.path, additions: Number(f.additions) || 0, deletions: Number(f.deletions) || 0, change_type: String(f.changeType || 'MODIFIED'), kind: classifyPath(f.path) })
    }
    hasMore = Boolean(conn.pageInfo?.hasNextPage && conn.pageInfo.endCursor)
    after = hasMore ? conn.pageInfo.endCursor : null
    if (!hasMore) break
  }
  const kept = items.slice(0, FILE_CEILING)
  const value = { items: kept, total: Math.max(total, kept.length), returned: kept.length, truncated: hasMore || total > kept.length, head: head || UNKNOWN }
  return fact(value, 'github.graphql.pullRequest.files', new Date(now()).toISOString())
}

/**
 * Required-check state from GitHub's own per-PR `isRequired`. A required check that never
 * reported cannot be seen from here; the value says so instead of counting it as passing.
 * @param {string} repo
 * @param {number} number
 * @param {{now?: () => number}} [opts]
 */
export async function fetchRequiredChecks(repo, number, { now = Date.now } = {}) {
  const { owner, name, n } = validate(repo, number)
  // Capability `isRequired`: a host whose schema lacks it has no variant that can answer, so the
  // read becomes an explicit "unavailable" (shown as unknown with the reason), never "none required".
  const result = await withSchemaFallback({ isRequired: /isRequired|pullRequestNumber/ }, degraded => {
    if (degraded.has('isRequired')) throw new Error(`required-check status is unavailable on ${compatHost()}: its GraphQL schema has no isRequired on check runs`)
    return runGh(['api', 'graphql', '-f', `query=${REQUIRED_QUERY}`, '-f', `owner=${owner}`, '-f', `name=${name}`, '-F', `number=${n}`, '-F', `limit=${CHECKS_PAGE}`])
  })
  const pr = result?.data?.repository?.pullRequest
  if (!pr) throw new Error(`could not read required checks for ${repo}#${n}: ${result?.errors?.[0]?.message || 'not found or not readable'}`)
  const rollup = pr.commits?.nodes?.[0]?.commit?.statusCheckRollup
  const fetchedAt = new Date(now()).toISOString()
  const source = 'github.graphql.pullRequest.commits.last.statusCheckRollup.contexts.isRequired'
  if (!rollup) return fact({ required: 0, passing: 0, failing: 0, pending: 0, total: 0, truncated: false, head: pr.headRefOid || UNKNOWN, names: [] }, source, fetchedAt)
  const nodes = rollup.contexts?.nodes || []
  let passing = 0
  let failing = 0
  let pending = 0
  /** @type {string[]} */
  const names = []
  for (const c of nodes) {
    if (!c || c.isRequired !== true) continue
    const outcome = c.__typename === 'StatusContext' ? c.state : (c.status === 'COMPLETED' ? c.conclusion : 'PENDING')
    names.push(String(c.name || c.context || ''))
    if (['SUCCESS', 'NEUTRAL', 'SKIPPED'].includes(outcome)) passing += 1
    else if (['FAILURE', 'ERROR', 'TIMED_OUT', 'CANCELLED', 'STARTUP_FAILURE', 'ACTION_REQUIRED'].includes(outcome)) failing += 1
    else pending += 1
  }
  const total = Number(rollup.contexts?.totalCount ?? nodes.length)
  return fact({ required: passing + failing + pending, passing, failing, pending, total, truncated: total > nodes.length || Boolean(rollup.contexts?.pageInfo?.hasNextPage), head: pr.headRefOid || UNKNOWN, names }, source, fetchedAt)
}

/** @param {unknown} err */
const messageOf = err => sanitizeRaw(err instanceof Error ? err.message : String(err)).slice(0, 300)

/**
 * The full read-only detail: record + files + required checks, three independent reads.
 *
 * @param {string} repo
 * @param {number} number
 * @param {object} [opts]
 * @param {any} [opts.cache]            createEvidenceCache() instance
 * @param {boolean} [opts.force]
 * @param {string|null} [opts.inspectedHead] head the user first inspected; defaults to the head read now
 * @param {string|null} [opts.inspectedBase] base branch the user first inspected; defaults to the base read now
 * @param {boolean} [opts.reviewRequestedOfMe] the review queue placed this PR via the review-requested search; a single-PR read
 *   cannot know that for a team request, so the attention reasons are derived again with it (same function as the queue)
 * @param {() => number} [opts.now]
 */
export async function loadEvidenceDetail(repo, number, { cache, force = false, inspectedHead = null, inspectedBase = null, reviewRequestedOfMe = false, now = Date.now } = {}) {
  validate(repo, number)
  const [recordR, filesR, requiredR] = await Promise.allSettled([
    fetchPRReviewEvidence(repo, number, { cache, force, now }),
    fetchFileEvidence(repo, number, { now }),
    fetchRequiredChecks(repo, number, { now }),
  ])
  if (recordR.status === 'rejected') throw recordR.reason
  const fetchedAt = new Date(now()).toISOString()
  /** @type {{part: string, message: string}[]} */
  const errors = []
  const settle = (/** @type {PromiseSettledResult<any>} */ r, /** @type {string} */ part) => {
    if (r.status === 'fulfilled') return r.value
    errors.push({ part, message: messageOf(r.reason) })
    return fact(UNKNOWN, `unavailable:${part}`, fetchedAt)
  }
  const files = settle(filesR, 'files')
  const required = settle(requiredR, 'required_checks')
  const base = /** @type {any} */ (recordR.value)
  const currentHead = base.context.head.value
  const currentBase = base.context.base.value
  const facts = { ...base.facts, required_checks: required }
  const asked = reviewRequestedOfMe || base.attention.some((/** @type {any} */ r) => r.code === 'review_requested')
  const attention = asked ? attentionReasons(facts, true) : base.attention
  const record = { ...base, facts, attention, group: asked ? queueGroup(attention, facts) : base.group }
  return {
    schema_version: EVIDENCE_DETAIL_VERSION,
    record,
    files,
    required_checks: required,
    head: compareHead(inspectedHead || currentHead, currentHead),
    base: compareBase(inspectedBase || currentBase, currentBase),
    errors,
    fetched_at: fetchedAt,
  }
}

// Row builders. Pure: `detail` in, rows out. All GitHub text is cleaned here (prose with
// sanitize(), paths with sanitizePath()); the view draws row.value as-is.

/** @typedef {{section: string, label: string, value: string, tone: 'ok'|'bad'|'warn'|'muted'|'plain', source?: string, fetched_at?: string, untrusted?: boolean, file?: boolean, explain?: string}} Row */

/**
 * The fact sections, named and ordered like GitHub's PR tabs (#127 amendment 2026-10-22): the
 * evidence view jumps to them with 1-4. Attention comes first, the author's own words last.
 */
export const EVIDENCE_SECTIONS = Object.freeze(['Conversation', 'Commits', 'Checks', 'Files changed'])

const isUnknown = (/** @type {any} */ f) => f?.value === UNKNOWN
const plural = (/** @type {number} */ n, /** @type {string} */ one, /** @type {string} */ many) => `${n} ${n === 1 ? one : many}`
const short = (/** @type {any} */ sha) => (sha && sha !== UNKNOWN ? sanitize(String(sha)).slice(0, 7) : UNKNOWN)
// Enum-like values come from GitHub too; they are cleaned before they reach a row.
const word = (/** @type {any} */ v) => sanitize(String(v))
const errorFor = (/** @type {any} */ detail, /** @type {string} */ part) => detail.errors.find((/** @type {any} */ e) => e.part === part)?.message || 'not read'

/** Collects rows; `unknown()` writes the explicit unknown row. */
function rowBuilder() {
  /** @type {Row[]} */
  const rows = []
  const row = (/** @type {string} */ section, /** @type {string} */ label, /** @type {string} */ value, /** @type {Row['tone']} */ tone = 'plain', /** @type {any} */ f = null, /** @type {boolean} */ untrusted = false, /** @type {boolean} */ file = false) =>
    rows.push({ section, label, value, tone, ...(f ? { source: f.source, fetched_at: f.fetched_at } : {}), ...(untrusted ? { untrusted: true } : {}), ...(file ? { file: true } : {}) })
  const unknown = (/** @type {string} */ section, /** @type {string} */ label, /** @type {any} */ f, /** @type {string} */ why = '') =>
    row(section, label, `unknown${why ? ` (${sanitizeRaw(why)})` : ''}`, 'warn', f)
  return { rows, row, unknown }
}

/** @typedef {ReturnType<typeof rowBuilder>} Builder */

// The inspected revision and freshness (GitHub's Commits tab): the view's header and banners carry
// the inspected head and any move, so the facts never read as being about a commit you did not see.
function commitRows(/** @type {Builder} */ b, /** @type {any} */ detail, /** @type {number} */ now) {
  const rec = detail.record
  const head = detail.head
  const fr = freshness(rec.fetched_at, now)
  b.row('Commits', 'head', head.current ? `${short(head.current)} on ${word(rec.context.base.value)}` : 'unknown', head.current ? 'plain' : 'warn', rec.context.head)
  if (head.state === 'stale') b.row('Commits', 'changed', `head moved since you opened this: ${short(head.inspected)} -> ${short(head.current)}. Read the evidence again; earlier reading no longer applies`, 'bad')
  else if (head.state === 'unknown') b.row('Commits', 'inspected', 'cannot compare: a head is unknown', 'warn')
  else b.row('Commits', 'inspected', 'same head as when you opened this', 'ok')
  const base = detail.base
  if (base?.state === 'stale') b.row('Commits', 'base changed', `retargeted since you opened this: ${word(base.inspected)} -> ${word(base.current)}. The diff and checks are now against the new base`, 'bad', rec.context.base)
  b.row('Commits', 'read', `${ageText(fr.age_ms)}${fr.stale ? ', STALE: refresh before relying on it' : ''}`, fr.stale ? 'warn' : 'plain', { source: rec.identity.account === UNKNOWN ? 'github.graphql' : `github.graphql as ${sanitize(rec.identity.account)}`, fetched_at: rec.fetched_at })
}

const BAD_REASONS = new Set(['ci_failing', 'merge_conflict', 'changes_requested', 'stale_approval'])

/**
 * The review-request reason names how it was found; a team request says so (same words as the queue row).
 * @param {any} a an entry of `record.attention`
 * @returns {string}
 */
function attentionNote(a) {
  if (a.code === 'review_requested' && a.value?.via === 'team_unverified') {
    const teams = (a.value.teams || []).map((/** @type {string} */ s) => `@${sanitizePath(String(s))}`).join(', ')
    return `: via team ${teams || 'a team'}`
  }
  return a.detail ? `: ${sanitize(a.detail)}` : ''
}

function attentionRows(/** @type {Builder} */ b, /** @type {any} */ rec) {
  for (const a of rec.attention) b.row('Attention', word(a.code), `from ${word(a.fact)}${attentionNote(a)}`, BAD_REASONS.has(a.code) ? 'bad' : 'warn', { source: a.source, fetched_at: rec.fetched_at })
  if (rec.attention.length === 0) b.row('Attention', 'none', 'no attention reason from the facts below', 'muted')
}

function checkRows(/** @type {Builder} */ b, /** @type {any} */ detail) {
  const facts = detail.record.facts
  const checks = facts.checks.value
  if (isUnknown(facts.checks) || checks.state === UNKNOWN) b.unknown('Checks', 'checks', facts.checks)
  else {
    const lower = checks.truncated ? ' (lower bound: more checks exist than were read)' : ''
    b.row('Checks', 'rollup', `${word(checks.state)}: ${checks.passed} passed, ${checks.failed} failed, ${checks.pending} pending of ${checks.total}${lower}`, checks.failed > 0 ? 'bad' : checks.pending > 0 ? 'warn' : 'ok', facts.checks)
  }
  const req = detail.required_checks
  if (isUnknown(req)) { b.unknown('Checks', 'required', req, errorFor(detail, 'required_checks')); return }
  const v = req.value
  const earlier = v.head !== UNKNOWN && detail.head.current && v.head !== detail.head.current
  const note = `${v.truncated ? '; only the first checks were read' : ''}${earlier ? '; read at an earlier head' : ''}`
  b.row('Checks', 'required', `${v.required} required: ${v.passing} passing, ${v.failing} failing, ${v.pending} pending. A required check that has not reported is not visible here${note}`, v.failing > 0 ? 'bad' : v.pending > 0 || earlier ? 'warn' : 'ok', req)
}

function reviewRows(/** @type {Builder} */ b, /** @type {any} */ facts) {
  const reviews = facts.reviews.value
  const decision = facts.review_decision.value
  b.row('Conversation', 'decision', word(decision), decision === 'APPROVED' ? 'ok' : decision === UNKNOWN ? 'warn' : 'plain', facts.review_decision)
  if (isUnknown(facts.reviews) || reviews.approvals === UNKNOWN) b.unknown('Conversation', 'reviews', facts.reviews)
  else {
    const stale = reviews.staleApprovals > 0 ? `, ${reviews.staleApprovals} given on an earlier head (stale)` : ''
    b.row('Conversation', 'approvals', `${plural(reviews.approvals, 'approval', 'approvals')}${stale}, ${reviews.changesRequested} requesting changes${reviews.truncated ? ' (lower bound: more reviews exist)' : ''}`, reviews.staleApprovals > 0 || reviews.changesRequested > 0 ? 'warn' : 'ok', facts.reviews)
    if (reviews.mine !== undefined) b.row('Conversation', 'you', reviews.mine === UNKNOWN ? 'unknown' : word(reviews.mine).toLowerCase().replace('_', ' '), 'plain', facts.reviews)
  }
  const requests = facts.review_requests.value
  if (isUnknown(facts.review_requests) || requests.via === UNKNOWN) b.unknown('Conversation', 'requested of you', facts.review_requests)
  else b.row('Conversation', 'requested of you', requests.via === 'team_unverified' ? `via a team (${requests.teams.map((/** @type {string} */ s) => sanitize(s)).join(', ')}); GitHub does not say which of your teams matched` : word(requests.via), 'plain', facts.review_requests)
  const threads = facts.unresolved_threads.value
  if (isUnknown(facts.unresolved_threads) || threads.unresolved === UNKNOWN) b.unknown('Conversation', 'threads', facts.unresolved_threads)
  else b.row('Conversation', 'threads', `${threads.unresolved} unresolved${threads.truncated ? ' (lower bound)' : ''} of ${threads.total}`, threads.unresolved > 0 ? 'warn' : 'ok', facts.unresolved_threads)
}

function mergeRows(/** @type {Builder} */ b, /** @type {any} */ facts) {
  const m = facts.mergeable.value
  b.row('Conversation', 'mergeable', word(m), m === 'MERGEABLE' ? 'ok' : m === 'CONFLICTING' ? 'bad' : 'warn', facts.mergeable)
  b.row('Conversation', 'draft', facts.is_draft.value === UNKNOWN ? 'unknown' : word(facts.is_draft.value), facts.is_draft.value === true ? 'warn' : 'plain', facts.is_draft)
}

function observationValue(/** @type {{code: string, paths: string[]}} */ o, /** @type {any} */ v) {
  if (o.paths.length === 0) return `none of the ${v.returned} files read${v.truncated ? ' (more files exist)' : ''}`
  const shown = o.paths.slice(0, 3).map(sanitizePath).join(', ')
  return `${shown}${o.paths.length > 3 ? ` and ${o.paths.length - 3} more` : ''}${v.truncated ? ' (among the files read)' : ''}`
}

function fileRows(/** @type {Builder} */ b, /** @type {any} */ detail) {
  const files = detail.files
  if (isUnknown(files)) { b.unknown('Files changed', 'files', files, errorFor(detail, 'files')); return }
  const v = files.value
  const byKind = /** @type {Record<string, number>} */ ({})
  for (const f of v.items) byKind[f.kind] = (byKind[f.kind] || 0) + 1
  const adds = v.items.reduce((/** @type {number} */ s, /** @type {any} */ f) => s + f.additions, 0)
  const dels = v.items.reduce((/** @type {number} */ s, /** @type {any} */ f) => s + f.deletions, 0)
  b.row('Files changed', 'changed', `${plural(v.total, 'file', 'files')}${v.truncated ? `; the first ${v.returned} are listed, the rest are in the diff (d)` : ''}  +${adds} -${dels}`, v.truncated ? 'warn' : 'plain', files)
  b.row('Files changed', 'by path', Object.entries(byKind).map(([k, c]) => `${word(k)} ${c}`).join(', ') || 'none', 'plain', files)
  if (v.head !== UNKNOWN && detail.head.current && v.head !== detail.head.current) b.row('Files changed', 'note', 'files were read at an earlier head than the record above; refresh', 'warn', files)
  for (const o of fileObservations(v.items)) b.row('Files changed', word(o.code), observationValue(o, v), o.code === 'no_test_files_changed' ? 'muted' : 'warn', files)
  for (const f of v.items) b.row('Files changed', word(f.change_type).toLowerCase(), `+${f.additions} -${f.deletions}  ${sanitizePath(f.path)}`, 'plain', null, false, true)
}

// Author-written prose last and labelled: never an input to anything above.
function untrustedRows(/** @type {Builder} */ b, /** @type {any} */ rec) {
  const section = 'Written by the author (unverified)'
  const u = rec.untrusted
  b.row(section, 'actor', `${sanitize(rec.actor.login)} (${sanitize(rec.actor.github_type)}); attribution unverified`, 'muted', null, true)
  b.row(section, 'title', `${sanitize(u.title)}${u.title_truncated ? ' ...(cut)' : ''}`, 'plain', null, true)
  b.row(section, 'description', u.body === UNKNOWN ? 'unknown' : `${sanitize(String(u.body).split('\n')[0] || '(empty)')}${u.body_truncated ? ' ...(cut)' : ''}`, 'plain', null, true)
  for (const t of u.threads) b.row(section, `${sanitizePath(t.path)} ${sanitize(t.author)}`, `${sanitize(t.excerpt)}${t.truncated ? ' ...(cut)' : ''}`, 'plain', null, true)
}

/**
 * Flat, ordered, display-ready rows (see the header for the Row shape).
 *
 * @param {any} detail from loadEvidenceDetail()
 * @param {{now?: number}} [opts]
 * @returns {Row[]}
 */
export function evidenceRows(detail, { now = Date.now() } = {}) {
  const rec = detail.record
  const b = rowBuilder()
  attentionRows(b, rec)
  reviewRows(b, rec.facts)
  mergeRows(b, rec.facts)
  commitRows(b, detail, now)
  checkRows(b, detail)
  fileRows(b, detail)
  untrustedRows(b, rec)
  for (const e of detail.errors) b.row('Not read', word(e.part), sanitizeRaw(e.message), 'warn')
  return b.rows.map(r => ({ ...r, explain: explainRow(r) }))
}

/** @typedef {{tone: 'ok'|'bad'|'warn'|'muted'|'plain', text: string}} StripPart */

/** Facts the strip names when they could not be read: an unknown is said, never left out. */
const STRIP_UNKNOWN = /** @type {const} */ ([
  ['checks', 'checks'], ['required_checks', 'required checks'], ['review_decision', 'review'],
  ['reviews', 'approvals'], ['unresolved_threads', 'threads'], ['mergeable', 'mergeability'],
])

/**
 * A fact that could not be read, as a whole or in the part the strip reports (GitHub's own
 * `UNKNOWN` mergeability counts: it has not been computed).
 * @param {any} f
 */
const factUnknown = f => isUnknown(f) || f?.value === 'UNKNOWN' || ['state', 'approvals', 'unresolved'].some(k => f?.value?.[k] === UNKNOWN)

/**
 * The warnings of a snapshot, most serious first: a diff of another head than the one inspected,
 * a retargeted base, facts that could not be read, a stale reading.
 * @param {any} snapshot
 * @param {{now: number, diffHead: string|null}} opts
 * @returns {StripPart[]}
 */
function stripWarnings(snapshot, { now, diffHead }) {
  const { detail } = snapshot
  const inspected = snapshot.inspectedHead || detail.head?.inspected || null
  /** @type {StripPart[]} */
  const parts = []
  const diff = diffHead && /^[0-9a-f]{7,64}$/i.test(diffHead) ? diffHead : null
  if (diff && inspected && diff !== inspected) parts.push({ tone: 'bad', text: `✗ this diff is ${short(diff)}, you inspected ${short(inspected)}` })
  else if (!diff && detail.head?.state === 'stale') parts.push({ tone: 'bad', text: `✗ head moved: ${short(detail.head.inspected)} -> ${short(detail.head.current)}` })
  if (detail.base?.state === 'stale') parts.push({ tone: 'bad', text: `✗ base changed: ${word(detail.base.inspected)} -> ${word(detail.base.current)}` })
  const facts = detail.record.facts
  /** @type {string[]} */
  const unknown = STRIP_UNKNOWN.filter(([k]) => factUnknown(facts[k])).map(([, name]) => name)
  for (const e of detail.errors || []) {
    const name = word(e.part).replace(/_/g, ' ')
    if (!unknown.includes(name)) unknown.push(name)
  }
  if (unknown.length) parts.push({ tone: 'warn', text: `◐ unknown: ${unknown.join(', ')}` })
  const fr = freshness(detail.record.fetched_at, now)
  if (fr.stale) parts.push({ tone: 'warn', text: `◐ read ${ageText(fr.age_ms)}, stale` })
  return parts
}

/**
 * One line of evidence for the read-only diff (#127): what was inspected, how fresh, and what
 * could not be read, beside the patch it describes. Warnings come first so a narrow terminal cuts
 * facts, never a warning. Every GitHub value is cleaned here.
 *
 * @param {{detail: any, inspectedHead?: string|null}} snapshot what the evidence view had when it opened the diff
 * @param {{now?: number, diffHead?: string|null}} [opts] diffHead: the head the diff was read at
 * @returns {StripPart[]}
 */
export function evidenceStrip(snapshot, { now = Date.now(), diffHead = null } = {}) {
  if (!snapshot?.detail?.record) return []
  const facts = snapshot.detail.record.facts
  const parts = stripWarnings(snapshot, { now, diffHead })
  const checks = facts.checks?.value
  if (!isUnknown(facts.checks) && checks?.state !== UNKNOWN) {
    if (checks.failed > 0) parts.push({ tone: 'bad', text: `✗ checks ${checks.failed} failed of ${checks.total}` })
    else if (checks.pending > 0) parts.push({ tone: 'warn', text: `◐ checks ${checks.pending} pending of ${checks.total}` })
    else parts.push({ tone: checks.total > 0 ? 'ok' : 'plain', text: checks.total > 0 ? `✓ checks ${checks.passed} passed` : 'no checks reported' })
  }
  const required = snapshot.detail.required_checks
  if (required && !isUnknown(required) && required.value.failing > 0) parts.push({ tone: 'bad', text: `✗ required ${required.value.failing} failing` })
  const decision = facts.review_decision?.value
  if (decision && decision !== UNKNOWN) parts.push({ tone: decision === 'APPROVED' ? 'ok' : 'plain', text: `review ${word(decision)}` })
  const reviews = facts.reviews?.value
  if (!isUnknown(facts.reviews) && reviews?.staleApprovals > 0) parts.push({ tone: 'warn', text: `◐ ${plural(reviews.staleApprovals, 'stale approval', 'stale approvals')}` })
  const threads = facts.unresolved_threads?.value
  if (!isUnknown(facts.unresolved_threads) && threads?.unresolved > 0) parts.push({ tone: 'warn', text: `◐ ${threads.unresolved} unresolved` })
  const fr = freshness(snapshot.detail.record.fetched_at, now)
  if (!fr.stale) parts.push({ tone: 'muted', text: `read ${ageText(fr.age_ms)}` })
  return parts
}
