import { t } from '../validate.js'
import { reviewMethod } from '../review-method.js'

/** `lazyhub story <pr> --json`: the diff as an ordered walkthrough (paths and counts, no patch text). */
export default reviewMethod({
  name: 'story',
  tool: 'review_story',
  params: { pr: t.int() },
  args: p => ({ number: p.pr }),
})
