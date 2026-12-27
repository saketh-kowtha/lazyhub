/**
 * src/ipc/reads.js — the imperative edge of the read-only IPC methods (#716 P4a, D3.2).
 *
 * `createReads(getState)` binds every GitHub read to the repository of the running app: a client can only name
 * PR/run numbers, never another repo. Methods receive the result as `ctx.reads`, so tests inject fakes and the
 * methods themselves stay plain data plus pure mapping (read-model.js).
 *
 * Review kinds go through `runReviewTool`, the same core that backs `lazyhub <kind> --json` and `lazyhub --mcp`, so
 * the payload is the CLI envelope itself. Nothing here shells out to lazyhub; gh is reached only through runGh().
 */

import {
  classifyLogError,
  getPRChecks,
  getPRFilePatch,
  listIssuesPage,
  listNotifications,
  listPRFilesPage,
  listPRsPage,
  listRuns,
  runGh,
} from '../executor.js'
import { isRepoSlug } from '../input-validation.js'
import { runReviewTool } from '../review-tools/index.js'
import { classifyGhFailure } from '../executor/classify.js'
import { noRepoError, upstreamError } from './read-model.js'

/** `gh run view --log` capture cap (bytes) and timeout: a huge log fails closed as too_large, never buffers unbounded. */
export const RUN_LOG_FETCH_BYTES = 8 * 1024 * 1024
const RUN_LOG_TIMEOUT_MS = 60_000

const defaultGh = () => ({
  listPRsPage,
  listIssuesPage,
  listNotifications,
  getPRChecks,
  listPRFilesPage,
  getPRFilePatch,
  listRuns,
  /**
   * Full log of one run attempt as text, or a classified failure state (never gh's stderr).
   * @param {string} repo
   * @param {number} runId
   * @param {number|null} attempt
   * @returns {Promise<{ state: string, text: string, detail: string }>}
   */
  async runLog(repo, runId, attempt) {
    const args = ['run', 'view', String(runId), '--repo', repo, '--log', ...(attempt && attempt > 1 ? ['--attempt', String(attempt)] : [])]
    try {
      const out = await runGh(args, { json: false, maxBuffer: RUN_LOG_FETCH_BYTES, timeout: RUN_LOG_TIMEOUT_MS })
      const text = typeof out === 'string' ? out : ''
      return text.trim() ? { state: 'ok', text, detail: '' } : { state: 'empty', text: '', detail: 'GitHub returned no log' }
    } catch (err) {
      return classifyLogError(err)
    }
  },
})

/**
 * @param {() => any} getState the app state getter (`state.repo` is "owner/name")
 * @param {{ gh?: Partial<ReturnType<typeof defaultGh>>, reviewReads?: any, now?: () => number }} [overrides] tests only
 */
export function createReads(getState, overrides = {}) {
  const gh = { ...defaultGh(), ...overrides.gh }
  const repo = () => {
    const slug = getState?.()?.repo
    return isRepoSlug(slug) ? /** @type {string} */ (slug) : null
  }
  return {
    repo,
    gh,
    /**
     * One review tool, scoped to the app's repository. Rejects with a ReviewToolError.
     * @param {string} tool MCP tool name, e.g. 'review_queue'
     * @param {Record<string, any>} args
     */
    review: (tool, args) => runReviewTool(tool, args, {
      defaultRepo: repo(),
      ...(overrides.reviewReads ? { reads: overrides.reviewReads } : {}),
      ...(overrides.now ? { now: overrides.now } : {}),
    }),
  }
}

/** @typedef {ReturnType<typeof createReads>} Reads */

/**
 * Run a GitHub read for a method: no repo, or a failed read, becomes the uniform error reply (fixed text only).
 * @param {Reads} reads
 * @param {(repo: string, gh: Reads['gh']) => Promise<any>} fn resolves to the reply payload
 */
export async function guarded(reads, fn) {
  const repo = reads.repo()
  if (!repo) return noRepoError()
  try {
    return await fn(repo, reads.gh)
  } catch (err) {
    return upstreamError(classifyGhFailure(err).kind)
  }
}
