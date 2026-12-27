import { t } from '../validate.js'
import { reviewMethod } from '../review-method.js'

/** `lazyhub collisions [<pr>] --json`: open PRs touching the same files. Without `pr`, a repository-wide scan. */
export default reviewMethod({
  name: 'collisions',
  tool: 'collisions',
  params: { pr: t.int({ optional: true }) },
  args: p => (p.pr ? { number: p.pr } : {}),
})
