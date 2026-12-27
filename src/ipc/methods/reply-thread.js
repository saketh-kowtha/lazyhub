import { t } from '../validate.js'

/** Reply on a review thread. A GitHub write: gated by `[ipc].allow_writes` before this runs. */
export default {
  name: 'reply-thread',
  since: 0,
  write: true,
  params: {
    threadId: t.string({ min: 1, max: 200 }),
    body: t.string({ min: 1, max: 65536 }),
  },
  limits: {},
  response: ['ok', 'commentId', 'error'],
  run: async (params, ctx) => {
    try {
      const result = await ctx.replyThread(params.threadId, params.body)
      // Broadcast so other connected clients (e.g. other nvim windows) see the new comment.
      ctx.afterReply(() => ctx.broadcast('review-comment-added', {
        prNumber: ctx.getState().prNumber || null,
        comment: { threadId: params.threadId, body: params.body, commentId: result.commentId },
      }))
      return result
    } catch (err) {
      return { error: err?.message || 'reply failed' }
    }
  },
}
