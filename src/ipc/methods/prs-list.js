import { t } from '../validate.js'
import { CURSOR_PATTERN } from '../review-method.js'
import { guarded } from '../reads.js'
import { okData, pageShape, prListFilter } from '../read-model.js'

/** One cursor page of the app repo's PR list rows (the list view's `listPRsPage` shape). */
export default {
  name: 'prs-list',
  since: 1,
  write: false,
  params: {
    state: t.enum(['open', 'closed', 'merged', 'all'], { optional: true }),
    scope: t.enum(['all', 'own', 'reviewing'], { optional: true }),
    author: t.string({ min: 1, max: 39, pattern: '^[A-Za-z0-9-]+$', optional: true }),
    sort: t.enum(['newest', 'oldest'], { optional: true }),
    limit: t.int({ min: 1, max: 100, optional: true }),
    cursor: t.string({ min: 1, max: 200, pattern: CURSOR_PATTERN, optional: true }),
  },
  limits: { maxLimit: 100, defaultLimit: 30 },
  response: ['ok', 'data', 'error'],
  run: (params, ctx) => guarded(ctx.reads, async (repo, gh) => okData(pageShape(await gh.listPRsPage(repo, prListFilter(params))))),
}
