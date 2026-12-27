import { t } from '../validate.js'
import { reviewMethod } from '../review-method.js'

/** `lazyhub evidence <pr> --json`: review evidence for one PR. */
export default reviewMethod({
  name: 'evidence',
  tool: 'pr_evidence',
  params: { pr: t.int() },
  args: p => ({ number: p.pr }),
})
