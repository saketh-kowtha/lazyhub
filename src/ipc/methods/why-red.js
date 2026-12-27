import { t } from '../validate.js'
import { reviewMethod } from '../review-method.js'

/** `lazyhub why-red <pr> --json`: why CI is red (redacted excerpts, changed lines). */
export default reviewMethod({
  name: 'why-red',
  tool: 'why_ci_red',
  params: { pr: t.int(), baseRuns: t.int({ min: 1, max: 10, optional: true }) },
  limits: { maxBaseRuns: 10 },
  args: p => ({ number: p.pr, ...(p.baseRuns ? { base_runs: p.baseRuns } : {}) }),
})
