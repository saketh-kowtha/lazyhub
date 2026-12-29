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
 * Authority: this is the signed-in user's own review, made with their own gh login. APPROVE and
 * REQUEST_CHANGES are review authority, so this module is deliberately not exposed to IPC, MCP,
 * agents or the CLI (see the absence test in pr-review-submit.test.js).
 *
 * It never throws and never touches drafts. The caller clears drafts only after `{ ok: true }`.
 */
import { getRepo, repoPath, runGh } from './core.js'
import { classifyGhFailure, scrub } from './classify.js'

export const REVIEW_EVENTS = ['COMMENT', 'APPROVE', 'REQUEST_CHANGES']
const SIDES = ['LEFT', 'RIGHT']
const SHA_RE = /^[0-9a-f]{7,64}$/i

/**
 * @typedef {{ path: string, line: number, side?: 'LEFT'|'RIGHT', startLine?: number, startSide?: 'LEFT'|'RIGHT', body: string }} ReviewComment
 * @typedef {import('./classify.js').Failure & { unconfirmed?: boolean }} SubmitFailure
 */

/** @param {string} cause */
function invalid(cause) {
  return { ok: false, failure: { kind: 'invalid', tone: 'blocked', cause: scrub(cause), notes: ['Nothing was sent to GitHub.'], fix: null, fixHint: null, subject: {} } }
}

const isLine = n => Number.isInteger(n) && n > 0

/**
 * One inline comment in REST shape, or a string naming the problem.
 * @param {any} c
 * @param {string} at
 * @returns {string | Record<string, any>}
 */
function buildComment(c, at) {
  if (!c || typeof c.path !== 'string' || !c.path) return `${at} has no file path`
  if (typeof c.body !== 'string' || !c.body.trim()) return `${at} is empty`
  if (!isLine(c.line)) return `${at} needs a positive line number`
  const side = c.side ?? 'RIGHT'
  if (!SIDES.includes(side)) return `${at} has an unknown side`
  const out = { path: c.path, body: c.body, line: c.line, side }
  if (c.startLine !== undefined) {
    if (!isLine(c.startLine) || c.startLine >= c.line) return `${at} has a range that does not end below its start`
    const startSide = c.startSide ?? side
    if (!SIDES.includes(startSide)) return `${at} has an unknown start side`
    out.start_line = c.startLine
    out.start_side = startSide
  }
  return out
}

/**
 * Check the input and build the REST payload. Returns a string on a problem.
 * @param {Record<string, any>} review
 * @returns {string | { payload: object }}
 */
function buildPayload(review) {
  const { event, body, commitId, comments } = review
  if (!REVIEW_EVENTS.includes(event)) return `Unknown review event "${scrub(String(event)).slice(0, 40)}"`
  if (typeof commitId !== 'string' || !SHA_RE.test(commitId)) return 'A commit SHA is required so the comments anchor to the commit you reviewed'
  if (body !== undefined && typeof body !== 'string') return 'The review summary must be text'
  if (comments !== undefined && !Array.isArray(comments)) return 'Comments must be a list'
  const inline = []
  for (const [i, c] of (comments ?? []).entries()) {
    const out = buildComment(c, `Comment ${i + 1}`)
    if (typeof out === 'string') return out
    inline.push(out)
  }
  const summary = body ?? ''
  if (event !== 'APPROVE' && !summary.trim() && !inline.length) return 'A review needs a summary or at least one comment'
  return { payload: { commit_id: commitId, event, body: summary, comments: inline } }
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
 * Submit one review. Never throws: a failure comes back classified, with no draft touched.
 *
 * @param {string} repo
 * @param {number} number
 * @param {{ event: 'COMMENT'|'APPROVE'|'REQUEST_CHANGES', body?: string, commitId: string, comments?: ReviewComment[] }} review
 * @returns {Promise<{ ok: true, id: number|null } | { ok: false, failure: SubmitFailure }>}
 */
export async function submitReview(repo, number, review) {
  const built = buildPayload(review || {})
  if (typeof built === 'string') return invalid(built)
  if (!Number.isInteger(Number(number)) || Number(number) <= 0) return invalid('Pull request number is not valid')
  try {
    const result = await runGh([
      'api', `repos/${repoPath(getRepo(repo))}/pulls/${encodeURIComponent(number)}/reviews`,
      '--method', 'POST',
      '--input', '-',
    ], { stdin: JSON.stringify(built.payload) })
    return { ok: true, id: Number.isInteger(result?.id) ? result.id : null }
  } catch (err) {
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
    // A lost connection or a server error can arrive after GitHub accepted the review.
    const unconfirmed = failure.kind === 'offline' || failure.kind === 'unknown'
    return { ok: false, failure: unconfirmed ? { ...failure, unconfirmed: true } : failure }
  }
}
