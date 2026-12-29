/**
 * executor/activity.js — typed READ-ONLY GitHub activity methods for watch-only mode.
 *
 * Every call goes through runGh() (the single gh chokepoint) and is a GraphQL
 * `query` or a `gh repo view`; nothing here mutates. One GraphQL round-trip
 * returns, per pull request, the force-push timeline, reviews, commits and the
 * head commit's check suites/runs, plus `rateLimit`, so observing N PRs does not
 * cost N*4 REST calls. Integers go via -F, strings via -f; pagination is
 * explicit (`first`/`last` on every connection, PR pages via cursor).
 */

import { runGh } from './core.js'
import { isOwnerName } from '../config/schema.js'
import { EVIDENCE_FIELD_EFFECTS, EVIDENCE_SCHEMA_VERSION, QUEUE_GROUPS, UNKNOWN, graphqlErrorReason, normalizePullRequestEvidence } from './evidence.js'

const PR_ACTIVITY_QUERY = `
query($owner: String!, $name: String!, $limit: Int!, $after: String) {
  rateLimit { cost remaining resetAt }
  repository(owner: $owner, name: $name) {
    nameWithOwner
    pullRequests(first: $limit, after: $after, orderBy: {field: UPDATED_AT, direction: DESC}) {
      pageInfo { hasNextPage endCursor }
      nodes {
        number updatedAt headRefOid baseRefName merged mergedAt
        author { login __typename }
        mergedBy { login __typename }
        timelineItems(first: 50, itemTypes: [HEAD_REF_FORCE_PUSHED_EVENT]) {
          pageInfo { hasNextPage }
          nodes {
            __typename
            ... on HeadRefForcePushedEvent {
              createdAt
              actor { login __typename }
              beforeCommit { oid }
              afterCommit { oid }
            }
          }
        }
        reviews(first: 50) {
          pageInfo { hasNextPage }
          nodes { id state submittedAt author { login __typename } commit { oid } }
        }
        commits(last: 30) {
          pageInfo { hasPreviousPage }
          nodes { commit {
            oid committedDate
            author { name email user { login } }
            authors(first: 5) { pageInfo { hasNextPage } nodes { name email user { login } } }
          } }
        }
        headCommit: commits(last: 1) {
          nodes { commit {
            oid
            checkSuites(first: 10) {
              pageInfo { hasNextPage }
              nodes {
                app { slug name }
                checkRuns(first: 20) {
                  pageInfo { hasNextPage }
                  nodes { name conclusion completedAt }
                }
              }
            }
          } }
        }
      }
    }
  }
}`

/**
 * Place the errors of a partial activity page (#175). Each becomes `{index, field, reason}`:
 * `index` is the PR's position in `pullRequests.nodes`, `field` the top-level PullRequest field
 * (response key, so `headCommit` for the aliased head commit) the error sits under, or null when
 * GitHub withheld the PR node itself. A `rateLimit` error only loses the budget numbers. Returns
 * null when any error cannot be placed (no path, a rate limit, the repository or the PR
 * connection itself), so the whole read fails as before.
 *
 * The executor only says WHERE data is missing; watch-only/observe.js decides which operations
 * that leaves unobserved. Missing data is never handed on as an empty connection.
 *
 * @param {any[]} errors
 * @returns {{index: number, field: string|null, reason: string}[]|null}
 */
function placeActivityErrors(errors) {
  const placed = []
  for (const err of errors) {
    const path = errorPath(err)
    if (!path || isRateLimit(err)) return null
    if (path[0] === 'rateLimit' && path.length === 1) continue
    const [root, conn, nodes, index, field] = path
    if (root !== 'repository' || conn !== 'pullRequests' || nodes !== 'nodes' || typeof index !== 'number' || !Number.isInteger(index)) return null
    placed.push({ index, field: typeof field === 'string' ? field : null, reason: graphqlErrorReason(err) })
  }
  return placed
}

