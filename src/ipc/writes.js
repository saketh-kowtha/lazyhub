/**
 * src/ipc/writes.js — the imperative edge of the write IPC methods (#716 P4b, D3.2/D3.3).
 *
 * Like reads.js: the repository is the app's own (`state.repo`), never a client param, and gh is reached only through
 * the executor's runGh() with argv lists (bodies travel on stdin as JSON, never in argv). Only these four operations
 * exist: no merge, close, push or raw `gh api` is reachable from here. Methods receive the result as `ctx.writes`,
 * so tests inject fakes.
 */

import { markNotificationRead, rerunRun, requestReviewers, runGh } from '../executor.js'
import { classifyGhFailure } from '../executor/classify.js'
import { createReads } from './reads.js'
import { noRepoError, upstreamError } from './read-model.js'

const defaultGh = () => ({
  /**
   * @param {string} repo validated "owner/name"
   * @param {number} pr
   * @param {object} payload from reviewPayload()
   */
  submitReview: (repo, pr, payload) => runGh(
    ['api', `repos/${repo}/pulls/${pr}/reviews`, '--method', 'POST', '--input', '-'],
    { stdin: JSON.stringify(payload) },
  ),
  // The PR's current head commit SHA (40 hex) as text.
  prHeadSha: (/** @type {string} */ repo, /** @type {number} */ pr) => runGh(
    ['api', `repos/${repo}/pulls/${pr}`, '--jq', '.head.sha'],
    { json: false },
  ),
  requestReviewers: (/** @type {string} */ repo, /** @type {number} */ pr, /** @type {string[]} */ logins) => requestReviewers(repo, pr, logins),
  rerunFailed: (/** @type {string} */ repo, /** @type {number} */ run) => rerunRun(repo, run),
  markNotificationRead: (/** @type {string} */ id) => markNotificationRead(id),
})

/**
 * @param {() => any} getState the app state getter (`state.repo` is "owner/name")
 * @param {{ gh?: Partial<ReturnType<typeof defaultGh>> }} [overrides] tests only
 */
export function createWrites(getState, overrides = {}) {
  return { repo: createReads(getState).repo, gh: { ...defaultGh(), ...overrides.gh } }
}

/** @typedef {ReturnType<typeof createWrites>} Writes */

/**
 * Run a GitHub write for a method: no repo, or a failed write, becomes the uniform error reply (fixed text only).
 * @param {Writes} writes
 * @param {(repo: string, gh: Writes['gh']) => Promise<any>} fn resolves to the reply payload
 */
export async function guardedWrite(writes, fn) {
  const repo = writes.repo()
  if (!repo) return noRepoError()
  try {
    return await fn(repo, writes.gh)
  } catch (err) {
    return upstreamError(classifyGhFailure(err).kind)
  }
}
