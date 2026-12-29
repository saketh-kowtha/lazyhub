// @ts-nocheck
/**
 * src/executor/merge-readiness.js — the raw facts behind "what blocks this PR from merging" (#834).
 *
 * One GraphQL query through runGh(): mergeable state, review decision, the latest review of each
 * reviewer, requested reviewers, merge queue entry, and the head commit's check contexts. The
 * contexts page by cursor to the end; a cursor that does not advance throws instead of returning a
 * partial list. Read-only. The verdict is made by src/review-tools/merge-readiness.js.
 */
import { getRepo, runGh } from './core.js'

/** Safety stop for a cursor that does not advance. */
const MAX_PAGES = 100

const QUERY = `
  query($owner: String!, $name: String!, $number: Int!, $after: String) {
    repository(owner: $owner, name: $name) {
      pullRequest(number: $number) {
        state
        merged
        isDraft
        mergeable
        mergeStateStatus
        reviewDecision
        baseRefName
        headRefOid
        mergeQueueEntry { position state }
        latestReviews(first: 100) { totalCount nodes { state author { login } } }
        reviewRequests(first: 100) { totalCount nodes { requestedReviewer { __typename ... on User { login } ... on Team { slug } } } }
        commits(last: 1) { nodes { commit { statusCheckRollup { state contexts(first: 100, after: $after) {
          pageInfo { hasNextPage endCursor }
          nodes {
            __typename
            ... on CheckRun { name status conclusion detailsUrl isRequired(pullRequestNumber: $number) }
            ... on StatusContext { context state targetUrl isRequired(pullRequestNumber: $number) }
          }
        } } } } }
      }
    }
  }
`

/**
 * The raw merge-readiness facts of one PR, with every check context read to the end.
 *
 * @param {string} repo
 * @param {number} number
 * @param {{ priority?: 'low' }} [opts]
 * @returns {Promise<object>} the pullRequest node, with `contexts` as the full list
 */
export async function getMergeReadinessFacts(repo, number, { priority } = {}) {
  const [owner, name] = getRepo(repo).split('/')
  let first = null
  const contexts = []
  let after = null
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const result = await runGh([
      'api', 'graphql',
      '-f', `query=${QUERY}`,
      '-f', `owner=${owner}`,
      '-f', `name=${name}`,
      '-F', `number=${Number(number)}`,
      ...(after ? ['-f', `after=${after}`] : []),
    ], priority ? { priority } : {})
    const pr = result?.data?.repository?.pullRequest
    if (!pr) throw new Error(`Pull request #${number} not found`)
    if (!first) first = pr
    const rollup = pr.commits?.nodes?.[0]?.commit?.statusCheckRollup
    const conn = rollup?.contexts
    for (const n of conn?.nodes || []) if (n) contexts.push(n)
    if (!conn?.pageInfo?.hasNextPage) return { ...first, rollupState: rollup?.state ?? null, contexts }
    const next = conn.pageInfo.endCursor
    if (!next || next === after) break
    after = next
  }
  throw new Error(`Checks of #${number} could not be read to the end`)
}
