import { t } from '../validate.js'
import { guardedWrite } from '../writes.js'
import { okData } from '../read-model.js'

/** Re-run only the failed jobs of one workflow run of the app repo (`gh run rerun --failed-only`). */
export default {
  name: 'run-rerun-failed',
  since: 2,
  write: true,
  params: { run: t.int() },
  limits: {},
  response: ['ok', 'data', 'error'],
  run: (params, ctx) => guardedWrite(ctx.writes, async (repo, gh) => {
    await gh.rerunFailed(repo, params.run)
    return okData({ run: params.run })
  }),
}
