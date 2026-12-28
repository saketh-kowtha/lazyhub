import { getRepo, repoPath, runGh } from './core.js'
import { logger } from '../utils-core.js'
import { BRANCH_PR_FIELDS, branchPushOwner, pickBranchPR } from './branch-pr.js'

/**
 * Request reviewers for a PR.
 * @param repo
 * @param number
 * @param reviewers
 */
export async function requestReviewers(/** @type {any} */ repo, /** @type {any} */ number, /** @type {any} */ reviewers) {
  const args = [
    'pr', 'edit', String(number),
    '--repo', getRepo(repo),
    '--add-reviewer', reviewers.join(','),
  ]
  return runGh(args)
}

/**
 * Remove reviewer requests from a PR.
 * @param repo
 * @param number
 * @param reviewers
 */
export async function removeReviewers(/** @type {any} */ repo, /** @type {any} */ number, /** @type {any} */ reviewers) {
  const args = [
    'pr', 'edit', String(number),
    '--repo', getRepo(repo),
    '--remove-reviewer', reviewers.join(','),
  ]
  return runGh(args)
}

// ─── Branch functions ─────────────────────────────────────────────────────────

/**
 * Encode a git ref name for a REST path: "/" stays a path separator and every
 * other character is encoded per segment (`feat/a b` -> `feat/a%20b`).
 * @param {string} name
 */
export function encodeRefPath(name) {
  return String(name).split('/').map(encodeURIComponent).join('/')
}

const BRANCH_PAGE_SIZE = 100
/** Pages fetched per listing, so a repo with thousands of branches stays bounded (1000 branches). */
export const BRANCH_MAX_PAGES = 10

/**
 * List branches in a repo, following pages until a short page or BRANCH_MAX_PAGES.
 * @param repo
 */
export async function listBranches(/** @type {any} */ repo) {
  const r = getRepo(repo)
  const all = []
  for (let page = 1; page <= BRANCH_MAX_PAGES; page++) {
    const args = [
      'api', `repos/${repoPath(r)}/branches?per_page=${BRANCH_PAGE_SIZE}&page=${page}`,
      '--jq', '[.[] | {name: .name, protected: .protected, commit: {sha: .commit.sha}}]',
    ]
    const rows = await runGh(args)
    if (!Array.isArray(rows)) return page === 1 ? rows : all
    all.push(...rows)
    if (rows.length < BRANCH_PAGE_SIZE) break
  }
  return all
}

const OPEN_PR_HEADS_QUERY = `
  query($owner: String!, $name: String!, $after: String) {
    repository(owner: $owner, name: $name) {
      pullRequests(states: OPEN, first: 100, after: $after) {
        pageInfo { hasNextPage endCursor }
        nodes { headRefName isCrossRepository }
      }
    }
  }
`
/** Safety ceiling on open-PR head pages (5000 open PRs); each page is fetched once. */
export const OPEN_PR_HEADS_MAX_PAGES = 50

/**
 * Head branch names of every open PR, for the Branches pane's "PR" marker.
 * Slim on purpose (#456): no check contexts, bodies, labels or reviewers; the
 * pane shows only whether a PR exists. Follows the cursor to the last page.
 * `truncated` is true when the page ceiling stopped the walk, so the markers may be incomplete.
 * @param repo
 * @returns {Promise<{ heads: string[], truncated: boolean }>}
 */
export async function listOpenPRBranches(/** @type {any} */ repo) {
  const [owner, name] = getRepo(repo).split('/')
  const heads = []
  let after = null
  let truncated = false
  for (let page = 0; page < OPEN_PR_HEADS_MAX_PAGES; page++) {
    const result = await runGh([
      'api', 'graphql',
      '-f', `query=${OPEN_PR_HEADS_QUERY}`,
      '-f', `owner=${owner}`,
      '-f', `name=${name}`,
      ...(after ? ['-f', `after=${after}`] : []),
    ])
    const conn = result?.data?.repository?.pullRequests
    // A fork PR can reuse a branch name that exists here; only same-repo PRs mark a branch.
    for (const node of conn?.nodes || []) if (node?.headRefName && !node.isCrossRepository) heads.push(node.headRefName)
    if (!conn?.pageInfo?.hasNextPage || !conn.pageInfo.endCursor) break
    after = conn.pageInfo.endCursor
    if (page === OPEN_PR_HEADS_MAX_PAGES - 1) truncated = true
  }
  return { heads, truncated }
}

/**
 * Checkout a PR's branch.
 * @param repo
 * @param number
 */
