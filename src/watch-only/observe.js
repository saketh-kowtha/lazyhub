/**
 * watch-only/observe.js — read GitHub-side PR activity into normalized events.
 *
 * Observes only what reached GitHub (PR timelines, commits, reviews, check
 * runs) through the user's existing `gh` session. Local work that never reached
 * GitHub is invisible by construction (THREAT_MODEL T7) and is never claimed.
 * Anything not fully read becomes an explicit `gap` rather than silence, so the
 * report can refuse to call an incompletely observed operation covered (T1).
 *
 * Event `type` values are the operation names used by report.js.
 */

import { fetchPullRequestActivityPage } from '../executor/activity.js'

export const DEFAULT_LIMIT = 20
export const DEFAULT_MAX_PAGES = 2

/** Event type -> the GraphQL connection that bounds how completely we saw it. */
const GAP_OPERATIONS = {
  timeline: ['force_push'],
  reviews: ['pr_review'],
  commits: ['commit_push'],
  commit_authors: ['commit_push'],
  check_suites: ['check_run'],
  check_runs: ['check_run'],
  pull_requests: ['pr_merge', 'pr_review', 'commit_push', 'force_push', 'check_run'],
  rate_limit: ['pr_merge', 'pr_review', 'commit_push', 'force_push', 'check_run'],
  // Partial answers (#175): GitHub returned an error instead of part of the data.
  merge: ['pr_merge'],
  pull_request: ['pr_merge', 'pr_review', 'commit_push', 'force_push', 'check_run'],
  // The PR author is attribution metadata only: it never changes coverage (D1/D3), but the
  // observation is still incomplete and says so.
  pr_author: [],
}

/**
 * PullRequest field of the activity read -> the gap scope it bounds when GitHub answered it with
 * an error. A field not listed here (number, updatedAt, headRefOid, ...) makes the whole PR
 * unreadable: its activity is not counted at all rather than counted as none.
 */
const UNREADABLE_FIELD_SCOPES = {
  timelineItems: 'timeline',
  reviews: 'reviews',
  commits: 'commits',
  headCommit: 'check_runs',
  merged: 'merge',
  mergedAt: 'merge',
  mergedBy: 'merge',
  author: 'pr_author',
}

const ghActor = a => (a ? { login: a.login || null, type: a.__typename || null, source: 'github_actor' } : { login: null, type: null, source: 'github_actor' })
const gitActor = a => ({ login: a?.user?.login || null, type: a?.user ? 'User' : null, email: a?.email || null, source: 'git_author' })

function normalizePR(pr, addGap) {
  const events = []
  const n = pr.number
  const ref = { pr: n }

  if (pr.timelineItems?.pageInfo?.hasNextPage) addGap('timeline_truncated', 'timeline', n)
  for (const item of pr.timelineItems?.nodes || []) {
    if (item.__typename !== 'HeadRefForcePushedEvent') continue
    events.push({
      ...ref, type: 'force_push', at: item.createdAt, actors: [ghActor(item.actor)],
      detail: { before: item.beforeCommit?.oid || null, after: item.afterCommit?.oid || null },
    })
  }

  if (pr.reviews?.pageInfo?.hasNextPage) addGap('reviews_truncated', 'reviews', n)
  for (const r of pr.reviews?.nodes || []) {
    events.push({ ...ref, type: 'pr_review', at: r.submittedAt, actors: [ghActor(r.author)], detail: { state: r.state, commit: r.commit?.oid || null } })
  }

  if (pr.commits?.pageInfo?.hasPreviousPage) addGap('commits_truncated', 'commits', n)
  for (const { commit } of pr.commits?.nodes || []) {
    // Author + co-authors (shared commits). The committer is deliberately
    // ignored: it is usually GitHub's web-flow and says nothing about authorship.
    if (commit.authors?.pageInfo?.hasNextPage) addGap('commit_authors_truncated', 'commit_authors', n)
    const people = [commit.author, ...(commit.authors?.nodes || [])].filter(Boolean)
    const seen = new Set()
    const actors = []
    for (const p of people) {
      const key = p.user?.login || p.email || p.name
      if (seen.has(key)) continue
      seen.add(key)
      actors.push(gitActor(p))
    }
    events.push({ ...ref, type: 'commit_push', at: commit.committedDate, actors, detail: { sha: commit.oid } })
  }

  if (pr.merged && pr.mergedBy) {
    events.push({ ...ref, type: 'pr_merge', at: pr.mergedAt, actors: [ghActor(pr.mergedBy)], detail: { base: pr.baseRefName } })
  }

  // Check runs are read for the head commit only: that is the state a merge sees.
  for (const { commit } of pr.headCommit?.nodes || []) {
    const suites = commit.checkSuites
    if (suites?.pageInfo?.hasNextPage) addGap('check_suites_truncated', 'check_suites', n)
    for (const suite of suites?.nodes || []) {
      if (suite.checkRuns?.pageInfo?.hasNextPage) addGap('check_runs_truncated', 'check_runs', n)
      const actor = { login: null, type: 'App', slug: suite.app?.slug || null, source: 'check_app' }
      for (const run of suite.checkRuns?.nodes || []) {
        events.push({ ...ref, type: 'check_run', at: run.completedAt || null, actors: [actor], detail: { name: run.name, conclusion: run.conclusion || null, sha: commit.oid } })
      }
    }
  }
  return events
}

