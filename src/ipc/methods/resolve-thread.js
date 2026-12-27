import { t } from '../validate.js'

/** Resolve a review thread. A GitHub write: gated by `[ipc].allow_writes` before this runs. */
export default {
  name: 'resolve-thread',
  since: 0,
  write: true,
  params: {
    threadId: t.string({ min: 1, max: 200 }),
    prNumber: t.int({ optional: true }),
  },
  limits: {},
  response: ['ok', 'error'],
  run: async (params, ctx) => {
    try {
      const result = await ctx.resolveThread(params.threadId)
      // Broadcast so other connected clients see the resolution.
      ctx.afterReply(() => ctx.broadcast('review-thread-resolved', {
        prNumber: params.prNumber || ctx.getState().prNumber || null,
        threadId: params.threadId,
      }))
      return result
    } catch (err) {
      return { error: err?.message || 'resolve failed' }
    }
  },
}