/**
 * Fetch one page of recent pull requests with their activity.
 *
 * A partial answer (GitHub returned `data` plus errors under some PRs, e.g. SAML enforcement or a
 * fine-grained token missing a permission) is returned with `unreadable` naming each PR and field
 * that errored; a PR node GitHub withheld stays in `nodes` as null. Every other failure throws.
 *
 * @param {string} repo      "owner/name"
 * @param {object} [opts]
 * @param {number} [opts.limit=20]   PRs per page (GraphQL `first`)
 * @param {string|null} [opts.after] cursor from the previous page
 * @returns {Promise<{rateLimit: object|null, pullRequests: {nodes: (object|null)[], pageInfo: {hasNextPage: boolean, endCursor: string|null}}, unreadable: {index: number, field: string|null, reason: string}[]}>}
 */
export async function fetchPullRequestActivityPage(repo, { limit = 20, after = null } = {}) {
  const [owner, name] = String(repo || '').split('/')
  if (!owner || !name) throw new Error(`invalid repo "${repo}", expected owner/name`)
  const args = [
    'api', 'graphql',
    '-f', `query=${PR_ACTIVITY_QUERY}`,
    '-f', `owner=${owner}`,
    '-f', `name=${name}`,
    '-F', `limit=${limit}`,
  ]
  if (after) args.push('-f', `after=${after}`)
  const result = await runGh(args, { partialGraphql: true })
  const data = result?.data
  const errors = graphqlErrors(result)
  const unreadable = errors.length > 0 ? placeActivityErrors(errors) : []
  if (!data?.repository?.pullRequests || !unreadable) {
    const reason = errors[0]?.message || 'repository not found or not readable'
    throw new Error(`could not read pull request activity for ${repo}: ${reason}`)
  }
  return { rateLimit: data.rateLimit || null, pullRequests: data.repository.pullRequests, unreadable }
}

/**
 * Resolve the repository of the current directory via the user's gh session.
 * @returns {Promise<string>} "owner/name"
 */
export async function resolveCurrentRepo() {
  const result = await runGh(['repo', 'view', '--json', 'nameWithOwner'])
  const name = result?.nameWithOwner
  if (!name) throw new Error('could not determine repository; pass --repo owner/name')
  return name
}

// ─── Review evidence reads (#175) ─────────────────────────────────────────────
// Account-wide queue and per-PR detail for human inspection. Read-only; the
// pure model (facts, attention reasons, partitioning) lives in evidence.js.

const QUEUE_DEFAULT_LIMIT = 30
const QUEUE_MAX_LIMIT = 50

// Shared node selection. Every connection is explicitly bounded; truncation is
// read back from pageInfo/totalCount rather than assumed absent.
const EVIDENCE_FIELDS = `
fragment EvidenceFields on PullRequest {
  number title url state isDraft updatedAt headRefOid baseRefName mergeable reviewDecision
  additions deletions changedFiles
  repository { nameWithOwner }
  author { login __typename }
  reviewRequests(first: 10) {
    pageInfo { hasNextPage }
    nodes { requestedReviewer { __typename ... on User { login } ... on Team { slug } } }
  }
  latestOpinionatedReviews(first: 30) {
    pageInfo { hasNextPage }
    nodes { state author { login } commit { oid } }
  }
  reviewThreads(first: 50) {
    totalCount
    pageInfo { hasNextPage }
    nodes { isResolved path comments(first: 1) { nodes { bodyText author { login } } } }
  }
  commits(last: 1) {
    nodes { commit {
      oid
      statusCheckRollup {
        state
        contexts(first: 50) {
          totalCount
          nodes {
            __typename
            ... on CheckRun { status conclusion }
            ... on StatusContext { state }
          }
        }
      }
    } }
  }
}`

