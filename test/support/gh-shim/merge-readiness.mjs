// Merge-readiness fixture set (#834): one PR whose state is picked by LAZYHUB_GH_MR_SCENARIO.
// Env hooks:
//   LAZYHUB_GH_LOG          the argv of every call, one JSON array per line
//   LAZYHUB_GH_MR_SCENARIO  ready | draft | conflict | behind | review_required | changes_requested |
//                           check_failing | check_pending | queue | unknown | hidden | merged | closed | truncated | paged | stuck
import { appendFileSync } from 'node:fs'

const field = (args, key) => args.find(a => a.startsWith(`${key}=`))?.slice(key.length + 1)
const run = (name, conclusion = 'SUCCESS', isRequired = true) => ({ __typename: 'CheckRun', name, status: conclusion ? 'COMPLETED' : 'IN_PROGRESS', conclusion, detailsUrl: `https://x/${name}`, isRequired })

const BASE = () => ({
  state: 'OPEN', merged: false, isDraft: false, mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN', reviewDecision: 'APPROVED',
  baseRefName: 'main', headRefOid: 'abc', mergeQueueEntry: null,
  latestReviews: { totalCount: 1, nodes: [{ state: 'APPROVED', author: { login: 'alice' } }] },
  reviewRequests: { totalCount: 0, nodes: [] },
  contexts: [run('build'), run('lint'), run('optional-job', 'FAILURE', false), { __typename: 'StatusContext', context: 'ci/legacy', state: 'SUCCESS', targetUrl: null, isRequired: true }],
})

const SCENARIOS = {
  ready: {},
  draft: { isDraft: true, mergeStateStatus: 'DRAFT' },
  conflict: { mergeable: 'CONFLICTING', mergeStateStatus: 'DIRTY' },
  behind: { mergeStateStatus: 'BEHIND' },
  review_required: { reviewDecision: 'REVIEW_REQUIRED', mergeStateStatus: 'BLOCKED', reviewRequests: { totalCount: 2, nodes: [{ requestedReviewer: { __typename: 'User', login: 'bob' } }, { requestedReviewer: { __typename: 'Team', slug: 'core' } }] } },
  changes_requested: { reviewDecision: 'CHANGES_REQUESTED', mergeStateStatus: 'BLOCKED', latestReviews: { totalCount: 1, nodes: [{ state: 'CHANGES_REQUESTED', author: { login: 'carol' } }] } },
  check_failing: { mergeStateStatus: 'BLOCKED', contexts: [run('build', 'FAILURE'), run('lint'), { __typename: 'StatusContext', context: 'ci/legacy', state: 'ERROR', targetUrl: null, isRequired: true }] },
  check_pending: { mergeStateStatus: 'BLOCKED', contexts: [run('build', null), run('lint')] },
  queue: { mergeQueueEntry: { position: 3, state: 'QUEUED' } },
  unknown: { mergeable: 'UNKNOWN', mergeStateStatus: 'UNKNOWN' },
  merged: { state: 'MERGED', merged: true, mergeable: 'UNKNOWN', mergeStateStatus: 'UNKNOWN' },
  closed: { state: 'CLOSED', merged: false },
  truncated: { reviewDecision: 'REVIEW_REQUIRED', mergeStateStatus: 'BLOCKED', reviewRequests: { totalCount: 150, nodes: [{ requestedReviewer: { __typename: 'User', login: 'bob' } }] } },
  hidden: { mergeStateStatus: 'BLOCKED' },
}
const PAGE = 2
const PAGED = Array.from({ length: 5 }, (_, i) => run(`job-${i}`, i === 4 ? 'FAILURE' : 'SUCCESS'))

/**
 * @param {string[]} args gh argv
 * @param {(value: unknown) => void} out prints the reply and exits
 */
export default function handle(args, out) {
  if (process.env.LAZYHUB_GH_LOG) appendFileSync(process.env.LAZYHUB_GH_LOG, JSON.stringify(args) + '\n')
  if (args[0] !== 'api' || args[1] !== 'graphql') return
  if (!(field(args, 'query') || '').includes('mergeStateStatus')) return
  const scenario = process.env.LAZYHUB_GH_MR_SCENARIO || 'ready'
  const pr = { ...BASE(), ...(SCENARIOS[scenario] || {}) }
  let contexts = pr.contexts
  let pageInfo = { hasNextPage: false, endCursor: null }
  if (scenario === 'paged' || scenario === 'stuck') {
    const after = field(args, 'after')
    const start = scenario === 'stuck' ? 0 : after ? Number(after.slice(1)) : 0
    contexts = PAGED.slice(start, start + PAGE)
    const end = start + PAGE
    pageInfo = scenario === 'stuck' ? { hasNextPage: true, endCursor: 'same' } : { hasNextPage: end < PAGED.length, endCursor: end < PAGED.length ? `c${end}` : null }
  }
  delete pr.contexts
  out({ data: { repository: { pullRequest: { ...pr, commits: { nodes: [{ commit: { statusCheckRollup: { state: 'SUCCESS', contexts: { pageInfo, nodes: contexts } } } }] } } } } })
}
