import { t } from '../validate.js'
import { CURSOR_PATTERN } from '../review-method.js'
import { guarded } from '../reads.js'
import { issueListFilter, okData, pageShape } from '../read-model.js'

const LOGIN = '^[A-Za-z0-9-]+$'

/** One cursor page of the app repo's issues (the list view's `listIssuesPage` shape). */
export default {
  name: 'issues-list',
  since: 1,
  write: false,
  params: {
    state: t.enum(['open', 'closed', 'all'], { optional: true }),
    author: t.string({ min: 1, max: 39, pattern: LOGIN, optional: true }),
    assignee: t.string({ min: 1, max: 39, pattern: LOGIN, optional: true }),
    label: t.string({ min: 1, max: 100, optional: true }),
    sort: t.enum(['newest', 'oldest'], { optional: true }),
    limit: t.int({ min: 1, max: 100, optional: true }),
    cursor: t.string({ min: 1, max: 200, pattern: CURSOR_PATTERN, optional: true }),
  },
  limits: { maxLimit: 100, defaultLimit: 30 },
  response: ['ok', 'data', 'error'],
  run: (params, ctx) => guarded(ctx.reads, async (repo, gh) => okData(pageShape(await gh.listIssuesPage(repo, issueListFilter(params))))),
}
