import { t } from '../validate.js'
import { CURSOR_PATTERN, reviewMethod } from '../review-method.js'

/** `lazyhub queue --json`: PRs needing attention. Scoped to the app's repo unless `allRepos` (the account-wide CLI default). */
export default reviewMethod({
  name: 'review-queue',
  tool: 'review_queue',
  params: {
    limit: t.int({ min: 1, max: 50, optional: true }),
    afterReviewRequested: t.string({ min: 1, max: 200, pattern: CURSOR_PATTERN, optional: true }),
    afterAuthored: t.string({ min: 1, max: 200, pattern: CURSOR_PATTERN, optional: true }),
    allRepos: t.bool({ optional: true }),
  },
  limits: { maxLimit: 50 },
  args: (p, repo) => ({
    ...(p.allRepos ? {} : { repo }),
    ...(p.limit ? { limit: p.limit } : {}),
    ...(p.afterReviewRequested ? { after_review_requested: p.afterReviewRequested } : {}),
    ...(p.afterAuthored ? { after_authored: p.afterAuthored } : {}),
  }),
})
