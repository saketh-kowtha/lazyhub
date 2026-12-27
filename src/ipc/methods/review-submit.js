import { t } from '../validate.js'
import { guardedWrite } from '../writes.js'
import { badParam, okData, staleHeadError } from '../read-model.js'
import { SHA_PATTERN, WRITE_LIMITS, reviewPayload, reviewProblem } from '../write-model.js'

/**
 * Submit ONE review (event, body and every line comment) to a PR of the app repo. The client keeps its draft; this
 * is the only write, so nothing is half-posted. Gated by [ipc].allow_writes / write_methods and the rate limit.
 * An optional `headSha` refuses (`stale`) when the PR head moved since the client built its draft, and pins the
 * review to that commit.
 */
export default {
  name: 'review-submit',
  since: 2,
  write: true,
  params: {
    pr: t.int(),
    event: t.enum(['APPROVE', 'REQUEST_CHANGES', 'COMMENT']),
    body: t.string({ max: WRITE_LIMITS.BODY_MAX, optional: true }),
    headSha: t.string({ min: 40, max: 40, pattern: SHA_PATTERN, optional: true }),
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
      if (params.headSha) {
        const head = String(await gh.prHeadSha(repo, params.pr)).trim().toLowerCase()
        if (head !== params.headSha) return staleHeadError()
      }
      await gh.submitReview(repo, params.pr, reviewPayload(params))
      return okData({ pr: params.pr, event: params.event, comments: (params.comments ?? []).length })
    })
  },
}
