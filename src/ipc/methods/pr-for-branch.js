import { t } from '../validate.js'

/** nvim statusline / smart :LazyHubPR: the PR for a branch, or `{ prNumber: null }`. */
export default {
  name: 'pr-for-branch',
  since: 0,
  write: false,
  params: {
    branch: t.string({ max: 255, optional: true }),
    repo: t.string({ max: 200, optional: true }),
  },
  limits: {},
  response: ['prNumber', 'prState', 'ciStatus', 'unresolvedThreads'],
  run: async (params, ctx) => {
    if (!params.branch) return { prNumber: null }
    try {
      return await ctx.prForBranch(params.branch, params.repo || null)
    } catch {
      return { prNumber: null }
    }
  },
}
