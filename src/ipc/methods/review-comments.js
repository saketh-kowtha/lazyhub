import { t } from '../validate.js'

/** Review threads of a PR. A handler returns a plain array or `{ comments, truncated }`; `truncated` tells the editor the list is incomplete (#507). */
export default {
  name: 'review-comments',
  since: 0,
  write: false,
  params: {
    prNumber: t.int({ optional: true }),
    repo: t.string({ max: 200, optional: true }),
  },
  limits: {},
  response: ['comments', 'truncated', 'error'],
  run: async (params, ctx) => {
    if (!params.prNumber) return { comments: [] }
    // Use the current state to find the repo if not provided.
    const repo = params.repo || ctx.getState().repo || null
    try {
      const res = await ctx.reviewComments(repo, params.prNumber)
      return {
        comments: (Array.isArray(res) ? res : res?.comments) || [],
        truncated: !!(res && !Array.isArray(res) && res.truncated),
      }
    } catch (err) {
      return { comments: [], error: err?.message || 'fetch failed' }
    }
  },
}
