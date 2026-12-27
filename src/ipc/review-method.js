/**
 * src/ipc/review-method.js — builds an IPC read method over one review tool (#716 P4a, D2).
 *
 * The tools are the ones behind `lazyhub queue|evidence|why-red|claims|collisions|story --json`, so `data` is that
 * command's JSON envelope (`{schema_version, tool, repo, generated_at, complete, notices, untrusted, data}`)
 * byte-compatible in shape. The repository always comes from the app state (D3.2), never from the client.
 * This file lives outside src/ipc/methods/ because every file there is a method (the generated index lists them).
 */

import { noRepoError, okData, reviewErrorToReply } from './read-model.js'

/**
 * @param {object} spec
 * @param {string} spec.name IPC method name
 * @param {string} spec.tool review tool name (src/review-tools/index.js)
 * @param {Record<string, any>} spec.params schema
 * @param {Record<string, any>} [spec.limits]
 * @param {(params: Record<string, any>, repo: string) => Record<string, any>} spec.args validated params -> tool args
 */
export function reviewMethod({ name, tool, params, limits = {}, args }) {
  return {
    name,
    since: 1,
    write: false,
    params,
    limits,
    response: ['ok', 'data', 'error'],
    /**
     * @param {Record<string, any>} p
     * @param {any} ctx
     */
    run: async (p, ctx) => {
      const repo = ctx.reads.repo()
      if (!repo) return noRepoError()
      try {
        return okData(await ctx.reads.review(tool, args(p, repo)))
      } catch (err) {
        return reviewErrorToReply(err)
      }
    },
  }
}

/** Cursor values the review tools accept (see CURSOR_RE in src/review-tools/index.js). */
export const CURSOR_PATTERN = '^[A-Za-z0-9+/=_-]{1,200}$'
