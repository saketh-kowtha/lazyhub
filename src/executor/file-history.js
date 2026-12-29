// @ts-nocheck
/**
 * src/executor/file-history.js - commits that touched one path, with author, date, SHA and the
 * associated PR (#835, part of #786). Read-only; no CLI or MCP exposure here (that is #837).
 *
 * Paged by cursor up to a caller-given cap. When the cap stops paging while GitHub has more, the
 * result says so (`truncation.capped`, with the cursor to continue from): never a silent cut (D16).
 */
import { getRepo, runGh } from './core.js'

export const FILE_HISTORY_PAGE = 100
export const FILE_HISTORY_DEFAULT_CAP = 300
/** Safety stop for a cursor that does not advance. */
const MAX_PAGES = 200

const QUERY = `
  query($owner: String!, $name: String!, $expression: String!, $path: String!, $first: Int!, $since: GitTimestamp, $after: String) {
    repository(owner: $owner, name: $name) {
      object(expression: $expression) {
        ... on Commit {
          history(path: $path, since: $since, first: $first, after: $after) {
            pageInfo { hasNextPage endCursor }
            nodes {
              oid
              committedDate
              messageHeadline
              author { name user { login } }
              associatedPullRequests(first: 1) { totalCount nodes { number title } }
            }
          }
        }
      }
    }
  }
`

const str = v => (typeof v === 'string' ? v : '')

function toCommit(n) {
  const pr = n.associatedPullRequests?.nodes?.[0]
  return {
    oid: n.oid,
    committedDate: str(n.committedDate),
    messageHeadline: str(n.messageHeadline),
    authorName: str(n.author?.name),
    authorLogin: str(n.author?.user?.login) || null,
    pr: pr && Number.isInteger(pr.number) ? { number: pr.number, title: str(pr.title) } : null,
    prCount: Number(n.associatedPullRequests?.totalCount) || 0,
  }
}

/**
 * Commits touching `path`, newest first, read page by page until the end or until `cap` commits.
 *
 * @param {string} repo
 * @param {string} path repo-relative file path
 * @param {{ branch?: string, since?: string, cap?: number, cursor?: string, priority?: 'low' }} [opts]
 *   branch: ref to walk (default HEAD, the default branch); since: ISO timestamp; cursor: a
 *   `truncation.nextCursor` from an earlier call, to load more.
 * @returns {Promise<{ commits: object[], truncation: { capped: boolean, reason?: string, nextCursor?: string } }>}
 */
export async function fetchFileHistory(repo, path, { branch = 'HEAD', since, cap = FILE_HISTORY_DEFAULT_CAP, cursor, priority } = {}) {
  if (typeof path !== 'string' || !path) throw new Error('A file path is required')
  const limit = Math.max(1, Math.floor(Number(cap)) || FILE_HISTORY_DEFAULT_CAP)
  const [owner, name] = getRepo(repo).split('/')
  const commits = []
  let after = cursor || null
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const first = Math.min(FILE_HISTORY_PAGE, limit - commits.length)
    const result = await runGh([
      'api', 'graphql',
      '-f', `query=${QUERY}`,
      '-f', `owner=${owner}`,
      '-f', `name=${name}`,
      '-f', `expression=${branch}`,
      '-f', `path=${path}`,
      '-F', `first=${first}`,
      ...(since ? ['-f', `since=${since}`] : []),
      ...(after ? ['-f', `after=${after}`] : []),
    ], priority ? { priority } : {})
    const obj = result?.data?.repository?.object
    if (!obj?.history) throw new Error(`Branch or ref "${branch}" not found`)
    for (const n of obj.history.nodes || []) {
      if (n && typeof n.oid === 'string') commits.push(toCommit(n))
    }
    const info = obj.history.pageInfo || {}
    if (!info.hasNextPage) return { commits, truncation: { capped: false } }
    const next = info.endCursor
    if (!next || next === after) throw new Error('File history could not be read to the end')
    after = next
    if (commits.length >= limit) {
      return { commits, truncation: { capped: true, reason: `Stopped at ${limit} commits; GitHub has more`, nextCursor: next } }
    }
  }
  throw new Error('File history could not be read to the end')
}
