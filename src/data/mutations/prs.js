/**
 * Declared writes for pull requests (R3 #481, lane V2b of #597).
 *
 * Every PR write a view makes goes through one of these wrappers instead of the executor function.
 * Each declares the reads it can change, so a finished write marks exactly those stale and the
 * mounted views showing them revalidate in the background (no "remember to refetch" in a pane):
 *   - a write to PR #n: the reads about PR #n (detail, checks, conversation, review comments, story,
 *     collisions, preview, row) and the repository's PR lists (list pages, Focus tabs, the branches
 *     view's open-PR column);
 *   - merging: the whole repository (a merge can delete the head branch, close linked issues and start
 *     runs on the base branch), which is what every undeclared write already did.
 * Nothing else is touched: branches, runs, issues, labels, collaborators, repository info and branch
 * protection stay fresh. The head-SHA keyed diff reads are immutable and never invalidated.
 *
 * No write here has a snapshot optimistic patch, so a failure (whose remote outcome may be ambiguous) also
 * invalidates the declared reads (`invalidateOnError`), as the repo-wide fallback did. The viewed mark
 * (`setFileViewedDeclared`) patches and reverts its own file in the cache.
 */

import { defineMutation, runMutation } from './core.js'
import { identityKey, queryClient, keyString } from '../queryClient.js'
import {
  mergePR, closePR, markPRReady, convertPRToDraft, editPRBase, reviewPR,
  enableAutoMerge, disableAutoMerge, editPRMembers, createPR,
  addPRComment, addPRLineComment, replyToComment, editPRComment, deletePRComment, resolveThread,
  rerunCheckRun, markFileAsViewed, unmarkFileAsViewed,
} from '../../executor.js'
import { prViewedKey, withViewedState, persistViewed } from '../prViewed.js'

/**
 * Query functions (by name, as `useGh` keys them) whose deps start with `(repo, prNumber)`.
 * `src/data/mutations/declared-writes.test.js` fails when a view reads PR data under a name missing here.
 */
export const PR_ENTITY_READS = Object.freeze([
  'getPR', 'getPRRow', 'getPRPreview', 'getPRChecks',
  'listPRTimelinePage', 'listPRCommentsPage', 'listPRFilesPage', 'getReviewDelta', 'getCollisionScan',
  'loadPRViewed',
])

/** Head-SHA keyed reads: fixed for their key, never invalidated by a write. */
export const PR_IMMUTABLE_READS = Object.freeze(['listPRDiffFiles', 'listPRDiffFilesAfter', 'getPRDiffPatch'])

/** Query functions that list a repository's pull requests (deps start with `repo`). */
export const PR_LIST_READS = Object.freeze(['listPRsPage', 'listPRs', 'listOpenPRBranches'])

/**
 * The repository a write targets, as the read keys spell it (the session default when omitted).
 * @param {string | null | undefined} repo
 */
const repoPart = repo => repo || process.env.GHUI_REPO || null

/**
 * The PR number as reads may carry it (a number from a list row, a string from a deep link).
 * @param {number | string} number
 */
function numberForms(number) {
  const forms = new Set([number])
  if (typeof number === 'number') forms.add(String(number))
  else if (/^\d+$/.test(String(number))) forms.add(Number(number))
  return [...forms]
}

/**
 * Key prefixes for the repository's PR lists.
 * @param {string | null | undefined} repo
 */
export function prListKeys(repo) {
  const r = repoPart(repo)
  if (!r) return [identityKey()]
  return PR_LIST_READS.map(fn => identityKey(r, fn))
}

/**
 * Key prefixes for every read a write to PR `number` can change: its own reads and the PR lists.
 * Without a repository the write cannot be attributed, so everything for this account is invalidated.
 * @param {string | null | undefined} repo
 * @param {number | string} number
 */
export function prReadKeys(repo, number) {
  const r = repoPart(repo)
  if (!r) return [identityKey()]
  const keys = []
  for (const fn of PR_ENTITY_READS) for (const n of numberForms(number)) keys.push(identityKey(r, fn, r, n))
  return [...keys, ...prListKeys(r)]
}

/**
 * Key prefix for everything cached for a repository (a merge).
 * @param {string | null | undefined} repo
 */
export function repoKeys(repo) {
  const r = repoPart(repo)
  return [r ? identityKey(r) : identityKey()]
}

/**
 * Declare a write and return a function with the same arguments that runs it.
 * @param {string} name
 * @param {(...args: any[]) => Promise<any>} run
 * @param {(...args: any[]) => unknown[][]} keys  the declared prefixes, from the call's arguments
 */
function declare(name, run, keys) {
  const spec = defineMutation({ name, run, invalidates: (_result, args) => keys(...args), invalidateOnError: true })
  return (/** @type {any[]} */ ...args) => runMutation(spec, args)
}

const onePR = (/** @type {string} */ repo, /** @type {number} */ number) => prReadKeys(repo, number)

