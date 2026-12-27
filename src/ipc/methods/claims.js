import { t } from '../validate.js'
import { reviewMethod } from '../review-method.js'

/** `lazyhub claims <pr> --json`: PR description claims checked against the diff. */
export default reviewMethod({
  name: 'claims',
  tool: 'claims_check',
  params: { pr: t.int() },
  args: p => ({ number: p.pr }),
})
