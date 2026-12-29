// @ts-nocheck
/**
 * src/executor/pr-viewed.js — GitHub's per-user "Viewed" checkbox for a PR's files (#794).
 *
 * Read: every file's `viewerViewedState` (VIEWED | UNVIEWED | DISMISSED), paged by cursor to the
 * end. Write: `markFileAsViewed` / `unmarkFileAsViewed`. These are private, per-user writes made
 * with the signed-in user's own gh login; they are deliberately not exposed to IPC or agents.
 */
import { getRepo, runGh } from './core.js'
import { classifyGhFailure } from './classify.js'

/** Safety stop for a cursor that does not advance; GitHub caps a PR at 3000 files (30 pages). */
const MAX_PAGES = 100

export const VIEWED_STATES = ['VIEWED', 'UNVIEWED', 'DISMISSED']

const READ_QUERY = `
  query($owner: String!, $name: String!, $number: Int!, $after: String) {
    repository(owner: $owner, name: $name) {
      pullRequest(number: $number) {
        id
        files(first: 100, after: $after) {
          pageInfo { hasNextPage endCursor }
          nodes { path viewerViewedState }
        }
      }
    }
  }
`

/**
 * The viewer's viewed state of every file in a PR, read page by page until GitHub says there is no more.
 * A state GitHub adds later is read as UNVIEWED.
 *
 * @param {string} repo
 * @param {number} number
 * @param {{ priority?: 'low' }} [opts]
 * @returns {Promise<{ pullRequestId: string|null, states: Map<string, 'VIEWED'|'UNVIEWED'|'DISMISSED'> }>}
 */
export async function listPRFileViewedStates(repo, number, { priority } = {}) {
  const [owner, name] = getRepo(repo).split('/')
  const states = new Map()
  let pullRequestId = null
  let after = null
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const result = await runGh([
      'api', 'graphql',
      '-f', `query=${READ_QUERY}`,
      '-f', `owner=${owner}`,
      '-f', `name=${name}`,
      '-F', `number=${Number(number)}`,
      ...(after ? ['-f', `after=${after}`] : []),
    ], priority ? { priority } : {})
    const pr = result?.data?.repository?.pullRequest
    if (!pr) throw new Error(`Pull request #${number} not found`)
    if (typeof pr.id === 'string' && pr.id) pullRequestId = pr.id
    const conn = pr.files || {}
    for (const n of conn.nodes || []) {
      if (!n || typeof n.path !== 'string' || !n.path) continue
      states.set(n.path, VIEWED_STATES.includes(n.viewerViewedState) ? n.viewerViewedState : 'UNVIEWED')
    }
    if (!conn.pageInfo?.hasNextPage) return { pullRequestId, states }
    const next = conn.pageInfo.endCursor
    if (!next) break
    if (next === after) break
    after = next
  }
  // Never hand back a partial map as if it were complete.
  throw new Error(`Viewed state of #${number} could not be read to the end`)
}

/**
 * @param {'markFileAsViewed'|'unmarkFileAsViewed'} mutation
 * @param {string} pullRequestId
 * @param {string} path
 * @returns {Promise<{ ok: true } | { ok: false, failure: import('./classify.js').Failure }>}
 */
async function setViewed(mutation, pullRequestId, path) {
  const query = `mutation($pullRequestId: ID!, $path: String!) { ${mutation}(input: { pullRequestId: $pullRequestId, path: $path }) { pullRequest { id } } }`
  try {
    await runGh([
      'api', 'graphql',
      '-f', `query=${query}`,
      '-f', `pullRequestId=${pullRequestId}`,
      '-f', `path=${path}`,
    ])
    return { ok: true }
  } catch (err) {
    // A classified, scrubbed failure the UI can render; raw stderr never leaves this function.
    return { ok: false, failure: classifyGhFailure(err) }
  }
}

/**
 * Tick GitHub's Viewed checkbox for one file. Never throws: a failure comes back classified.
 * @param {string} pullRequestId GraphQL node id (from listPRFileViewedStates)
 * @param {string} path
 */
export const markFileAsViewed = (pullRequestId, path) => setViewed('markFileAsViewed', pullRequestId, path)

/**
 * Clear GitHub's Viewed checkbox for one file. Never throws: a failure comes back classified.
 * @param {string} pullRequestId GraphQL node id (from listPRFileViewedStates)
 * @param {string} path
 */
export const unmarkFileAsViewed = (pullRequestId, path) => setViewed('unmarkFileAsViewed', pullRequestId, path)
