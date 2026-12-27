/**
 * src/ipc/write-model.js — pure helpers behind the write IPC methods (#716 P4b, D2/D3).
 *
 * Data in, data out: semantic checks on already-schema-valid params, text cleaning, and the exact JSON that is sent
 * to GitHub. No I/O; the gh calls live in src/ipc/writes.js.
 */

import { isRepoRelativePath } from './read-model.js'

/** Caps (D3.4). The comment cap is the lane's 100, above the decision doc's 50. */
export const WRITE_LIMITS = Object.freeze({
  BODY_MAX: 65536,
  COMMENTS_MAX: 100,
  REVIEWERS_MAX: 15,
  LOGIN_MAX: 39,
})

/** GitHub login: letters, digits, hyphen. Must not start with '-' (it would read as a gh flag). */
/** A 40-hex object id (what `headSha` must be). */
export const SHA_PATTERN = '^[0-9a-f]{40}$'

export const LOGIN_PATTERN = '^[A-Za-z0-9][A-Za-z0-9-]*$'

/**
 * Drop NUL, every C0 control except \n and \t, DEL and C1. Defense in depth: the schema already rejects them.
 * @param {string} text
 */
export function cleanText(text) {
  let out = ''
  for (let i = 0; i < text.length; i += 1) {
    const c = text.charCodeAt(i)
    const drop = (c < 0x20 && c !== 0x09 && c !== 0x0a) || (c >= 0x7f && c <= 0x9f)
    if (!drop) out += text[i]
  }
  return out
}

/**
 * Semantic checks a flat schema cannot express. Returns the first offending param name, or null.
 * @param {{ event: string, body?: string, comments?: Array<{ path: string, line: number, startLine?: number, body: string }> }} p
 * @returns {string|null}
 */
export function reviewProblem(p) {
  const comments = p.comments ?? []
  for (const c of comments) {
    if (!isRepoRelativePath(c.path)) return 'comments.path'
    if (c.startLine !== undefined && c.startLine >= c.line) return 'comments.startLine'
    if (c.body.trim() === '') return 'comments.body'
  }
  const hasBody = (p.body ?? '').trim() !== ''
  // GitHub refuses an empty COMMENT or REQUEST_CHANGES review; fail here with a fixed message instead.
  if (p.event !== 'APPROVE' && !hasBody && comments.length === 0) return 'body'
  return null
}

/**
 * The JSON body of POST /repos/{o}/{r}/pulls/{n}/reviews. Only whitelisted fields are ever built.
 * @param {{ event: string, headSha?: string, body?: string, comments?: Array<{ path: string, line: number, side: string, startLine?: number, body: string }> }} p
 */
export function reviewPayload(p) {
  return {
    event: p.event,
    ...(p.headSha ? { commit_id: p.headSha } : {}),
    ...(p.body ? { body: cleanText(p.body) } : {}),
    comments: (p.comments ?? []).map(c => ({
      path: c.path,
      line: c.line,
      side: c.side,
      ...(c.startLine !== undefined ? { start_line: c.startLine, start_side: c.side } : {}),
      body: cleanText(c.body),
    })),
  }
}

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
