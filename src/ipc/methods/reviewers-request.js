import { t } from '../validate.js'
import { guardedWrite } from '../writes.js'
import { badParam, okData } from '../read-model.js'
import { LOGIN_PATTERN, WRITE_LIMITS, uniqueLogins } from '../write-model.js'

/** Request reviews from up to 15 users on a PR of the app repo. Team slugs are not accepted. */
export default {
  name: 'reviewers-request',
  since: 2,
  write: true,
  params: {
    pr: t.int(),
    reviewers: t.array(t.string({ min: 1, max: WRITE_LIMITS.LOGIN_MAX, pattern: LOGIN_PATTERN }), { max: WRITE_LIMITS.REVIEWERS_MAX }),
  },
  limits: { maxReviewers: WRITE_LIMITS.REVIEWERS_MAX },
  response: ['ok', 'data', 'error'],
  run: (params, ctx) => {
    const reviewers = uniqueLogins(params.reviewers)
    if (reviewers.length === 0) return badParam('reviewers')
    return guardedWrite(ctx.writes, async (repo, gh) => {
      await gh.requestReviewers(repo, params.pr, reviewers)
      return okData({ pr: params.pr, reviewers })
    })
  },
}
