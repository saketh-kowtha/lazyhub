/**
 * src/ipc/write-model.js — pure helpers behind the write IPC methods (#716 P4b, D2/D3).
 *
 * Data in, data out: semantic checks on already-schema-valid params, text cleaning, and the exact JSON that is sent
 * to GitHub. No I/O; the gh calls live in src/ipc/writes.js.
 */

import { REVIEW_LIMITS, cleanText, reviewPayload, reviewProblem } from '../executor/review-payload.js'

// The review validator and payload builder are shared with the TUI submit path (src/executor/review-payload.js).
export { cleanText, reviewPayload, reviewProblem }

/** Caps (D3.4). The comment cap is the lane's 100, above the decision doc's 50. */
export const WRITE_LIMITS = Object.freeze({
  BODY_MAX: REVIEW_LIMITS.BODY_MAX,
  COMMENTS_MAX: REVIEW_LIMITS.COMMENTS_MAX,
  REVIEWERS_MAX: 15,
  LOGIN_MAX: 39,
})

/** GitHub login: letters, digits, hyphen. Must not start with '-' (it would read as a gh flag). */
/** A 40-hex object id (what `headSha` must be). */
export const SHA_PATTERN = '^[0-9a-f]{40}$'

export const LOGIN_PATTERN = '^[A-Za-z0-9][A-Za-z0-9-]*$'

/**
 * Reviewer logins, deduplicated case-insensitively in first-seen order.
 * @param {string[]} logins
 */
export function uniqueLogins(logins) {
  const seen = new Set()
  return logins.filter(l => {
    const k = l.toLowerCase()
    if (seen.has(k)) return false
    seen.add(k)
    return true
  })
}
