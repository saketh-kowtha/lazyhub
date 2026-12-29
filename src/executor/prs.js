// @ts-nocheck
// TODO(#197): typed gh PR payload shapes should replace broad JS destructuring.
import { getRepo, runGh } from './core.js'
import { isSchemaError, withSchemaFallback } from './schema-compat.js'
import { createPageBatcher, prListBatchArgs } from './pr-list-batch.js'
import { isIsoDate } from '../config/tab-filter.js'

const PR_LIST_MAX_GRAPHQL_NODES = 100
// GitHub search never returns more than 1,000 results, so paging stops there.
const PR_LIST_MAX_RESULTS = 1000
// Context nodes read per PR by the degraded (no counts-by-state) row query.
const ROLLUP_NODE_PAGE = 100
const PR_SEARCH_STATES = new Set(['open', 'closed', 'merged', 'all'])

function compact(value) {
  return String(value || '').replace(/\\/g, '\\\\').replace(/"/g, '\\"').trim()
}

/**
 * A YYYY-MM-DD date for a merged: qualifier; anything else could add qualifiers to the query.
 * @param {unknown} value
 * @param {string} name the config key, for the error
 */
function searchDate(value, name) {
  const date = String(value).trim()
  if (!isIsoDate(date)) throw new Error(`${name} must be a date written YYYY-MM-DD`)
  return date
}

function prSearchQuery(repo, filter) {
  const state = PR_SEARCH_STATES.has(filter.state) ? filter.state : 'open'
  const search = validatePRSearch(filter.search)
  const parts = [`repo:${repo}`, 'is:pr']
  if (searchOwnsState(search)) {
    // The typed search names its own state, which replaces the pane's state filter.
  } else if (state === 'merged') {
    parts.push('is:merged')
  } else if (state === 'closed') {
    // GitHub search counts merged PRs as closed; `gh pr list --state closed` does not (#425).
    parts.push('is:closed', '-is:merged')
  } else if (state !== 'all') {
    parts.push(`state:${state}`)
  }
  if (filter.author) parts.push(`author:${compact(filter.author)}`)
  if (filter.reviewer) parts.push(`review-requested:${compact(filter.reviewer)}`)
  if (filter.assignee) parts.push(`assignee:${compact(filter.assignee)}`)
  if (filter.label) parts.push(`label:"${compact(filter.label)}"`)
  if (!filter.author) {
    if (filter.scope === 'own') parts.push('author:@me')
    if (filter.scope === 'reviewing') parts.push('review-requested:@me')
  }
  if (typeof filter.isDraft === 'boolean') parts.push(`draft:${filter.isDraft}`)
  if (typeof filter.hasChangesRequested === 'boolean') parts.push(`${filter.hasChangesRequested ? '' : '-'}review:changes_requested`)
  const after = filter.mergedAfter ? searchDate(filter.mergedAfter, 'merged_after') : null
  const before = filter.mergedBefore ? searchDate(filter.mergedBefore, 'merged_before') : null
  if (after && before) parts.push(`merged:${after}..${before}`)
  else if (after) parts.push(`merged:>=${after}`)
  else if (before) parts.push(`merged:<=${before}`)
  if (search) parts.push(search)
  return parts.join(' ')
}

function normalizeReviewRequests(reviewRequests) {
  return (reviewRequests?.nodes || [])
    .map(node => node?.requestedReviewer)
    .filter(Boolean)
    .map(reviewer => ({
      // A team's id is "org/slug" (what `gh pr edit --remove-reviewer` accepts), never its display name.
      login: reviewer.login || (reviewer.slug ? (reviewer.organization?.login ? `${reviewer.organization.login}/${reviewer.slug}` : reviewer.slug) : reviewer.name) || '',
      name: reviewer.name || reviewer.login || reviewer.slug || '',
    }))
}

/**
 * The head commit's check rollup. `Commit.statusCheckRollup` exists on every GitHub host; `PullRequest.statusCheckRollup` does not (older GHES).
 * @param {Record<string, any>} pr
 */
function headRollup(pr) {
  return pr?.commits?.nodes?.[0]?.commit?.statusCheckRollup || null
}

function normalizeStatusCheck(node) {
  if (!node) return null
  if (node.__typename === 'CheckRun') {
    return {
      name: node.name,
      state: node.status,
      status: node.status,
      conclusion: node.conclusion,
      startedAt: node.startedAt,
      completedAt: node.completedAt,
    }
  }
  if (node.__typename === 'StatusContext') {
    return {
      name: node.context,
      context: node.context,
      state: node.state,
      status: node.state,
      conclusion: node.state,
    }
  }
  return node
}

/**
 * Normalize the PR list GraphQL response to the legacy gh `pr list --json`
 * shape consumed by the list pane.
 *
 * @param {Record<string, any>} result
 * @returns {Record<string, any>[]}
 */
export function normalizePRListGraphQL(result) {
  const nodes = result?.data?.search?.nodes || []
  return nodes
    .filter(node => node?.__typename === 'PullRequest')
    .map(pr => ({
      number: pr.number,
      title: pr.title,
      state: pr.state,
      author: pr.author ? { login: pr.author.login } : null,
      labels: pr.labels?.nodes || [],
      reviewRequests: normalizeReviewRequests(pr.reviewRequests),
      statusCheckRollup: (headRollup(pr)?.contexts?.nodes || []).map(normalizeStatusCheck).filter(Boolean),
      reviewDecision: pr.reviewDecision,
      updatedAt: pr.updatedAt,
      isDraft: Boolean(pr.isDraft),
      headRefName: pr.headRefName,
      baseRefName: pr.baseRefName,
      assignees: pr.assignees?.nodes || [],
      body: pr.body || '',
      mergeable: pr.mergeable,
      autoMergeRequest: pr.autoMergeRequest,
      url: pr.url,
    }))
}

// The fields of one PR list row, shared by the single query and the batched one (#622).
const PR_LIST_ROW_FIELDS = `
  number
  title
  state
  author { login }
  labels(first: 20) { nodes { name color } }
  reviewRequests(first: 10) {
    nodes {
      requestedReviewer {
        __typename
        ... on User { login name }
        ... on Team { name slug organization { login } }
      }
    }
  }
  commits(last: 1) {
    nodes {
      commit {
        statusCheckRollup {
          contexts(first: 50) {
            nodes {
              __typename
              ... on CheckRun { name status conclusion startedAt completedAt }
              ... on StatusContext { context state }
            }
          }
        }
      }
    }
  }
  reviewDecision
  updatedAt
  isDraft
  headRefName
  baseRefName
  assignees(first: 10) { nodes { login name } }
  body
  mergeable
  autoMergeRequest { enabledAt }
  url
`

const singleListArgs = ({ query, owner, name, searchQuery, limit, after }) => [
  'api', 'graphql',
  '-f', `query=${query}`,
  '-f', `owner=${owner}`,
  '-f', `name=${name}`,
  '-f', `searchQuery=${searchQuery}`,
  '-F', `limit=${limit}`,
  ...(after ? ['-f', `after=${after}`] : []),
]
const firstPageBatcher = createPageBatcher({
  runBatch: requests => runGh(prListBatchArgs(PR_LIST_ROW_FIELDS, requests)),
  runSingle: request => runGh(singleListArgs(request)),
  isShapeError: isSchemaError,
})

/**
 * List pull requests for a repo with optional filters.
 * @param repo
 * @param filter
 */
export async function listPRs(repo, filter = {}) {
  const r = getRepo(repo)
  const [owner, name] = r.split('/')
  const wanted = Math.max(1, Math.min(Number(filter.limit || PR_LIST_MAX_GRAPHQL_NODES), PR_LIST_MAX_RESULTS))
  const queryText = prSearchQuery(r, filter)
  const query = `
    query($owner: String!, $name: String!, $searchQuery: String!, $limit: Int!, $after: String) {
      search(type: ISSUE, first: $limit, after: $after, query: $searchQuery) {
        pageInfo { hasNextPage endCursor }
        nodes {
          __typename
          ... on PullRequest {
${PR_LIST_ROW_FIELDS}          }
        }
      }
      repository(owner: $owner, name: $name) { id }
    }
  `
  // Page through the search connection (<=100 nodes per call, sequentially) until `wanted` rows are in.
  // The first page of each list asked in the same tick shares one gh call (#622); later pages are single.
  const readPage = (limit, after) => (after
    ? runGh(singleListArgs({ query, owner, name, searchQuery: queryText, limit, after }))
    : firstPageBatcher({ query, owner, name, searchQuery: queryText, limit }))
  const nodes = []
  let after = null
  while (nodes.length < wanted) {
    const result = await readPage(Math.min(PR_LIST_MAX_GRAPHQL_NODES, wanted - nodes.length), after)
    const search = result?.data?.search
    nodes.push(...(search?.nodes || []))
    if (!search?.pageInfo?.hasNextPage || !search.pageInfo.endCursor) break
    after = search.pageInfo.endCursor
  }
  return normalizePRListGraphQL({ data: { search: { nodes } } })
}

// ─── Cursor pages for the PR list (#508) ─────────────────────────────────────

const PR_PAGE_STATES = ['open', 'closed', 'merged']

/**
 * Search qualifiers for a set of list states. Closed means closed-and-unmerged (the
 * list's own meaning), so the server returns exactly the rows the list shows and
 * `issueCount` is a true total. `exact` is false for open+merged, which search cannot
 * express, so the list filters client-side there.
 * @param {string[]} states
 */
function stateQualifiers(states) {
  const set = new Set((states || []).filter(s => PR_PAGE_STATES.includes(s)))
  if (set.size === 0) set.add('open')
  const has = s => set.has(s)
  if (set.size === 3) return { qualifiers: [], exact: true }
  if (set.size === 1) {
    if (has('open')) return { qualifiers: ['state:open'], exact: true }
    if (has('merged')) return { qualifiers: ['is:merged'], exact: true }
    return { qualifiers: ['is:closed', '-is:merged'], exact: true }
  }
  if (has('open') && has('closed')) return { qualifiers: ['-is:merged'], exact: true }
  if (has('closed') && has('merged')) return { qualifiers: ['is:closed'], exact: true }
  return { qualifiers: [], exact: false }
}

const PR_SEARCH_MAX_LENGTH = 256
// Qualifiers that would move the list out of this repository, change what kind of item it lists, or fight its sort.
const FORBIDDEN_SEARCH_QUALIFIER = /(?:^|\s)-?(?:repo|org|user|owner|type|sort):/i
const FORBIDDEN_SEARCH_KIND = /(?:^|\s)-?(?:is|type):(?:issue|discussion)\b/i
const STATE_SEARCH_QUALIFIER = /(?:^|\s)-?(?:is|state):(?:open|closed|merged|unmerged)\b/i

/**
 * Validate free text typed into the PR list search (`/`). It is appended to a query that
 * already pins `repo:` and `is:pr`, so anything that could widen it past this repository,
 * switch the item kind, or break the single-line query is refused with a reason.
 * @param {unknown} text
 * @returns {string} the trimmed query ('' for none)
 */
export function validatePRSearch(text) {
  const query = String(text ?? '').trim()
  if (/[\u0000-\u001f\u007f]/.test(query)) throw new Error('A search cannot contain control characters or line breaks')
  if (query.length > PR_SEARCH_MAX_LENGTH) throw new Error(`A search is limited to ${PR_SEARCH_MAX_LENGTH} characters`)
  const forbidden = FORBIDDEN_SEARCH_QUALIFIER.exec(query) || FORBIDDEN_SEARCH_KIND.exec(query)
  if (forbidden) throw new Error(`"${forbidden[0].trim()}" is not allowed here: the search is already limited to pull requests of this repository`)
  return query
}

/**
 * True when the typed search names its own state (`is:closed`, `-is:merged`, `state:open`), which
 * then replaces the state filter instead of adding to it.
 * @param {unknown} text
 */
export function searchOwnsState(text) {
  return STATE_SEARCH_QUALIFIER.test(String(text ?? ''))
}

function prPageSearchQuery(repo, filter) {
  const search = validatePRSearch(filter.search)
  const parts = [`repo:${repo}`, 'is:pr', filter.sort === 'oldest' ? 'sort:updated-asc' : 'sort:updated-desc']
  if (!searchOwnsState(search)) parts.push(...stateQualifiers(filter.states || (filter.state ? [filter.state] : ['open'])).qualifiers)
  if (filter.author) {
    const login = String(filter.author).trim()
    // An unquoted qualifier value: spaces, quotes or colons could add extra qualifiers.
    if (!/^(?:@me|[A-Za-z0-9][A-Za-z0-9_.-]*(?:\[bot\])?)$/.test(login)) throw new Error(`Invalid login for a PR search: ${JSON.stringify(login)}`)
    parts.push(`author:${login}`)
  } else {
    if (filter.scope === 'own') parts.push('author:@me')
    if (filter.scope === 'reviewing') parts.push('review-requested:@me')
  }
  if (search) parts.push(search)
  return parts.join(' ')
}

// Slim row: the list never needs check contexts, files or a full body. CI is a few
// counters; the heavy fields load on demand for the preview (getPRPreview).
// Check state comes from the head commit's rollup (`Commit.statusCheckRollup`, present on every
// GitHub host), never `PullRequest.statusCheckRollup` (missing on older GHES).
// Capability `rollupCounts`: the counts-by-state fields are newer than the rollup itself, so a host
// without them gets the first 100 context nodes instead and the counters are computed from those.
const ROLLUP_COUNTS = `
  commits(last: 1) { nodes { commit { statusCheckRollup {
    state
    contexts(first: 1) {
      checkRunCountsByState { state count }
      statusContextCountsByState { state count }
    }
  } } } }
`
const ROLLUP_NODES = `
  commits(last: 1) { nodes { commit { statusCheckRollup {
    state
    contexts(first: ${ROLLUP_NODE_PAGE}) {
      totalCount
      nodes {
        __typename
        ... on CheckRun { status conclusion }
        ... on StatusContext { state }
      }
    }
  } } } }
`

/** Capabilities of the slim row query: name -> the field names whose absence degrades it. */
const ROW_CAPABILITIES = { rollupCounts: /checkRunCountsByState|statusContextCountsByState/ }

// ─── Repository info riding on the first PR list page (#622) ─────────────────
// `gh repo view --json <REPO_INFO_FIELDS>` is a GraphQL read of these same Repository fields, so
// the list's first page asks for them too and the list's getRepoInfo() that starts beside it is
// answered from that response instead of spawning its own gh. A host whose schema lacks one of
// them drops the block (capability `repoInfo`) and getRepoInfo() runs `gh repo view` as before.
const REPO_INFO_FIELDS = 'name,owner,defaultBranchRef,squashMergeAllowed,mergeCommitAllowed,rebaseMergeAllowed,deleteBranchOnMerge,viewerPermission'
const REPO_INFO_SELECTION = 'name owner { id login } defaultBranchRef { name } squashMergeAllowed mergeCommitAllowed rebaseMergeAllowed deleteBranchOnMerge viewerPermission'
const PAGE_CAPABILITIES = { ...ROW_CAPABILITIES, repoInfo: /\b(?:squashMergeAllowed|mergeCommitAllowed|rebaseMergeAllowed|deleteBranchOnMerge|viewerPermission|defaultBranchRef)\b/ }

/** repo -> the repository fields of a first list page in flight (null when it carried none). @type {Map<string, Promise<object|null>>} */
const repoInfoInFlight = new Map()

/**
 * The `gh repo view --json` shape of a GraphQL Repository node, or null when the node does not
 * carry every field (a fixture or a degraded host).
 * @param {Record<string, any>|null|undefined} node
 */
function repoInfoFromNode(node) {
  if (!node || typeof node !== 'object' || typeof node.name !== 'string' || !node.owner?.login) return null
  for (const key of ['squashMergeAllowed', 'mergeCommitAllowed', 'rebaseMergeAllowed', 'deleteBranchOnMerge']) {
    if (typeof node[key] !== 'boolean') return null
  }
  if (!('viewerPermission' in node) || !('defaultBranchRef' in node)) return null
  // gh exports these from Go structs: a null branch ref or permission comes out as "".
  return {
    name: node.name,
    owner: { id: node.owner.id ?? '', login: node.owner.login },
    defaultBranchRef: { name: node.defaultBranchRef?.name ?? '' },
    squashMergeAllowed: node.squashMergeAllowed,
    mergeCommitAllowed: node.mergeCommitAllowed,
    rebaseMergeAllowed: node.rebaseMergeAllowed,
    deleteBranchOnMerge: node.deleteBranchOnMerge,
    viewerPermission: node.viewerPermission ?? '',
  }
}

// Slim row: the list never needs check contexts, files or a full body. CI is a few
// counters; the heavy fields load on demand for the preview (getPRPreview).
function prRowFields(degraded = new Set()) {
  return `
  number title state url updatedAt isDraft headRefName baseRefName
  reviewDecision mergeable
  author { login }
  labels(first: 20) { nodes { name color } }
  reviewRequests(first: 10) {
    nodes {
      requestedReviewer {
        __typename
        ... on User { login name }
        ... on Team { name slug organization { login } }
      }
    }
  }
  assignees(first: 10) { nodes { login name } }
  autoMergeRequest { enabledAt }
  ${degraded.has('rollupCounts') ? ROLLUP_NODES : ROLLUP_COUNTS}
`
}

/**
 * Counts-by-state equivalent of a context node (the CheckRunState / StatusState names).
 * @param {Record<string, any>} node
 */
function nodeState(node) {
  if (node?.__typename === 'StatusContext') return { kind: 'statusContext', state: node.state || '' }
  return { kind: 'checkRun', state: node?.status === 'COMPLETED' ? (node.conclusion || '') : (node?.status || '') }
}

function checkSummaryOf(rollup) {
  if (!rollup) return null
  let counts
  let partial = false
  let declared = 0
  if (rollup.contexts?.checkRunCountsByState || rollup.contexts?.statusContextCountsByState) {
    counts = [
      ...(rollup.contexts?.checkRunCountsByState || []),
      ...(rollup.contexts?.statusContextCountsByState || []),
    ]
  } else {
    // Degraded variant (host without counts-by-state): count the fetched nodes. A rollup with more
    // contexts than were fetched reports the real total and flags the failing/pending counts as lower bounds.
    const nodes = rollup.contexts?.nodes || []
    counts = nodes.map(n => ({ state: nodeState(n).state, count: 1 }))
    declared = Number(rollup.contexts?.totalCount ?? nodes.length)
    partial = declared > nodes.length
  }
  let total = 0
  let failing = 0
  let pending = 0
  for (const { state, count } of counts) {
    total += count
    if (/failure|error/i.test(state)) failing += count
    else if (/pending|in_progress|queued/i.test(state)) pending += count
  }
  if (partial) total = declared
  if (total === 0) return null
  return partial ? { total, failing, pending, partial: true } : { total, failing, pending }
}

/**
 * Normalize one slim GraphQL pull request node to a list row.
 * @param {Record<string, any>} pr
 */
export function normalizePRRow(pr) {
  return {
    number: pr.number,
    title: pr.title,
    state: pr.state,
    author: pr.author ? { login: pr.author.login } : null,
    labels: pr.labels?.nodes || [],
    reviewRequests: normalizeReviewRequests(pr.reviewRequests),
    checkSummary: checkSummaryOf(headRollup(pr)),
    reviewDecision: pr.reviewDecision,
    updatedAt: pr.updatedAt,
    isDraft: Boolean(pr.isDraft),
    headRefName: pr.headRefName,
    baseRefName: pr.baseRefName,
    assignees: pr.assignees?.nodes || [],
    mergeable: pr.mergeable,
    autoMergeRequest: pr.autoMergeRequest,
    url: pr.url,
  }
}

/**
 * One cursor page of PR list rows (GraphQL search). Never refetches earlier pages:
 * pass the previous page's `endCursor` as `filter.after`.
 * @param {string} repo
 * @param {Record<string, any>} filter  states[], scope, author, sort, limit, after
 * @returns {Promise<{items: object[], hasNextPage: boolean, endCursor: string|null, totalCount: number, exactTotal: boolean}>}
 */
export async function listPRsPage(repo, filter = {}) {
  const r = getRepo(repo)
  const limit = Math.max(1, Math.min(Number(filter.limit || 50), PR_LIST_MAX_GRAPHQL_NODES))
  const searchQuery = prPageSearchQuery(r, filter)
  const [owner, name] = String(r).split('/')
  // Only the first page carries the repository fields (a cursor page is never the list's first read).
  const withRepo = !filter.after && Boolean(owner && name)
  const pending = withSchemaFallback(PAGE_CAPABILITIES, degraded => {
    const repoBlock = withRepo && !degraded.has('repoInfo')
    const query = `
    query($searchQuery: String!, $limit: Int!, $after: String${repoBlock ? ', $owner: String!, $name: String!' : ''}) {
      search(type: ISSUE, first: $limit, after: $after, query: $searchQuery) {
        issueCount
        pageInfo { hasNextPage endCursor }
        nodes { __typename ... on PullRequest { ${prRowFields(degraded)} } }
      }${repoBlock ? `
      repository(owner: $owner, name: $name) { ${REPO_INFO_SELECTION} }` : ''}
    }
  `
    return runGh([
      'api', 'graphql',
      '-f', `query=${query}`,
      '-f', `searchQuery=${searchQuery}`,
      '-F', `limit=${limit}`,
      ...(filter.after ? ['-f', `after=${filter.after}`] : []),
      ...(repoBlock ? ['-f', `owner=${owner}`, '-f', `name=${name}`] : []),
    ])
  })
  if (withRepo) {
    // Registered before the list's getRepoInfo() starts (same render), so it can join this read.
    const info = pending.then(res => repoInfoFromNode(res?.data?.repository), () => null)
    repoInfoInFlight.set(r, info)
    const drop = () => { if (repoInfoInFlight.get(r) === info) repoInfoInFlight.delete(r) }
    info.then(drop)
  }
  const result = await pending
  const search = result?.data?.search
  const items = (search?.nodes || []).filter(n => n?.__typename === 'PullRequest').map(normalizePRRow)
  return {
    items,
    hasNextPage: Boolean(search?.pageInfo?.hasNextPage && search.pageInfo.endCursor),
    endCursor: search?.pageInfo?.endCursor || null,
    totalCount: Number(search?.issueCount ?? items.length),
    // False when the states cannot be expressed as one search (open+merged): the total then counts more than the list shows.
    exactTotal: stateQualifiers(filter.states || (filter.state ? [filter.state] : ['open'])).exact,
  }
}

/**
 * One PR as a list row (the listPRsPage shape), so the list can patch a row after a
 * write instead of resetting its pages (D16).
 * @param {string} repo
 * @param {number} number
 */
export async function getPRRow(repo, number) {
  const [owner, name] = getRepo(repo).split('/')
  const result = await withSchemaFallback(ROW_CAPABILITIES, degraded => runGh([
    'api', 'graphql',
    '-f', `query=query($owner: String!, $name: String!, $number: Int!) { repository(owner: $owner, name: $name) { pullRequest(number: $number) { ${prRowFields(degraded)} } } }`,
    '-f', `owner=${owner}`,
    '-f', `name=${name}`,
    '-F', `number=${Number(number)}`,
  ]))
  const pr = result?.data?.repository?.pullRequest
  if (!pr) throw new Error(`Pull request #${number} not found`)
  return normalizePRRow(pr)
}

/**
 * Heavy fields for the list preview, loaded for the selected row only.
 * @param {string} repo
 * @param {number} number
 * @returns {Promise<{body: string, statusCheckRollup: object[]}>}
 */
export async function getPRPreview(repo, number) {
  const pr = await runGh(['pr', 'view', String(number), '--repo', getRepo(repo), '--json', 'body,statusCheckRollup'])
  return { body: pr?.body || '', statusCheckRollup: pr?.statusCheckRollup || [] }
}

/**
 * Get a single PR by number.
 * @param repo
 * @param number
 */
export async function getPR(repo, number) {
  const r = getRepo(repo)
  const args = [
    'pr', 'view', String(number),
    '--repo', r,
    '--json', 'number,title,state,author,body,labels,reviewRequests,reviews,statusCheckRollup,updatedAt,isDraft,headRefName,baseRefName,headRefOid,reviewDecision,latestReviews,assignees,files,additions,deletions,changedFiles,mergeStateStatus,mergeable,autoMergeRequest,url',
  ]
  const call = runGh(args)
  // The detail's getPRChecks() starts beside this read and only needs its headRefOid (#622).
  const key = prKey(r, number)
  const head = call.then(pr => pr?.headRefOid ?? null, () => null)
  prHeadInFlight.set(key, head)
  head.then(() => { if (prHeadInFlight.get(key) === head) prHeadInFlight.delete(key) })
  return call
}

/** `repo#number` -> the headRefOid of a getPR() read in flight. @type {Map<string, Promise<string|null>>} */
const prHeadInFlight = new Map()
/**
 * @param {string} repo
 * @param {number|string} number
 */
const prKey = (repo, number) => `${repo}#${Number(number)}`

/**
 * The head commit of a getPR() read of this PR that is in flight right now, or null when there
 * is none (or it fails or carries no head). Never a cached value: the head can move.
 * @param {string} repo
 * @param {number|string} number
 * @returns {Promise<string|null>}
 */
export async function pendingPRHead(repo, number) {
  const head = prHeadInFlight.get(prKey(getRepo(repo), number))
  return head ? head : null
}

/**
 * Merge a PR.
 * strategy: 'merge' | 'squash' | 'rebase'
 * @param repo
 * @param number
 * @param strategy
 * @param commitMessage
 * @param options
 */
export async function mergePR(repo, number, strategy = 'merge', commitMessage, options = {}) {
  const standardStrategies = new Set(['merge', 'squash', 'rebase'])
  const adminStrategies = new Set(['admin-merge', 'admin-squash', 'admin-rebase'])
  const isAdminStrategy = adminStrategies.has(strategy)

  if (!standardStrategies.has(strategy) && !isAdminStrategy) {
    throw new Error(`Unsupported merge strategy: ${strategy}`)
  }
  if (isAdminStrategy && options.allowAdmin !== true) {
    throw new Error('Administrative merge strategies are disabled for agent-callable paths')
  }

  const args = [
    'pr', 'merge', String(number),
    '--repo', getRepo(repo),
  ]
  if (isAdminStrategy) {
    args.push('--admin')
    args.push(`--${strategy.slice('admin-'.length)}`)
  } else {
    args.push(`--${strategy}`)
  }
  if (commitMessage) args.push('--subject', commitMessage)
  return runGh(args)
}

/**
 * Close (not merge) a pull request.
 * @param repo
 * @param number
 */
export async function closePR(repo, number) {
  const args = ['pr', 'close', String(number), '--repo', getRepo(repo)]
  return runGh(args)
}

/**
 * Mark a PR as ready for review (remove draft status).
 * @param repo
 * @param number
 */
export async function markPRReady(repo, number) {
  const args = ['pr', 'ready', String(number), '--repo', getRepo(repo)]
  return runGh(args)
}

/**
 * Convert an open PR to draft status.
 * @param repo
 * @param number
 */
export async function convertPRToDraft(repo, number) {
  const args = ['pr', 'ready', '--undo', String(number), '--repo', getRepo(repo)]
  return runGh(args)
}

/**
 * Change the base branch of a PR.
 * @param repo
 * @param number
 * @param newBase
 */
export async function editPRBase(repo, number, newBase) {
  const args = ['pr', 'edit', String(number), '--repo', getRepo(repo), '--base', newBase]
  return runGh(args)
}

/**
 * Create a PR review (approve or request-changes).
 * @param repo
 * @param number
 * @param event
 * @param body
 */
export async function reviewPR(repo, number, event, body = '') {
  // event: 'approve' | 'request-changes' | 'comment'
  const args = [
    'pr', 'review', String(number),
    '--repo', getRepo(repo),
    `--${event}`,
  ]
  if (body) args.push('--body', body)
  return runGh(args)
}

/**
 * Get basic repo info including allowed merge methods.
 * @param repo
 */
export async function getRepoInfo(repo) {
  const r = getRepo(repo)
  // A first PR list page in flight for this repository asks for the same fields (#622).
  const riding = repoInfoInFlight.get(r)
  if (riding) {
    const info = await riding
    if (info) return info
  }
  const args = [
    'repo', 'view', r,
    '--json', REPO_INFO_FIELDS,
  ]
  return runGh(args)
}

/**
 * Enable auto-merge on a PR.
 * @param repo
 * @param number
 * @param mergeMethod
 */
export async function enableAutoMerge(repo, number, mergeMethod = 'merge') {
  const args = [
    'pr', 'merge', String(number),
    '--repo', getRepo(repo),
    `--${mergeMethod}`,
    '--auto',
  ]
  return runGh(args)
}

/**
 * Add and remove labels, assignees or reviewers in ONE edit call, so a
 * partial failure cannot leave only half of the user's change applied.
 * Reviewer teams are passed as "org/slug".
 * @param {string} repo
 * @param {number} number
 * @param {'label'|'assignee'|'reviewer'} kind
 * @param {{add?: string[], remove?: string[]}} change
 */
export async function editPRMembers(repo, number, kind, { add = [], remove = [] }) {
  if (!add.length && !remove.length) return undefined
  const args = ['pr', 'edit', String(number), '--repo', getRepo(repo)]
  if (add.length) args.push(`--add-${kind}`, add.join(','))
  if (remove.length) args.push(`--remove-${kind}`, remove.join(','))
  return runGh(args)
}

/**
 * Disable auto-merge on a PR, then read it back: the REST PR update endpoint
 * silently ignores an auto_merge field, so success is only reported once
 * GitHub shows no autoMergeRequest. Errors say which step failed: the disable
 * call itself, or only the read-back (the change may or may not have applied).
 * @param repo
 * @param number
 */
export async function disableAutoMerge(repo, number) {
  const r = getRepo(repo)
  await runGh(['pr', 'merge', String(number), '--repo', r, '--disable-auto'])
  let after
  try {
    after = await runGh(['pr', 'view', String(number), '--repo', r, '--json', 'autoMergeRequest'])
  } catch (err) {
    throw new Error(`Could not verify auto-merge is off on PR #${number}: ${err.message}`)
  }
  if (after?.autoMergeRequest) throw new Error(`Auto-merge is still enabled on PR #${number}`)
  return after
}

/**
 * Get diff stats (additions/deletions/changedFiles) for a PR.
 * @param repo
 * @param number
 */
export async function getPRDiffStats(repo, number) {
  const args = [
    'pr', 'view', String(number),
    '--repo', getRepo(repo),
    '--json', 'additions,deletions,changedFiles',
  ]
  return runGh(args)
}

// ─── Gist functions ───────────────────────────────────────────────────────────

/**
 * Create a new PR.
 * @param repo
 * @param root0
 * @param root0.title
 * @param root0.body
 * @param root0.head
 * @param root0.base
 * @param root0.draft
 * @param root0.labels
 * @param root0.assignees
 * @param root0.reviewers
 */
export async function createPR(repo, { title, body, head, base, draft = false, labels = [], assignees = [], reviewers = [] } = {}) {
  const args = [
    'pr', 'create',
    '--repo', getRepo(repo),
    '--title', title,
    '--head', head,
    '--base', base,
    '--body', body || '',
  ]
  if (draft) args.push('--draft')
  if (labels.length) args.push('--label', labels.join(','))
  if (assignees.length) args.push('--assignee', assignees.join(','))
  if (reviewers.length) args.push('--reviewer', reviewers.join(','))
  return runGh(args)
}

// ─── Repo info / branch protection functions ─────────────────────────────────
