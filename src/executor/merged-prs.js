// @ts-nocheck
/**
 * src/executor/merged-prs.js — merged pull requests since a date (#836, part of #786).
 *
 * One GraphQL `search` (is:pr is:merged merged:>=DATE) paged by cursor. Each PR carries who merged it,
 * its author and its approvers (`latestReviews`, one row per reviewer, filtered to APPROVED).
 *
 * Path filter: GitHub search cannot filter by path. The cheapest correct way is to ask for
 * the first hundred files inside the same search page (one call per 50 PRs, only when a path is given)
 * and page a PR's files by `node(id)` only for the rare PR with more than 100 files. Commit history
 * of the path was rejected: it only sees the default branch, so PRs merged into release branches
 * would be missed silently.
 *
 * GitHub search returns at most 1000 results. When the match count is above that, the result says so
 * in `truncation` (never silent, D16). A caller `limit` stops after the search page that reaches it
 * and returns `nextCursor`.
 */
import { getRepo, runGh } from './core.js'

const SEARCH_PAGE = 50
const SEARCH_RESULT_CAP = 1000
const MAX_SEARCH_PAGES = SEARCH_RESULT_CAP / SEARCH_PAGE
/** GitHub caps a PR at 3000 files (30 pages of 100). */
const MAX_FILE_PAGES = 31
export const DEFAULT_MERGED_LIMIT = 50
export const MAX_MERGED_LIMIT = 1000

const REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/
const CURSOR_RE = /^[A-Za-z0-9+/=_-]{1,200}$/

const PR_FIELDS = `
  number title url mergedAt
  mergedBy { login }
  author { login }
  latestReviews(first: 50) { pageInfo { hasNextPage } nodes { state author { login } } }
`
const FILES_FIELD = 'id files(first: 100) { pageInfo { hasNextPage endCursor } nodes { path } }'

const searchQuery = withFiles => `
  query($q: String!, $first: Int!, $after: String) {
    search(query: $q, type: ISSUE, first: $first, after: $after) {
      issueCount
      pageInfo { hasNextPage endCursor }
      nodes { ... on PullRequest { ${PR_FIELDS} ${withFiles ? FILES_FIELD : ''} } }
    }
  }
`

const FILES_QUERY = `
  query($id: ID!, $after: String) {
    node(id: $id) { ... on PullRequest { files(first: 100, after: $after) { pageInfo { hasNextPage endCursor } nodes { path } } } }
  }
`

/** @param {string} since @returns {boolean} true for a real calendar date written YYYY-MM-DD */
export function isValidSinceDate(since) {
  if (typeof since !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(since)) return false
  const d = new Date(`${since}T00:00:00Z`)
  return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(since)
}

/**
 * Does a changed file path fall under the asked path (the file itself, or inside that folder)?
 * @param {string} filePath
 * @param {string} wanted
 */
export function pathMatches(filePath, wanted) {
  const w = wanted.replace(/^\/+|\/+$/g, '')
  return filePath === w || filePath.startsWith(`${w}/`)
}

/**
 * true / false, or null when the PR's file list could not be read to the end.
 * @param {string|undefined} id
 * @param {any} firstPage
 * @param {string} wanted
 */
async function touchesPath(id, firstPage, wanted) {
  let conn = firstPage
  for (let page = 0; page < MAX_FILE_PAGES; page += 1) {
    if ((conn?.nodes || []).some(n => n && typeof n.path === 'string' && pathMatches(n.path, wanted))) return true
    if (!conn?.pageInfo?.hasNextPage) return false
    const after = conn.pageInfo.endCursor
    if (!after || !id) return null
    const res = await runGh(['api', 'graphql', '-f', `query=${FILES_QUERY}`, '-f', `id=${id}`, '-f', `after=${after}`], { priority: 'low' })
    conn = res?.data?.node?.files
  }
  return null
}

const toItem = n => {
  const reviews = n.latestReviews || {}
  const approvers = []
  for (const r of reviews.nodes || []) {
    const login = r?.author?.login
    if (r?.state === 'APPROVED' && login && !approvers.includes(login)) approvers.push(login)
  }
  return {
    number: n.number,
    title: n.title ?? '',
    url: n.url ?? null,
    mergedAt: n.mergedAt ?? null,
    mergedBy: n.mergedBy?.login ?? null,
    author: n.author?.login ?? null,
    approvers,
    approversComplete: !reviews.pageInfo?.hasNextPage,
  }
}