/**
 * Errors GitHub placed under each PR of a page, by node index: the whole node, or field -> reason.
 * @param {{index: number, field: string|null, reason: string}[]} unreadable
 * @returns {Map<number, {node: string|null, fields: Record<string, string>}>}
 */
function unreadableByNode(unreadable) {
  const byNode = new Map()
  for (const { index, field, reason } of unreadable) {
    const entry = byNode.get(index) || { node: null, fields: {} }
    // A field the observer has no scope for hides the whole PR: never under-report it.
    if (!field || !UNREADABLE_FIELD_SCOPES[field]) entry.node ??= reason
    else entry.fields[field] ??= reason
    byNode.set(index, entry)
  }
  return byNode
}

/**
 * Normalize one page into `pull_requests` and `events`. A PR GitHub withheld, or answered only in
 * part, becomes an explicit `*_unreadable` gap for the operations it feeds (THREAT_MODEL T1):
 * missing data is never read as "no reviews", "no commits" or "no checks".
 * @param {{pullRequests: {nodes: any[]}, unreadable?: {index: number, field: string|null, reason: string}[]}} page
 * @param {number} pageNumber 1-based
 * @param {(code: string, scope: string, pr?: number, detail?: string) => void} addGap
 * @param {object[]} pull_requests collected PR rows (appended to)
 * @param {object[]} events collected events (appended to)
 */
function observePage(page, pageNumber, addGap, pull_requests, events) {
  const byNode = unreadableByNode(page.unreadable || [])
  page.pullRequests.nodes.forEach((pr, i) => {
    const hit = byNode.get(i)
    const where = `page ${pageNumber}, position ${i + 1}`
    if (!pr || hit?.node) {
      const reason = hit?.node || 'GitHub returned no data for this pull request'
      addGap('pull_request_unreadable', 'pull_request', pr?.number, `${where}: ${reason}; its activity was not observed`)
      return
    }
    const unreadable = Object.entries(hit?.fields || {}).map(([field, reason]) => ({ part: UNREADABLE_FIELD_SCOPES[field], field, reason }))
    for (const u of unreadable) addGap(`${u.part}_unreadable`, u.part, pr.number, `${u.field}: ${u.reason}`)
    pull_requests.push({
      number: pr.number, updated_at: pr.updatedAt, head_sha: pr.headRefOid || null, base: pr.baseRefName || null,
      author: ghActor(pr.author),
      // Present only when GitHub answered part of this PR with errors.
      ...(unreadable.length ? { unreadable: unreadable.map(({ part, reason }) => ({ part, reason })) } : {}),
    })
    events.push(...normalizePR(pr, (code, scope, n) => addGap(code, scope, n)))
  })
}

/**
 * Observe recent PR activity for a repository.
 *
 * Output shape (stable; consumed by report.js and by doctor/onboarding):
 * `{repo, observed_at, pages_fetched, pull_requests[], events[], gaps[], rate_limit}`
 * where each gap is `{code, scope, pr?, operations[], detail?}`. A pull request GitHub answered
 * only in part carries `unreadable: [{part, reason}]` and a `<part>_unreadable` gap; a withheld
 * one is not listed and leaves a `pull_request_unreadable` gap.
 *
 * @param {object} opts
 * @param {string} opts.repo
 * @param {number} [opts.limit]     PRs per page
 * @param {number} [opts.maxPages]  hard cap on pages; more available => `pr_page_limit` gap
 * @param {() => number} [opts.now]
 * @param {Function} [opts.fetchPage] injectable for tests
 */
export async function observeRepo({ repo, limit = DEFAULT_LIMIT, maxPages = DEFAULT_MAX_PAGES, now = Date.now, fetchPage = fetchPullRequestActivityPage }) {
  const gaps = []
  const events = []
  const pull_requests = []
  let rateLimit = null
  let after = null
  let pages = 0

  const addGap = (code, scope, pr, detail) =>
    gaps.push({ code, scope, ...(pr ? { pr } : {}), operations: GAP_OPERATIONS[scope], ...(detail ? { detail } : {}) })

  while (pages < maxPages) {
    let page
    try {
      page = await fetchPage(repo, { limit, after })
    } catch (err) {
      if (pages === 0 && !/rate limit/i.test(err.message)) throw err
      addGap(/rate limit/i.test(err.message) ? 'rate_limited' : 'fetch_failed', /rate limit/i.test(err.message) ? 'rate_limit' : 'pull_requests', null, err.message)
      return finish()
    }
    pages += 1
    rateLimit = page.rateLimit ? { remaining: page.rateLimit.remaining, cost: page.rateLimit.cost, reset_at: page.rateLimit.resetAt } : rateLimit

    observePage(page, pages, addGap, pull_requests, events)

    const more = page.pullRequests.pageInfo.hasNextPage
    after = page.pullRequests.pageInfo.endCursor
    if (!more) return finish()
    if (rateLimit && rateLimit.remaining < rateLimit.cost * 2) {
      addGap('rate_limit_low', 'rate_limit', null, `remaining=${rateLimit.remaining} resets ${rateLimit.reset_at}`)
      return finish()
    }
  }
  addGap('pr_page_limit', 'pull_requests', null, `stopped after ${maxPages} page(s) of ${limit}; older PRs not observed`)
  return finish()

  function finish() {
    return { repo, observed_at: new Date(now()).toISOString(), pages_fetched: pages, pull_requests, events, gaps, rate_limit: rateLimit }
  }
}