/** `(repo, number, strategy, commitMessage, options)`, as `mergePR`. Invalidates the repository. */
export const mergePRDeclared = declare('prs.merge', (...args) => /** @type {Function} */ (mergePR)(...args), repo => repoKeys(repo))
/** `(repo, number)` */
export const closePRDeclared = declare('prs.close', (...args) => /** @type {Function} */ (closePR)(...args), onePR)
/** `(repo, number)` */
export const markPRReadyDeclared = declare('prs.ready', (...args) => /** @type {Function} */ (markPRReady)(...args), onePR)
/** `(repo, number)` */
export const convertPRToDraftDeclared = declare('prs.draft', (...args) => /** @type {Function} */ (convertPRToDraft)(...args), onePR)
/** `(repo, number, newBase)` */
export const editPRBaseDeclared = declare('prs.editBase', (...args) => /** @type {Function} */ (editPRBase)(...args), onePR)
/** `(repo, number, event, body)` */
export const reviewPRDeclared = declare('prs.review', (...args) => /** @type {Function} */ (reviewPR)(...args), onePR)
/** `(repo, number, mergeMethod)` */
export const enableAutoMergeDeclared = declare('prs.autoMerge.enable', (...args) => /** @type {Function} */ (enableAutoMerge)(...args), onePR)
/** `(repo, number)` */
export const disableAutoMergeDeclared = declare('prs.autoMerge.disable', (...args) => /** @type {Function} */ (disableAutoMerge)(...args), onePR)
/** `(repo, number, kind, { add, remove })`: labels, assignees or reviewers in one edit. */
export const editPRMembersDeclared = declare('prs.editMembers', (...args) => /** @type {Function} */ (editPRMembers)(...args), onePR)
/** `(repo, values)`, as `createPR`. A new PR appears in the lists; no existing PR changes. */
export const createPRDeclared = declare('prs.create', (...args) => /** @type {Function} */ (createPR)(...args), repo => prListKeys(repo))

/** `(repo, number, body)`: a conversation comment. */
export const addPRCommentDeclared = declare('prs.comment', (...args) => /** @type {Function} */ (addPRComment)(...args), onePR)
/** `(repo, number, { body, path, line, side, commitId })`: a review comment on a diff line. */
export const addPRLineCommentDeclared = declare('prs.lineComment', (...args) => /** @type {Function} */ (addPRLineComment)(...args), onePR)
/** `(repo, number, rootCommentId, body)` */
export const replyToCommentDeclared = declare('prs.reply', (...args) => /** @type {Function} */ (replyToComment)(...args), onePR)
/** `(repo, number, commentId, body)`: the PR number says which reads the edit changes. */
export const editPRCommentDeclared = declare('prs.editComment', (repo, _number, commentId, body) => editPRComment(repo, commentId, body), onePR)
/** `(repo, number, commentId)` */
export const deletePRCommentDeclared = declare('prs.deleteComment', (repo, _number, commentId) => deletePRComment(repo, commentId), onePR)
/** `(repo, number, threadId)`: `resolveThread` itself names no repository (it would invalidate every one). */
export const resolveThreadDeclared = declare('prs.resolveThread', (_repo, _number, threadId) => resolveThread(threadId), onePR)

/** `(repo, number, checkRunId)`: a check re-run changes the PR's checks and the repository's run list. */
export const rerunCheckRunDeclared = declare(
  'prs.rerunCheck',
  (repo, _number, checkRunId) => rerunCheckRun(repo, checkRunId),
  (repo, number) => [...prReadKeys(repo, number), ...(repoPart(repo) ? [identityKey(repoPart(repo), 'listRuns')] : [])],
)

/** A viewed write that GitHub, the audit or the network refused; `failure` is the classified, scrubbed reason. */
export class ViewedWriteError extends Error {
  /** @param {{ cause?: string }} failure */
  constructor(failure) {
    super(failure?.cause || 'Could not update the viewed mark')
    this.name = 'ViewedWriteError'
    this.failure = failure
  }
}

const setViewedMutation = defineMutation({
  name: 'prs.setViewed',
  // A private, per-user mark (#795): through the typed executor only (audited, blocked when the audit is down).
  run: async (_repo, _number, pullRequestId, path, viewed) => {
    const result = await (viewed ? markFileAsViewed : unmarkFileAsViewed)(pullRequestId, path)
    if ('failure' in result) throw new ViewedWriteError(result.failure)
    return result
  },
  // No snapshot patch here (core.js would undo a whole-object snapshot, which a concurrent toggle of another
  // file replaces): `setFileViewedDeclared` patches and reverts per path. A failure re-reads the marks (the
  // remote outcome may be ambiguous); a success never does, since a re-read is up to 30 pages per press.
  invalidates: (result, [repo, number]) => (result ? [] : [prViewedKey(repo, number)]),
  invalidateOnError: true,
})

/**
 * Tick or clear the Viewed box of one file. The mark shows at once; if the write fails only this file's
 * mark goes back to what it was, so other toggles in flight keep theirs.
 * @param {string} repo
 * @param {number} number
 * @param {string} pullRequestId
 * @param {string} path
 * @param {boolean} viewed
 * @param {{ pullRequestId: string|null, states: Array<[string, string]> }|null} [shown] the marks on screen (a
 *   disk seed the memory cache may not hold yet), so the patch has something to land on
 */
export async function setFileViewedDeclared(repo, number, pullRequestId, path, viewed, shown = null) {
  const key = prViewedKey(repo, number)
  if (shown) queryClient.setQueryData(key, shown, { timestamp: 0, ifAbsent: true })
  const before = new Map(queryClient.getQueryData(key)?.states || []).get(path) ?? 'UNVIEWED'
  queryClient.updateQueryData(key, prev => withViewedState(prev, path, viewed ? 'VIEWED' : 'UNVIEWED'))
  try {
    const result = await runMutation(setViewedMutation, [repo, number, pullRequestId, path, viewed])
    // The cache already holds the confirmed mark: keep the disk copy in step. A read that started before this
    // write could land with the old state, so only then (rare: first load, `r`) drop it and read once more.
    persistViewed(repo, number, queryClient.getQueryData(key))
    if (queryClient.isInflight(keyString(key))) queryClient.invalidate(key)
    return result
  } catch (err) {
    queryClient.updateQueryData(key, prev => withViewedState(prev, path, before))
    throw err
  }
}
