/**
 * Declared writes for the Issues list (V2a, #597).
 * Close patches the row's state in the cached page at once (rolled back on failure); the view then
 * re-reads that one issue (`getIssueRow`, one call) to reconcile it. Create and the label/assignee
 * edit invalidate nothing themselves: the view re-reads the one issue it touched. No list refetch.
 * The issue DETAIL view's comment writes (below) declare the issue's reads and the issue lists.
 */

import { defineMutation, runMutation } from './core.js'
import { identityKey } from '../queryClient.js'
import { closeIssue, createIssue, editIssueMembers, addIssueComment, editIssueComment, deleteIssueComment } from '../../executor.js'

/**
 * @param {string} repo
 * @param {unknown[]} listKey  the key `useGh(listIssuesPage, [repo, {...}])` reads under
 */
export function closeIssueMutation(repo, listKey) {
  return defineMutation({
    name: 'issues.close',
    run: (/** @type {number} */ number) => closeIssue(repo, number),
    label: number => `Closing #${number}`,
    success: (_r, number) => `Closed #${number}`,
    optimistic: number => [{
      key: listKey,
      update: (/** @type {any} */ prev) => (prev && Array.isArray(prev.items)
        ? { ...prev, items: prev.items.map((/** @type {any} */ i) => (i.number === number ? { ...i, state: 'CLOSED' } : i)) }
        : prev),
    }],
    invalidates: () => [],
  })
}

/** @param {string} repo */
export function createIssueMutation(repo) {
  return defineMutation({
    name: 'issues.create',
    run: (/** @type {{ title: string, body?: string }} */ values) => createIssue(repo, /** @type {any} */ ({ title: values.title, body: values.body })),
    label: 'Creating issue',
    success: 'Issue created',
    invalidates: () => [],
  })
}

const editMembersMutation = defineMutation({
  name: 'issues.editMembers',
  run: (repo, number, kind, change) => editIssueMembers(repo, number, kind, change),
  invalidates: () => [],
})

/**
 * Add/remove labels or assignees on one issue. The caller re-reads that issue itself.
 * @param {string} repo
 * @param {number} number
 * @param {'labels' | 'assignees'} kind
 * @param {{ add: string[], remove: string[] }} change
 */
export function editIssueMembersDeclared(repo, number, kind, change) {
  return runMutation(editMembersMutation, [repo, number, kind, change])
}

// ─── Issue detail (R3 #481, lane V2b of #597) ─────────────────────────────────

/** Query functions (by name) whose deps start with `(repo, issueNumber)`. */
export const ISSUE_ENTITY_READS = Object.freeze(['getIssueHeader', 'listIssueTimelinePage', 'getIssue', 'getIssueRow'])
/** Query functions that list a repository's issues (deps start with `repo`). */
export const ISSUE_LIST_READS = Object.freeze(['listIssuesPage', 'listIssues'])

/**
 * Key prefixes for every read a comment on issue `number` can change: its header and timeline, and
 * the issue lists (comment counts, update order). Without a repository, everything for this account.
 * @param {string | null | undefined} repo
 * @param {number | string} number
 */
export function issueReadKeys(repo, number) {
  const r = repo || process.env.GHUI_REPO
  if (!r) return [identityKey()]
  const forms = typeof number === 'number' ? [number, String(number)] : /^\d+$/.test(String(number)) ? [number, Number(number)] : [number]
  const keys = []
  for (const fn of ISSUE_ENTITY_READS) for (const n of forms) keys.push(identityKey(r, fn, r, n))
  return [...keys, ...ISSUE_LIST_READS.map(fn => identityKey(r, fn))]
}

/**
 * @param {string} name
 * @param {(...args: any[]) => Promise<any>} run
 */
function declareIssueComment(name, run) {
  const spec = defineMutation({ name, run, invalidates: (_r, [repo, number]) => issueReadKeys(repo, number), invalidateOnError: true })
  return (/** @type {any[]} */ ...args) => runMutation(spec, args)
}

/** `(repo, number, body)` */
export const addIssueCommentDeclared = declareIssueComment('issues.comment', (...args) => /** @type {Function} */ (addIssueComment)(...args))
/** `(repo, number, commentId, body)`: the issue number says which reads the edit changes. */
export const editIssueCommentDeclared = declareIssueComment('issues.editComment', (repo, _number, commentId, body) => editIssueComment(repo, commentId, body))
/** `(repo, number, commentId)` */
export const deleteIssueCommentDeclared = declareIssueComment('issues.deleteComment', (repo, _number, commentId) => deleteIssueComment(repo, commentId))