/**
 * @param {string} repo
 * @param {{ since?: string, path?: string, limit?: number, cursor?: string }} opts
 */
function readOptions(repo, { since, path, limit = DEFAULT_MERGED_LIMIT, cursor } = {}) {
  const full = getRepo(repo)
  if (!REPO_RE.test(full || '')) throw new Error('merged PRs: repo must be owner/name')
  if (!isValidSinceDate(since)) throw new Error('merged PRs: since must be a real date written YYYY-MM-DD')
  if (cursor != null && !CURSOR_RE.test(cursor)) throw new Error('merged PRs: invalid cursor')
  return {
    // Only the validated repo and date reach the search string.
    q: `repo:${full} is:pr is:merged merged:>=${since} sort:updated-desc`,
    cap: Number.isInteger(limit) && limit > 0 ? Math.min(limit, MAX_MERGED_LIMIT) : DEFAULT_MERGED_LIMIT,
    wanted: typeof path === 'string' && path.trim() ? path.trim() : null,
    cursor: cursor || null,
  }
}

function truncationFor(totalCount, nextCursor, count, cap) {
  if (totalCount > SEARCH_RESULT_CAP) {
    return {
      kind: 'github_cap',
      capped: true,
      reason: `GitHub search returns at most ${SEARCH_RESULT_CAP} results; narrow the date${nextCursor ? ' (next_cursor continues through the first 1000)' : ''}`,
    }
  }
  if (nextCursor) return { kind: 'limit', capped: false, reason: `Stopped after ${count} PRs (limit ${cap}); pass next_cursor to continue` }
  return null
}

/**
 * Merged PRs since `since`, in GitHub's search order (most recently updated first).
 *
 * @param {string} repo owner/name
 * @param {{ since: string, path?: string, limit?: number, cursor?: string }} opts
 * @returns {Promise<{
 *   items: Array<{ number:number, title:string, url:string|null, mergedAt:string|null, mergedBy:string|null, author:string|null, approvers:string[], approversComplete:boolean, pathUnverified?:boolean }>,
 *   totalCount: number,
 *   truncation: null | { kind: 'github_cap'|'limit', capped: boolean, reason: string },
 *   nextCursor: string|null,
 * }>}
 */
export async function listMergedPRs(repo, opts = {}) {
  const { q, cap, wanted, cursor } = readOptions(repo, opts)
  const query = searchQuery(Boolean(wanted))
  const items = []
  let after = cursor
  let totalCount = 0
  let nextCursor = null
  for (let page = 0; page < MAX_SEARCH_PAGES; page += 1) {
    // Without a path every row is kept, so ask for exactly what is still wanted.
    const first = wanted ? SEARCH_PAGE : Math.min(SEARCH_PAGE, cap - items.length)
    const res = await runGh([
      'api', 'graphql',
      '-f', `query=${query}`,
      '-f', `q=${q}`,
      '-F', `first=${first}`,
      ...(after ? ['-f', `after=${after}`] : []),
    ], { priority: 'low' })
    const search = res?.data?.search
    if (!search) throw new Error('merged PRs: GitHub returned no search result')
    totalCount = Number(search.issueCount) || 0
    for (const n of search.nodes || []) {
      if (!n || typeof n.number !== 'number') continue
      const item = toItem(n)
      if (wanted) {
        const hit = await touchesPath(n.id, n.files, wanted)
        if (hit === false) continue
        if (hit === null) item.pathUnverified = true
      }
      items.push(item)
    }
    nextCursor = search.pageInfo?.hasNextPage ? search.pageInfo.endCursor || null : null
    if (!search.pageInfo?.hasNextPage) break
    // A next page with no cursor, or the same cursor again, is a broken answer: never pass it off as complete.
    if (!nextCursor || nextCursor === after) throw new Error('merged PRs could not be read: the search cursor did not advance')
    after = nextCursor
    if (items.length >= cap) break
  }
  return { items, totalCount, truncation: truncationFor(totalCount, nextCursor, items.length, cap), nextCursor }
}
