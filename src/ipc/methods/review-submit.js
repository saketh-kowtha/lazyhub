import { t } from '../validate.js'
import { guardedWrite } from '../writes.js'
import { badParam, okData } from '../read-model.js'
import { WRITE_LIMITS, reviewPayload, reviewProblem } from '../write-model.js'

/**
 * Submit ONE review (event, body and every line comment) to a PR of the app repo. The client keeps its draft; this
 * is the only write, so nothing is half-posted. Gated by [ipc].allow_writes / write_methods and the rate limit.
 */
export default {
  name: 'review-submit',
  since: 2,
  write: true,
  params: {
    pr: t.int(),
    event: t.enum(['APPROVE', 'REQUEST_CHANGES', 'COMMENT']),
    body: t.string({ max: WRITE_LIMITS.BODY_MAX, optional: true }),
    comments: t.array(t.object({
      path: t.string({ min: 1, max: 1024 }),
      line: t.int(),
      side: t.enum(['LEFT', 'RIGHT']),
      startLine: t.int({ optional: true }),
      body: t.string({ min: 1, max: WRITE_LIMITS.BODY_MAX }),
    }), { max: WRITE_LIMITS.COMMENTS_MAX, optional: true }),
  },
  limits: { maxBodyChars: WRITE_LIMITS.BODY_MAX, maxComments: WRITE_LIMITS.COMMENTS_MAX },
  response: ['ok', 'data', 'error'],
  run: (params, ctx) => {
    const problem = reviewProblem(params)
    if (problem) return badParam(problem)
    return guardedWrite(ctx.writes, async (repo, gh) => {
      await gh.submitReview(repo, params.pr, reviewPayload(params))
      return okData({ pr: params.pr, event: params.event, comments: (params.comments ?? []).length })
    })
  },
}
