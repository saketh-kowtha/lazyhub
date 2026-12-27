import { t } from '../validate.js'
import { guarded } from '../reads.js'
import { okData } from '../read-model.js'

const STATUSES = [
  'queued', 'in_progress', 'completed', 'requested', 'waiting', 'success', 'failure', 'cancelled',
  'skipped', 'neutral', 'timed_out', 'action_required', 'stale', 'startup_failure',
]

/** Recent workflow runs of the app repo (the Actions tab list, at most 30 rows). Values may not start with '-'. */
export default {
  name: 'runs-list',
  since: 1,
  write: false,
  params: {
    branch: t.string({ min: 1, max: 255, pattern: '^[A-Za-z0-9._/][A-Za-z0-9._/@+-]*$', optional: true }),
    workflow: t.string({ min: 1, max: 200, pattern: '^[A-Za-z0-9._/][A-Za-z0-9._/ @+()-]*$', optional: true }),
    status: t.enum(STATUSES, { optional: true }),
  },
  limits: { maxRows: 30 },
  response: ['ok', 'data', 'error'],
  run: (params, ctx) => guarded(ctx.reads, async (repo, gh) => {
    const rows = await gh.listRuns(repo, params)
    return okData({ runs: Array.isArray(rows) ? rows : [] })
  }),
}
