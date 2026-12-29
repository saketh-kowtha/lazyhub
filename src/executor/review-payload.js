// @ts-nocheck
/**
 * src/executor/review-payload.js — the one validator and payload builder for a GitHub review write.
 *
 * Shared by the TUI submit path (pr-review-submit.js) and the IPC `review-submit` method
 * (src/ipc/write-model.js), so both apply the same caps, path rules and text cleaning. Pure: no I/O.
 */

/** Caps (D3.4). The comment cap is the lane's 100, above the decision doc's 50. */
export const REVIEW_LIMITS = Object.freeze({ BODY_MAX: 65536, COMMENTS_MAX: 100 })

export const REVIEW_EVENTS = ['COMMENT', 'APPROVE', 'REQUEST_CHANGES']
const SIDES = ['LEFT', 'RIGHT']
const SHA_RE = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/

/**
 * A path inside the repository as GitHub lists it: no absolute, drive, backslash, control or dot segments.
 * @param {unknown} path
 */
export function isRepoRelativePath(path) {
  if (typeof path !== 'string' || path.length === 0 || path.length > 1024) return false
  if (path.startsWith('/') || path.includes('\\') || /^[A-Za-z]:/.test(path)) return false
  for (let i = 0; i < path.length; i += 1) {
    const c = path.charCodeAt(i)
    if (c < 0x20 || c === 0x7f) return false
  }
  return path.split('/').every(seg => seg !== '' && seg !== '.' && seg !== '..')
}

/**
 * Drop NUL, every C0 control except \n and \t, DEL and C1.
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

const isLine = n => Number.isInteger(n) && n > 0

/**
 * @param {any} c one inline comment
 * @returns {string|null}
 */
function commentProblem(c) {
  if (!c || !isRepoRelativePath(c.path)) return 'comments.path'
  if (!isLine(c.line)) return 'comments.line'
  const side = c.side ?? 'RIGHT'
  if (!SIDES.includes(side)) return 'comments.side'
  if (c.startLine !== undefined) {
    if (!isLine(c.startLine)) return 'comments.startLine'
    const startSide = c.startSide ?? side
    if (!SIDES.includes(startSide)) return 'comments.startSide'
    // Across sides (LEFT 30 -> RIGHT 28) line numbers belong to different files, so only same-side ranges order.
    if (startSide === side && c.startLine >= c.line) return 'comments.startLine'
  }
  if (typeof c.body !== 'string' || c.body.trim() === '' || c.body.length > REVIEW_LIMITS.BODY_MAX) return 'comments.body'
  return null
}

/**
 * Semantic checks. Returns the first offending field name, or null.
 * @param {Record<string, any>} p { event, headSha?, body?, comments? }
 * @returns {string|null}
 */
export function reviewProblem(p) {
  if (!REVIEW_EVENTS.includes(p.event)) return 'event'
  if (p.headSha !== undefined && (typeof p.headSha !== 'string' || !SHA_RE.test(p.headSha))) return 'headSha'
  if (p.body !== undefined && (typeof p.body !== 'string' || p.body.length > REVIEW_LIMITS.BODY_MAX)) return 'body'
  if (p.comments !== undefined && (!Array.isArray(p.comments) || p.comments.length > REVIEW_LIMITS.COMMENTS_MAX)) return 'comments'
  const comments = p.comments ?? []
  for (const c of comments) {
    const bad = commentProblem(c)
    if (bad) return bad
  }
  const hasBody = (p.body ?? '').trim() !== ''
  // GitHub refuses an empty COMMENT or REQUEST_CHANGES review; fail here with a fixed message instead.
  if (p.event !== 'APPROVE' && !hasBody && comments.length === 0) return 'body'
  return null
}

/**
 * The JSON body of POST /repos/{o}/{r}/pulls/{n}/reviews. Only whitelisted fields are ever built.
 * @param {Record<string, any>} p
 */
export function reviewPayload(p) {
  return {
    event: p.event,
    ...(p.headSha ? { commit_id: p.headSha } : {}),
    ...(p.body ? { body: cleanText(p.body) } : {}),
    comments: (p.comments ?? []).map(c => {
      const side = c.side ?? 'RIGHT'
      return {
        path: c.path,
        line: c.line,
        side,
        ...(c.startLine !== undefined ? { start_line: c.startLine, start_side: c.startSide ?? side } : {}),
        body: cleanText(c.body),
      }
    }),
  }
}
