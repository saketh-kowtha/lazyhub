// @ts-nocheck
/**
 * src/review-tools/merge-readiness.js - what blocks a PR from merging, in one answer (#834).
 * UI-free and read-only. `assessMergeReadiness` is a pure function over the raw facts from
 * src/executor/merge-readiness.js; `mergeReadiness` reads them and assesses. It never predicts
 * a date, and a fact GitHub did not give stays null rather than becoming false.
 *
 * Result: `{ ready, blockers: [{ kind, summary, detail? }], reviews, checks, mergeable, queue }`.
 * kinds: not_open, draft, conflict, behind, review_required, changes_requested, check_failing,
 * check_pending, queue, unknown.
 */
import { getMergeReadinessFacts } from '../executor.js'
import { sanitize } from '../utils-core.js'

const FAILING_CONCLUSIONS = new Set(['FAILURE', 'TIMED_OUT', 'CANCELLED', 'ACTION_REQUIRED', 'STARTUP_FAILURE', 'STALE'])
const PASSING_CONCLUSIONS = new Set(['SUCCESS', 'NEUTRAL', 'SKIPPED'])

/**
 * @param {any} c one check context node
 * @returns {{ name: string, state: 'passing'|'failing'|'pending', required: boolean|null, url: string|null }}
 */
function normalizeContext(c) {
  const required = typeof c.isRequired === 'boolean' ? c.isRequired : null
  if (c.__typename === 'StatusContext') {
    const state = c.state === 'SUCCESS' ? 'passing' : (c.state === 'FAILURE' || c.state === 'ERROR') ? 'failing' : 'pending'
    return { name: sanitize(c.context || ''), state, required, url: c.targetUrl || null }
  }
  let state = 'pending'
  if (c.status === 'COMPLETED') state = FAILING_CONCLUSIONS.has(c.conclusion) ? 'failing' : PASSING_CONCLUSIONS.has(c.conclusion) ? 'passing' : 'pending'
  return { name: sanitize(c.name || ''), state, required, url: c.detailsUrl || null }
}

const names = list => list.map(c => c.name).join(', ')

const blocker = (kind, summary, detail) => (detail === undefined ? { kind, summary } : { kind, summary, detail })
const plural = (n, one, many) => (n === 1 ? one : many)

/**
 * Draft, conflict, behind and "GitHub has not decided yet".
 * @param {any} facts raw facts
 */
function mergeStateBlockers(facts) {
  const base = sanitize(facts.baseRefName || 'the base branch')
  const out = []
  if (facts.isDraft === true) out.push(blocker('draft', 'The pull request is a draft.'))
  if (facts.mergeable === 'CONFLICTING' || facts.mergeStateStatus === 'DIRTY') out.push(blocker('conflict', `Merge conflicts with ${base}.`))
  if (facts.mergeStateStatus === 'BEHIND') out.push(blocker('behind', `The branch is behind ${base}.`))
  if (facts.mergeable === 'UNKNOWN' || facts.mergeable == null) out.push(blocker('unknown', 'GitHub is still computing whether this can merge. Ask again shortly.'))
  return out
}

/**
 * @param {string|null} decision reviewDecision
 * @param {string[]} changesBy reviewers who asked for changes
 * @param {string[]} requested reviewers still asked
 * @param {{shown: number, total: number}|null} truncated set when GitHub has more than was read
 */
function reviewBlockers(decision, changesBy, requested, truncated) {
  const out = []
  const more = truncated ? ` Only ${truncated.shown} of ${truncated.total} reviews or requests were read.` : ''
  if (decision === 'CHANGES_REQUESTED') out.push(blocker('changes_requested', 'A reviewer requested changes.', changesBy.length ? `Requested by ${changesBy.join(', ')}.${more}` : more.trim() || undefined))
  if (decision === 'REVIEW_REQUIRED') out.push(blocker('review_required', 'Required reviews are missing.', requested.length ? `Review requested from ${requested.join(', ')}.${more}` : more.trim() || undefined))
  return out
}

/**
 * @param {{name: string}[]} failing required checks that failed
 * @param {{name: string}[]} pending required checks not finished
 */
function checkBlockers(failing, pending) {
  const out = []
  if (failing.length) out.push(blocker('check_failing', `${failing.length} required ${plural(failing.length, 'check is', 'checks are')} failing.`, names(failing)))
  if (pending.length) out.push(blocker('check_pending', `${pending.length} required ${plural(pending.length, 'check is', 'checks are')} not finished.`, names(pending)))
  return out
}

/**
 * @param {any} facts from getMergeReadinessFacts()
 */
