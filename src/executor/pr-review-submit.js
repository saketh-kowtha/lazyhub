// @ts-nocheck
/**
 * src/executor/pr-review-submit.js — submit one GitHub review with inline comments (#803).
 *
 * `POST repos/{o}/{r}/pulls/{n}/reviews` with the reviewer's drafts, in one call. The JSON payload
 * goes through stdin (`--input -`), never argv: draft bodies are user text, can be large, and must
 * not show up in a process list. The call is classified a write by classifyGh(), so runGh() audits
 * it first, never caches, retries or routes it through the daemon, and blocks it when the audit
 * log is unavailable.
 *
 * Authority: this is the signed-in user's own review, made with their own gh login, from a user
 * action in the TUI. It adds no agent authority and is not referenced by any agent surface (see the
 * absence test). The IPC `review-submit` method is a separate, opt-in, gated path (T7); the two share
 * one validator and payload builder in review-payload.js.
 *
 * It never throws and never touches drafts. The caller clears drafts only after `{ ok: true }`.
 */
import { getRepo, repoPath, runGh } from './core.js'
import { classifyGhFailure, scrub } from './classify.js'
import { reviewPayload, reviewProblem } from './review-payload.js'

export { REVIEW_EVENTS } from './review-payload.js'

/**
 * @typedef {{ path: string, line: number, side?: 'LEFT'|'RIGHT', startLine?: number, startSide?: 'LEFT'|'RIGHT', body: string }} ReviewComment
 * @typedef {import('./classify.js').Failure & { unconfirmed?: boolean }} SubmitFailure
 */

const PROBLEM_TEXT = {
  event: 'The review event must be COMMENT, APPROVE or REQUEST_CHANGES',
  headSha: 'A full commit SHA is required so the comments anchor to the commit you reviewed',
  body: 'A review needs a summary (within the size limit) or at least one comment',
  comments: 'Too many comments in one review',
  'comments.path': 'A comment has a file path that is not inside the repository',
  'comments.line': 'A comment needs a positive line number',
  'comments.side': 'A comment has an unknown side',
  'comments.startLine': 'A comment has a range that does not end below its start',
  'comments.startSide': 'A comment has an unknown start side',
  'comments.body': 'A comment is empty or too long',
}

/**
 * @param {'invalid'|'blocked'} kind
 * @param {string} cause
 */
function refused(kind, cause) {
  return { ok: false, failure: { kind, tone: 'blocked', cause: scrub(cause), notes: ['Nothing was sent to GitHub.'], fix: null, fixHint: null, subject: {} } }
}

/**
 * GitHub's own validation message for a 422, with URLs, tokens and control characters removed.
 * @param {any} err
 */
function validationMessage(err) {
  const lines = String(err?.stderr || err?.message || '')
    .split('\n')
    .map(l => scrub(l).replace(/^gh:\s*/i, '').replace(/\s*\(HTTP 422\)\s*$/i, '').trim())
    .filter(l => l && !/https?:\/\//i.test(l))
  return lines.join('; ').slice(0, 300)
}

/**
 * True for errors raised by runGh() before gh was spawned: the review definitely was not sent.
 * @param {any} err
 */
function notSent(err) {
  return /^(Write blocked|Operation is not an allowlisted)/.test(String(err?.message || ''))
}

/**
 * Submit one review. Never throws: a failure comes back classified, with no draft touched.
 *
 * @param {string} repo
 * @param {number} number
 * @param {{ event: 'COMMENT'|'APPROVE'|'REQUEST_CHANGES', body?: string, commitId: string, comments?: ReviewComment[] }} review
 * @returns {Promise<{ ok: true, id: number|null } | { ok: false, failure: SubmitFailure }>}
 */
export async function submitReview(repo, number, review) {
  const { event, body, commitId, comments } = review || {}
  if (typeof commitId !== 'string' || !commitId) return refused('invalid', PROBLEM_TEXT.headSha)
  const input = { event, headSha: commitId, body, comments }
  const problem = reviewProblem(input)
  if (problem) return refused('invalid', PROBLEM_TEXT[problem] || 'The review is not valid')
  if (!Number.isInteger(number) || number <= 0) return refused('invalid', 'Pull request number is not valid')
  let endpoint
  try {
    endpoint = `repos/${repoPath(getRepo(repo))}/pulls/${number}/reviews`
  } catch {
    return refused('invalid', 'The repository is not valid')
  }
  try {
    const result = await runGh(['api', endpoint, '--method', 'POST', '--input', '-'], { stdin: JSON.stringify(reviewPayload(input)) })
    return { ok: true, id: Number.isInteger(result?.id) ? result.id : null }
  } catch (err) {
    if (notSent(err)) return refused('blocked', err?.message?.startsWith('Write blocked') ? 'Write blocked: the audit log is unavailable' : 'This operation is not allowed')
    const text = `${err?.message || ''}\n${err?.stderr || ''}`
    if (/HTTP 422\b/.test(text)) {
      const why = validationMessage(err)
      return { ok: false, failure: {
        kind: 'validation', tone: 'blocked',
        cause: scrub(`GitHub rejected the review${why ? `: ${why}` : ''}`),
        notes: ['Nothing was posted and your drafts are kept. A line may no longer be part of the diff; reload, fix that draft, and submit again.'],
        fix: null, fixHint: null, subject: {},
      } }
    }
    const failure = classifyGhFailure(err)
    // The classifier's forbidden text is about reading; this is a write.
    if (failure.kind === 'forbidden') failure.cause = 'Your gh login cannot write here, or cannot approve this pull request.'
    // A lost connection or a server error can arrive after GitHub accepted the review.
    const unconfirmed = failure.kind === 'offline' || failure.kind === 'unknown'
    return { ok: false, failure: unconfirmed ? { ...failure, unconfirmed: true } : failure }
  }
}