export async function checkoutBranch(/** @type {any} */ repo, /** @type {any} */ number) {
  const args = ['pr', 'checkout', String(number), '--repo', getRepo(repo)]
  return runGh(args)
}

/**
 * Delete a branch.
 * @param repo
 * @param branchName
 */
export async function deleteBranch(/** @type {any} */ repo, /** @type {any} */ branchName) {
  const r = getRepo(repo)
  const args = [
    'api', `repos/${repoPath(r)}/git/refs/heads/${encodeRefPath(branchName)}`,
    '--method', 'DELETE',
  ]
  return runGh(args)
}

// ─── Actions / runs functions ─────────────────────────────────────────────────

/**
 * Get PR state for a given branch head ref.
 *
 * Runs `gh pr list --head <branch>` and maps the first own-repository result to the IPC
 * response shape expected by the nvim statusline.
 *
 * CI status mapping:
 *   SUCCESS          → 'pass'
 *   FAILURE / ERROR  → 'fail'
 *   anything else    → 'pending'
 *   missing          → null
 *
 * @param {string} branch  - head ref name (e.g. 'feat/my-feature')
 * @param {string} [repo]  - optional repo override; falls back to GHUI_REPO
 * @returns {Promise<{prNumber:number|null, prState?:string, ciStatus?:string|null}>}
 */
export async function getPRStateForBranch(branch, repo) {
  if (!branch) return { prNumber: null }

  const args = [
    'pr', 'list',
    '--head', branch,
    '--json', `number,state,statusCheckRollup,${BRANCH_PR_FIELDS}`,
    '--limit', '30', // forks can share the branch name; the own-repository PR may not be first
  ]

  if (repo || process.env.GHUI_REPO) {
    args.push('--repo', getRepo(repo))
  }

  let results
  try {
    results = await runGh(args)
  } catch (err) {
    // If the call fails (e.g. no remote, rate-limit), degrade gracefully.
    logger.error(`getPRStateForBranch: gh pr list failed for ${branch}: ${err.message}`)
    return { prNumber: null }
  }

  // Only a PR whose head is this repository or the branch's push target: a same-named branch in a
  // stranger's fork is not ours (#757). The push owner is looked up only when a fork PR is in play.
  const needsOwner = Array.isArray(results) && results.some(r => r && r.isCrossRepository !== false)
  const pr = pickBranchPR(results, needsOwner ? await branchPushOwner(branch) : null)
  if (!pr) return { prNumber: null }

  // Map statusCheckRollup to ciStatus
  let ciStatus = null
  const rollup = pr.statusCheckRollup
  if (Array.isArray(rollup) && rollup.length > 0) {
    // Rollup is an array of check objects; derive overall status from the worst conclusion
    const conclusions = rollup.map(c => (c.conclusion || c.state || '').toUpperCase())
    if (conclusions.some(c => c === 'FAILURE' || c === 'ERROR' || c === 'TIMED_OUT' || c === 'CANCELLED')) {
      ciStatus = 'fail'
    } else if (conclusions.every(c => c === 'SUCCESS')) {
      ciStatus = 'pass'
    } else {
      ciStatus = 'pending'
    }
  } else if (typeof rollup === 'string') {
    const s = rollup.toUpperCase()
    if (s === 'SUCCESS') ciStatus = 'pass'
    else if (s === 'FAILURE' || s === 'ERROR') ciStatus = 'fail'
    else if (s) ciStatus = 'pending'
  }

  return {
    prNumber: pr.number,
    prState:  pr.state,
    ciStatus,
  }
}

/**
 * Get a single remote branch (returns null if not found).
 * @param repo
 * @param branch
 */
export async function getRemoteBranch(/** @type {any} */ repo, /** @type {any} */ branch) {
  if (!branch) return null
  try {
    const r = getRepo(repo)
    return await runGh(['api', `repos/${repoPath(r)}/branches/${encodeRefPath(branch)}`])
  } catch {
    return null
  }
}

/**
 * Compare two refs: how many commits head is ahead/behind base on GitHub.
 * Returns { ahead_by, behind_by, commits: [{sha, commit:{message}}] } or null.
 * @param repo
 * @param base
 * @param head
 */
export async function compareBranches(/** @type {any} */ repo, /** @type {any} */ base, /** @type {any} */ head) {
  if (!base || !head) return null
  try {
    const r = getRepo(repo)
    return await runGh(['api', `repos/${repoPath(r)}/compare/${encodeRefPath(base)}...${encodeRefPath(head)}`])
  } catch {
    return null
  }
}