// Only the interactive queue needs paths to distinguish generated output from review work.
const QUEUE_FILES = `files(first: 100) {
  pageInfo { hasNextPage endCursor }
  nodes { path additions deletions }
}`
const evidenceQueueQuery = (includeFiles = false) => `
query($reviewQuery: String!, $authoredQuery: String!, $limit: Int!, $reviewAfter: String, $authoredAfter: String) {
  viewer { login }
  rateLimit { cost remaining resetAt }
  reviewRequested: search(type: ISSUE, query: $reviewQuery, first: $limit, after: $reviewAfter) {
    issueCount
    pageInfo { hasNextPage endCursor }
    nodes { __typename ... on PullRequest { ...EvidenceFields ${includeFiles ? QUEUE_FILES : ''} } }
  }
  authored: search(type: ISSUE, query: $authoredQuery, first: $limit, after: $authoredAfter) {
    issueCount
    pageInfo { hasNextPage endCursor }
    nodes { __typename ... on PullRequest { ...EvidenceFields ${includeFiles ? QUEUE_FILES : ''} } }
  }
}
${EVIDENCE_FIELDS}`

// The detail read adds the PR body (untrusted prose) to the shared selection.
const EVIDENCE_DETAIL_QUERY = `
query($owner: String!, $name: String!, $number: Int!) {
  viewer { login }
  rateLimit { cost remaining resetAt }
  repository(owner: $owner, name: $name) {
    pullRequest(number: $number) { ...EvidenceFields body }
  }
}
${EVIDENCE_FIELDS}`

function evidenceHost() {
  return process.env.GH_HOST || 'github.com'
}

// ─── Partial GraphQL responses (#175) ─────────────────────────────────────────
// `gh api graphql` fails when GitHub answers part of a query with an error (SAML enforcement,
// a repository the token cannot read, a fine-grained token without a permission) even though
// the rest of `data` came back. The evidence reads ask runGh for that partial response and
// place every error by its `path`: the fields under it become `unknown` with the reason, the
// rest of the read stands. An error that cannot be placed (no path, a path outside the PR
// fields, a rate limit) fails the whole read as before.

/** @param {any} result runGh result */
const graphqlErrors = (result) => (Array.isArray(result?.errors) ? result.errors : [])

/** @param {any} err */
const isRateLimit = (err) => err?.type === 'RATE_LIMITED' || /rate limit/i.test(String(err?.message || ''))

/** @param {any} err @returns {unknown[]|null} */
const errorPath = (err) => (Array.isArray(err?.path) && err.path.length > 0 ? err.path : null)

/**
 * The top-level PullRequest field a path below a PR node is under: `''` for the node itself,
 * null when the field is not one the evidence selection reads (so it cannot be placed).
 * @param {unknown[]} rest
 * @returns {string|null}
 */
function prField(rest) {
  if (rest.length === 0) return ''
  const field = rest[0]
  return typeof field === 'string' && Object.hasOwn(EVIDENCE_FIELD_EFFECTS, field) ? field : null
}

/** @type {readonly ['reviewRequested', 'authored']} */
const QUEUE_SEARCHES = ['reviewRequested', 'authored']
const MEMBERSHIP = Object.freeze({ reviewRequested: 'review_requested', authored: 'authored' })

/**
 * @typedef {{node: string|null, fields: Record<string, string>}} NodeErrors
 * @typedef {{search: Record<string, string|null>, nodes: Record<string, Map<number, NodeErrors>>, meta: {where: string, reason: string}[]}} QueueErrors
 */

/** @returns {QueueErrors} */
const noQueueErrors = () => ({ search: { reviewRequested: null, authored: null }, nodes: { reviewRequested: new Map(), authored: new Map() }, meta: [] })

/**
 * Place the errors of a partial queue response. Null when any error cannot be placed.
 * @param {any[]} errors
 * @returns {QueueErrors|null}
 */
