// @ts-nocheck
/**
 * src/executor/pr-list-batch.js — several PR list first pages in one gh call (#622).
 *
 * The Focus tab opens two PR panes in the same render (review requested, my open PRs). Each is one
 * GraphQL `search`, so asked together they are one aliased query: one gh process instead of two. Pure
 * builders and a small coalescer; the gh call itself is injected, so nothing here spawns anything.
 *
 * Each search keeps the `repository(owner, name) { id }` read the single query makes, so a repository
 * that does not resolve fails the call the same way.
 *
 * Failure keeps the old behaviour per request: a batch that throws, or leaves out an alias, hands
 * each request back to the single-request path, so every pane sees exactly the error (or the rows)
 * its own call would have produced.
 */

/** Most searches asked in one query (more are split into several). */
export const MAX_BATCH = 8

/**
 * One query that runs `count` PR searches as aliases p0..p{count-1}.
 * @param {string} rowFields the selection of a PullRequest row
 * @param {number} count
 */
export function buildPRListBatchQuery(rowFields, count) {
  const vars = Array.from({ length: count }, (_, i) => `$q${i}: String!, $l${i}: Int!, $o${i}: String!, $n${i}: String!`).join(', ')
  const searches = Array.from({ length: count }, (_, i) => `
      p${i}: search(type: ISSUE, first: $l${i}, query: $q${i}) {
        pageInfo { hasNextPage endCursor }
        nodes { __typename ... on PullRequest { ...PRListRow } }
      }
      r${i}: repository(owner: $o${i}, name: $n${i}) { id }`).join('')
  return `
    query(${vars}) {${searches}
    }
    fragment PRListRow on PullRequest {${rowFields}}
  `
}

/**
 * The gh arguments of a batch of requests ({searchQuery, limit, owner, name}).
 * @param {string} rowFields
 * @param {{searchQuery: string, limit: number, owner: string, name: string}[]} requests
 * @returns {string[]}
 */
export function prListBatchArgs(rowFields, requests) {
  return [
    'api', 'graphql',
    '-f', `query=${buildPRListBatchQuery(rowFields, requests.length)}`,
    ...requests.flatMap((r, i) => ['-f', `q${i}=${r.searchQuery}`, '-F', `l${i}=${r.limit}`, '-f', `o${i}=${r.owner}`, '-f', `n${i}=${r.name}`]),
  ]
}

/**
 * Split a batch response into one `{data: {search}}` per request (the shape of a single read), or a
 * null at the place of an alias the response does not carry.
 * @param {any} result
 * @param {number} count
 * @returns {({data: {search: any}}|null)[]}
 */
export function splitPRListBatch(result, count) {
  return Array.from({ length: count }, (_, i) => {
    const search = result?.data?.[`p${i}`]
    return search && typeof search === 'object' && Array.isArray(search.nodes) ? { data: { search } } : null
  })
}

/**
 * A coalescer: requests made in the same tick are answered by one `runBatch` call.
 * @param {object} io
 * @param {(requests: any[]) => Promise<any>} io.runBatch gh answer of the aliased query
 * @param {(request: any) => Promise<any>} io.runSingle gh answer of one request on its own
 * @param {(fn: () => void) => void} [io.schedule]
 * @returns {(request: any) => Promise<any>}
 */
export function createPageBatcher({ runBatch, runSingle, schedule = queueMicrotask }) {
  let queue = []
  async function flushGroup(group) {
    if (group.length === 1) { group[0].settle(runSingle(group[0].request)); return }
    let answers = null
    try { answers = splitPRListBatch(await runBatch(group.map(g => g.request)), group.length) } catch { answers = null }
    group.forEach((g, i) => { if (answers?.[i]) g.resolve(answers[i]); else g.settle(runSingle(g.request)) })
  }
  const flush = () => {
    const all = queue
    queue = []
    for (let at = 0; at < all.length; at += MAX_BATCH) flushGroup(all.slice(at, at + MAX_BATCH))
  }
  return request => new Promise((resolve, reject) => {
    queue.push({ request, resolve, settle: p => p.then(resolve, reject) })
    if (queue.length === 1) schedule(flush)
  })
}
