import { t } from '../validate.js'
import { CURSOR_PATTERN } from '../review-method.js'
import { guarded } from '../reads.js'
import { okData } from '../read-model.js'

/** One cursor page of a PR's changed files: paths and counts, never patch text (see pr-diff). */
export default {
  name: 'pr-files',
  since: 1,
  write: false,
  params: {
    pr: t.int(),
    limit: t.int({ min: 1, max: 100, optional: true }),
    cursor: t.string({ min: 1, max: 200, pattern: CURSOR_PATTERN, optional: true }),
  },
  limits: { maxLimit: 100, defaultLimit: 100 },
  response: ['ok', 'data', 'error'],
  run: (params, ctx) => guarded(ctx.reads, async (repo, gh) => {
    const page = await gh.listPRFilesPage(repo, params.pr, { after: params.cursor ?? null, limit: params.limit ?? 100 })
    return okData({
      files: page.files,
      hasNextPage: Boolean(page.hasNextPage),
      nextCursor: page.hasNextPage ? page.endCursor ?? null : null,
      totalCount: page.totalCount,
      headRefOid: page.headRefOid,
    })
  }),
}