function placeQueueErrors(errors) {
  const placed = noQueueErrors()
  for (const err of errors) {
    const path = errorPath(err)
    if (!path || isRateLimit(err)) return null
    const reason = graphqlErrorReason(err)
    const [root, conn, index] = path
    if (root === 'viewer' || root === 'rateLimit') { placed.meta.push({ where: root, reason }); continue }
    if (root !== 'reviewRequested' && root !== 'authored') return null
    if (conn !== 'nodes' || typeof index !== 'number' || !Number.isInteger(index)) { placed.search[root] ??= reason; continue }
    const field = prField(path.slice(3))
    if (field === null) return null
    const entry = placed.nodes[root].get(index) || { node: null, fields: {} }
    if (field === '') entry.node ??= reason
    else entry.fields[field] ??= reason
    placed.nodes[root].set(index, entry)
  }
  return placed
}

/**
 * Place the errors of a partial single-PR response: field -> reason. Null when any error cannot be placed.
 * @param {any[]} errors
 * @returns {Record<string, string>|null}
 */
function placeDetailErrors(errors) {
  /** @type {Record<string, string>} */
  const fields = {}
  for (const err of errors) {
    const path = errorPath(err)
    if (!path || isRateLimit(err)) return null
    if (path[0] === 'viewer' || path[0] === 'rateLimit') continue
    if (path[0] !== 'repository' || path[1] !== 'pullRequest') return null
    const field = prField(path.slice(2))
    if (!field) return null
    fields[field] ??= graphqlErrorReason(err)
  }
  return fields
}

function normalizeRateLimit(/** @type {any} */ rl) {
  if (!rl) return { remaining: UNKNOWN, cost: UNKNOWN, reset_at: UNKNOWN, low: UNKNOWN }
  return { remaining: rl.remaining, cost: rl.cost, reset_at: rl.resetAt, low: rl.remaining <= rl.cost * 5 }
}

// Scope values become search qualifiers, so each must be a well-formed owner or
// owner/name (config/schema.js isOwnerName): no spaces, no extra qualifiers.
function scopeQualifiers(/** @type {Record<string, any>} */ scope = {}) {
  const org = scope.org
  if (org && !isOwnerName(`${org}/x`)) throw new Error(`invalid scope org "${org}"`)
  const repos = scope.repos || []
  for (const r of repos) if (!isOwnerName(String(r))) throw new Error(`invalid scope repo "${r}", expected owner/name`)
  return [...(org ? [`org:${org}`] : []), ...repos.map((/** @type {any} */ r) => `repo:${r}`)].join(' ')
}

/**
 * Account-wide review queue evidence: PRs the signed-in account can see that
 * request its review or that it authored, in ONE GraphQL round trip (two
 * aliased searches, no per-PR calls). Bounded by `limit` per group; more
 * results are reported under `truncation`, with cursors to continue.
 *
 * @param {object} [opts]
 * @param {boolean} [opts.includeFiles] include the first file page for the TUI only
 * @param {number} [opts.limit=30]   PRs per group (max 50)
 * @param {{org?: string, repos?: string[]}} [opts.scope] narrow to an org or repositories
 * @param {{reviewRequested?: string, authored?: string}} [opts.after] cursors from a previous `truncation`
 * @param {{set: Function}} [opts.cache] createEvidenceCache() instance
 * @param {() => number} [opts.now]
 * @returns {Promise<object>} `{schema_version, kind, host, account, fetched_at, items, group_counts, truncation, rate_limit}`
 */