export function assessMergeReadiness(facts) {
  if (facts.state && facts.state !== 'OPEN') {
    const word = facts.merged === true || facts.state === 'MERGED' ? 'merged' : 'closed'
    return {
      ready: false,
      blockers: [blocker('not_open', `The pull request is ${word}.`)],
      reviews: { decision: facts.reviewDecision ?? null, given: [], requested: [] },
      checks: { state: null, required: 0, failing: [], pending: [] },
      mergeable: { state: facts.mergeable ?? null, status: facts.mergeStateStatus ?? null },
      queue: null,
    }
  }
  const contexts = (facts.contexts || []).map(normalizeContext)
  const required = contexts.filter(c => c.required === true)
  const failing = required.filter(c => c.state === 'failing')
  const pending = required.filter(c => c.state === 'pending')
  const reviewsGiven = (facts.latestReviews?.nodes || []).filter(Boolean).map(r => ({ author: sanitize(r.author?.login || 'ghost'), state: r.state }))
  const requested = (facts.reviewRequests?.nodes || []).map(n => n?.requestedReviewer).filter(Boolean)
    .map(r => sanitize(r.login || r.slug || '')).filter(Boolean)
  const changesBy = reviewsGiven.filter(r => r.state === 'CHANGES_REQUESTED').map(r => r.author)
  const queue = facts.mergeQueueEntry
    ? { position: facts.mergeQueueEntry.position ?? null, state: facts.mergeQueueEntry.state ?? null }
    : null

  const truncated = ['latestReviews', 'reviewRequests']
    .map(k => ({ shown: (facts[k]?.nodes || []).length, total: facts[k]?.totalCount }))
    .find(c => Number.isFinite(c.total) && c.total > c.shown) || null
  const blockers = [
    ...mergeStateBlockers(facts),
    ...reviewBlockers(facts.reviewDecision, changesBy, requested, truncated),
    ...checkBlockers(failing, pending),
  ]
  if (queue) blockers.push(blocker('queue', queue.position != null ? `In the merge queue at position ${queue.position}.` : 'In the merge queue.', queue.state || undefined))
  // GitHub says BLOCKED but nothing above explains it: a rule lazyhub cannot see, so say so.
  if (facts.mergeStateStatus === 'BLOCKED' && !blockers.length) blockers.push(blocker('unknown', 'GitHub reports the merge is blocked by a rule that lazyhub cannot see.'))

  return {
    ready: blockers.length === 0,
    blockers,
    reviews: { decision: facts.reviewDecision ?? null, given: reviewsGiven, requested, ...(truncated ? { truncated } : {}) },
    checks: { state: facts.rollupState ?? null, required: required.length, failing: failing.map(c => c.name), pending: pending.map(c => c.name) },
    mergeable: { state: facts.mergeable ?? null, status: facts.mergeStateStatus ?? null },
    queue,
  }
}

/**
 * @param {string} repo
 * @param {number} number
 * @param {{ getMergeReadinessFacts?: typeof getMergeReadinessFacts }} [reads]
 */
export async function mergeReadiness(repo, number, reads = {}) {
  const facts = await (reads.getMergeReadinessFacts || getMergeReadinessFacts)(repo, number)
  return assessMergeReadiness(facts)
}

/** `gh pr view` reads at most this many check contexts; a full page may hide more. */
export const DETAIL_CONTEXT_LIMIT = 100

/**
 * The merge readiness of a PR from what the PR detail already read (`gh pr view` data plus the
 * branch protection it also reads), with no call of its own (#838). `gh pr view` does not say which
 * contexts are required, so the protection's required check names stand in for that. The queue is
 * not in that data, so it is only known from the full read.
 * `partial` is true when the contexts read may be incomplete: do not call such a PR ready.
 * @param {any} pr getPR() data
 * @param {{requiredChecks?: string[]}|null} protection getBranchProtection() data, null when none
 */
export function assessDetailReadiness(pr, protection) {
  const required = new Set(protection?.requiredChecks || [])
  const rollup = (Array.isArray(pr.statusCheckRollup) ? pr.statusCheckRollup : []).filter(Boolean)
  const latest = (pr.latestReviews || []).filter(Boolean)
  const requests = (pr.reviewRequests || []).filter(Boolean)
  const result = assessMergeReadiness({
    state: pr.state,
    merged: pr.state === 'MERGED',
    isDraft: pr.isDraft,
    mergeable: pr.mergeable,
    mergeStateStatus: pr.mergeStateStatus,
    reviewDecision: pr.reviewDecision || null,
    baseRefName: pr.baseRefName,
    mergeQueueEntry: null,
    latestReviews: { totalCount: latest.length, nodes: latest },
    reviewRequests: { totalCount: requests.length, nodes: requests.map(requestedReviewer => ({ requestedReviewer })) },
    rollupState: null,
    contexts: rollup.map(c => ({ ...c, isRequired: required.has(c.name ?? c.context) })),
  })
  return { ...result, partial: rollup.length >= DETAIL_CONTEXT_LIMIT }
}
