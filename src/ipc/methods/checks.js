import { t } from '../validate.js'
import { guarded } from '../reads.js'
import { checksShape, okData } from '../read-model.js'

/** Check runs on a PR's head commit (the detail view's CI list). */
export default {
  name: 'checks',
  since: 1,
  write: false,
  params: { pr: t.int() },
  limits: { maxRows: 2000 },
  response: ['ok', 'data', 'error'],
  run: (params, ctx) => guarded(ctx.reads, async (repo, gh) => okData(checksShape(await gh.getPRChecks(repo, params.pr)))),
}