export async function fetchReviewQueueEvidence({ includeFiles = false, limit = QUEUE_DEFAULT_LIMIT, scope, after = {}, cache, now = Date.now } = {}) {
  const host = evidenceHost()
  const bound = Math.max(1, Math.min(Math.trunc(Number(limit)) || QUEUE_DEFAULT_LIMIT, QUEUE_MAX_LIMIT))
  const base = `is:pr is:open archived:false sort:updated-desc ${scopeQualifiers(scope)}`.trim()
  const args = [
    'api', 'graphql',
    '-f', `query=${evidenceQueueQuery(includeFiles)}`,
    '-f', `reviewQuery=${base} review-requested:@me`,
    '-f', `authoredQuery=${base} author:@me`,
    '-F', `limit=${bound}`,
  ]
  // Cursors travel as GraphQL variables (-f is a literal string), never inside the search text.
  if (typeof after.reviewRequested === 'string' && after.reviewRequested) args.push('-f', `reviewAfter=${after.reviewRequested}`)
  if (typeof after.authored === 'string' && after.authored) args.push('-f', `authoredAfter=${after.authored}`)
  const result = await runGh(args, { partialGraphql: true })
  const data = result?.data
  const errors = graphqlErrors(result)
  const fail = () => new Error(`could not read review queue: ${errors[0]?.message || 'no data returned'}`)
  const placed = errors.length > 0 ? placeQueueErrors(errors) : noQueueErrors()
  if (!data || !placed) throw fail()
  // A search that came back null is unavailable only when an error names it; both gone is a failed read.
  for (const k of QUEUE_SEARCHES) if (!data[k] && !placed.search[k]) throw fail()
  if (!data.reviewRequested && !data.authored) throw fail()
  const fetchedAt = new Date(now()).toISOString()
  const account = data.viewer?.login || null
  const byKey = new Map()
  const filePages = new Map()
  /** @type {{where: string, reason: string}[]} */
  const partial = [...placed.meta]
  /** @type {Record<string, number>} */
  const unreadableItems = { reviewRequested: 0, authored: 0 }
  const collect = (/** @type {'reviewRequested'|'authored'} */ searchKey, /** @type {string} */ source) => {
    const membership = MEMBERSHIP[searchKey]
    const nodes = data[searchKey]?.nodes || []
    for (let i = 0; i < nodes.length; i += 1) {
      const node = nodes[i]
      const hit = placed.nodes[searchKey].get(i)
      // A PR GitHub would not return at all (SAML, no access) is counted, never silently dropped.
      if (hit && (!node || hit.node)) {
        unreadableItems[searchKey] += 1
        partial.push({ where: `${membership}[${i}]`, reason: hit.node || Object.values(hit.fields)[0] })
        continue
      }
      if (node?.__typename !== 'PullRequest') continue
      const key = `${node.repository?.nameWithOwner}#${node.number}`
      const unreadable = hit?.fields || {}
      for (const [field, reason] of Object.entries(unreadable)) partial.push({ where: `${key}:${field}`, reason })
      const existing = byKey.get(key)
      // A clean copy from the other search replaces a degraded one; membership is kept.
      if (existing && !(existing.unreadable && !hit)) { existing.membership.push(membership); continue }
      const requested = membership === 'review_requested' || Boolean(existing?.membership.includes('review_requested'))
      const item = normalizePullRequestEvidence(node, { host, account, fetchedAt, reviewRequestedOfMe: requested, source, unreadable })
      if (includeFiles) filePages.set(key, unreadable.files ? null : node.files || null)
      byKey.set(key, { ...item, membership: existing ? [...existing.membership, membership] : [membership] })
    }
  }
  collect('reviewRequested', 'github.graphql.search(review-requested:@me)')
  collect('authored', 'github.graphql.search(author:@me)')
  for (const k of QUEUE_SEARCHES) {
    const why = placed.search[k]
    if (why) partial.push({ where: MEMBERSHIP[k], reason: why })
  }
  const items = [...byKey.values()]
  // A partly read record is never cached: the next read tries GitHub again.
  for (const item of items) if (!item.unreadable) cache?.set({ host, account: account || UNKNOWN, repo: item.identity.repo, number: item.identity.number }, item, now())
  const truncation = (/** @type {'reviewRequested'|'authored'} */ k) => {
    const group = data[k]
    // An unreadable search or PR means not everything was loaded: `has_more` says so (D16), with the reason.
    if (!group) return { total: UNKNOWN, returned: 0, has_more: true, next_cursor: /** @type {string|null} */ (null), unreadable: UNKNOWN, unavailable: placed.search[k] }
    const base = {
      total: group.issueCount ?? UNKNOWN,
      returned: (group.nodes || []).length - unreadableItems[k],
      has_more: Boolean(group.pageInfo?.hasNextPage),
      next_cursor: group.pageInfo?.hasNextPage ? group.pageInfo.endCursor : null,
    }
    if (unreadableItems[k] === 0 && !placed.search[k]) return base
    const why = placed.search[k] || [...placed.nodes[k].values()].find(h => h.node)?.node || null
    return { ...base, has_more: true, unreadable: unreadableItems[k], unavailable: why }
  }
  return {
    schema_version: EVIDENCE_SCHEMA_VERSION,
    kind: 'review_queue',
    host,
    account: account || UNKNOWN,
    fetched_at: fetchedAt,
    // Keep file paths out of the evidence cache and the CLI/MCP schema.
    items: includeFiles ? items.map(item => ({ ...item, filePage: filePages.get(`${item.identity.repo}#${item.identity.number}`) })) : items,
    group_counts: Object.fromEntries(QUEUE_GROUPS.map(g => [g, items.filter(i => i.group.group === g).length])),
    truncation: { review_requested: truncation('reviewRequested'), authored: truncation('authored') },
    rate_limit: normalizeRateLimit(data.rateLimit),
    // Present only when GitHub answered part of the read with errors: where, and why.
    ...(partial.length > 0 ? { partial } : {}),
  }
}

/**
 * Evidence for one PR (detail view), one GraphQL round trip. Serves a cached
 * record for the same host/account/repo when `cache` holds one younger than its
 * TTL; a stale hit is refetched, and `force` always refetches.
 *
 * @param {string} repo "owner/name"
 * @param {number} number
 * @param {object} [opts]
 * @param {{get: Function, set: Function, knownAccount: Function}} [opts.cache]
 * @param {boolean} [opts.force]
 * @param {() => number} [opts.now]
 * @returns {Promise<object>} evidence record (see normalizePullRequestEvidence) plus `rate_limit`
 */
export async function fetchPRReviewEvidence(repo, number, { cache, force = false, now = Date.now } = {}) {
  const [owner, name] = String(repo || '').split('/')
  if (!owner || !name || !isOwnerName(repo)) throw new Error(`invalid repo "${repo}", expected owner/name`)
  const n = Number(number)
  if (!Number.isInteger(n) || n < 1) throw new Error(`invalid pull request number "${number}"`)
  const host = evidenceHost()
  const known = cache?.knownAccount(host)
  if (cache && known && !force) {
    const hit = cache.get({ host, account: known, repo, number: n }, now())
    if (hit && !hit.stale) return { ...hit.value, cache: { hit: true, age_ms: hit.age_ms } }
  }
  const result = await runGh([
    'api', 'graphql',
    '-f', `query=${EVIDENCE_DETAIL_QUERY}`,
    '-f', `owner=${owner}`,
    '-f', `name=${name}`,
    '-F', `number=${n}`,
  ], { partialGraphql: true })
  const node = result?.data?.repository?.pullRequest
  const errors = graphqlErrors(result)
  const unreadable = node && errors.length > 0 ? placeDetailErrors(errors) : {}
  if (!node || !unreadable) throw new Error(`could not read review evidence for ${repo}#${n}: ${errors[0]?.message || 'not found or not readable'}`)
  const account = result.data.viewer?.login || null
  const fetchedAt = new Date(now()).toISOString()
  const evidence = {
    ...normalizePullRequestEvidence({ ...node, repository: { nameWithOwner: repo } }, { host, account, fetchedAt, source: 'github.graphql.pullRequest', unreadable }),
    rate_limit: normalizeRateLimit(result.data.rateLimit),
  }
  // A partly read record is never cached: the next read tries GitHub again.
  if (!evidence.unreadable) cache?.set({ host, account: account || UNKNOWN, repo, number: n }, evidence, now())
  return evidence
}
