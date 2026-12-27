/**
 * src/ipc/read-model.js — pure helpers behind the read-only IPC methods (#716 P4a, D2/D3).
 *
 * Data in, data out: error mapping, output caps, path checks, and the small shape mappings that the I/O edge
 * (src/ipc/reads.js) and the method files share. Nothing here touches GitHub, the filesystem or the socket.
 */

import { IPC_ERR } from './errors.js'

/** Response caps (D3.4: every response is bounded). */
export const LIMITS = Object.freeze({
  /** pr-diff: patch text of one file, in UTF-8 bytes. A longer patch is cut at a line boundary and flagged. */
  PR_DIFF_MAX_BYTES: 256 * 1024,
  /** run-log-tail: most lines ever returned (D3.4), and the default. */
  RUN_LOG_MAX_LINES: 2000,
  RUN_LOG_DEFAULT_LINES: 200,
  /** run-log-tail: one line longer than this is cut, and the whole tail stays under RUN_LOG_MAX_BYTES. */
  RUN_LOG_LINE_CHARS: 1000,
  RUN_LOG_MAX_BYTES: 256 * 1024,
  PAGE_MAX: 100,
})

/**
 * @param {string} code
 * @param {string} message
 */
const fail = (code, message) => ({ ok: false, error: { code, message } })

/** Fixed, secret-free answer text per gh failure kind (classifyGhFailure `kind`). Never gh's own words. */
const UPSTREAM_TEXT = /** @type {Record<string, string>} */ (Object.freeze({
  offline: 'GitHub is unreachable',
  rate_limit: 'GitHub rate limit reached',
  secondary_limit: 'GitHub rate limit reached',
  sso: 'GitHub access needs SAML authorization',
  scope: 'the gh token lacks a required scope',
  forbidden: 'the gh login cannot read this',
  gh_missing: 'the GitHub CLI is not available',
  gh_too_old: 'the GitHub CLI is too old for this request',
  schema: 'this GitHub host does not support the request',
}))

/**
 * Map a gh failure kind to the uniform IPC error. Pure; the message is chosen here, never taken from gh.
 * @param {string|undefined} kind
 */
export function upstreamError(kind) {
  if (kind === 'repo_not_found' || kind === 'not_found') return fail(IPC_ERR.NOT_FOUND, 'not found, or not visible to the gh login')
  return fail(IPC_ERR.UPSTREAM, (kind && Object.hasOwn(UPSTREAM_TEXT, kind) && UPSTREAM_TEXT[kind]) || 'GitHub request failed')
}

/**
 * A param that passed the schema but failed a semantic check (no id: the dispatcher adds it).
 * @param {string} name
 */
export const badParam = (name) => fail(IPC_ERR.BAD_PARAMS, `invalid param: ${name}`)

/** A review draft made against an older PR head: fixed text, never GitHub's. */
export const staleHeadError = () => fail(IPC_ERR.STALE, 'the PR head changed since the draft was created')

/** The answer when the app has no repository to read from (D3.2: the repo is never client-named). */
export const noRepoError = () => fail(IPC_ERR.NOT_FOUND, 'no repository is open in lazyhub')

/** Review-tool input failures (ReviewToolError codes) are the client's fault; everything else is upstream. */
const REVIEW_INPUT_CODES = new Set(['INVALID_ARGUMENTS', 'INVALID_REPO', 'INVALID_ORG', 'INVALID_NUMBER', 'INVALID_LIMIT', 'INVALID_CURSOR'])

/**
 * @param {{ code?: string, extra?: { kind?: string } } | null | undefined} err a ReviewToolError (or anything thrown)
 */
export function reviewErrorToReply(err) {
  if (err && typeof err.code === 'string' && REVIEW_INPUT_CODES.has(err.code)) return fail(IPC_ERR.BAD_PARAMS, 'invalid parameters')
  if (err && err.code === 'GITHUB_ERROR') return upstreamError(err.extra?.kind)
  if (err && err.code === 'SETUP') return upstreamError('gh_missing')
  return fail(IPC_ERR.UPSTREAM, 'GitHub request failed')
}

/**
 * `{ ok: true, data }`.
 * @param {any} data
 */
export const okData = (data) => ({ ok: true, data })

// ─── Paths (D3.5) ────────────────────────────────────────────────────────────

/**
 * A repo-relative path: no absolute path, no `..` or `.` segment, no backslash, NUL or control char, no empty segment.
 * pr-diff only compares this against GitHub's file list (no local file is opened), so no realpath step applies.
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

// ─── Text caps ───────────────────────────────────────────────────────────────

/**
 * Drop NUL, ESC and the other C0 controls, DEL and C1 (keeps \n, \t and \r): terminal escapes in a log or patch
 * must never reach an editor buffer. Bidi marks are replaced client-side (core/sanitize.lua).
 * @param {string} text
 */
export function stripControls(text) {
  let out = ''
  for (let i = 0; i < text.length; i += 1) {
    const c = text.charCodeAt(i)
    const drop = (c < 0x20 && c !== 0x09 && c !== 0x0a && c !== 0x0d) || (c >= 0x7f && c <= 0x9f)
    if (!drop) out += text[i]
  }
  return out
}

const byteLength = (/** @type {string} */ s) => Buffer.byteLength(s, 'utf8')

/**
 * The last `lines` lines of a log (control characters stripped, long lines cut), within the byte cap. Pure.
 * @param {string} text
 * @param {{ lines?: number, maxLines?: number, lineChars?: number, maxBytes?: number }} [o]
 * @returns {{ lines: string[], totalLines: number, truncated: boolean }}
 */
export function tailLines(text, o = {}) {
  const maxLines = o.maxLines ?? LIMITS.RUN_LOG_MAX_LINES
  const want = Math.min(Math.max(1, o.lines ?? LIMITS.RUN_LOG_DEFAULT_LINES), maxLines)
  const lineChars = o.lineChars ?? LIMITS.RUN_LOG_LINE_CHARS
  const maxBytes = o.maxBytes ?? LIMITS.RUN_LOG_MAX_BYTES
  const all = stripControls(String(text ?? '')).split('\n').map(l => l.replace(/\r$/, ''))
  if (all.length && all[all.length - 1] === '') all.pop()
  const tail = all.slice(-want)
  const picked = tail.map(l => (l.length > lineChars ? l.slice(0, lineChars) : l))
  let truncated = all.length > picked.length || picked.some((l, i) => l !== tail[i])
  // Keep the newest lines that fit the byte budget.
  let used = 0
  let start = picked.length
  while (start > 0 && used + byteLength(picked[start - 1]) + 1 <= maxBytes) {
    start -= 1
    used += byteLength(picked[start]) + 1
  }
  if (start > 0) truncated = true
  return { lines: picked.slice(start), totalLines: all.length, truncated }
}

/**
 * A patch cut to `maxBytes` at a line boundary. Pure.
 * @param {string} patch
 * @param {number} [maxBytes]
 * @returns {{ patch: string, truncated: boolean, bytes: number }}
 */
export function capPatch(patch, maxBytes = LIMITS.PR_DIFF_MAX_BYTES) {
  const clean = stripControls(String(patch ?? ''))
  const bytes = byteLength(clean)
  if (bytes <= maxBytes) return { patch: clean, truncated: false, bytes }
  const out = []
  let used = 0
  for (const line of clean.split('\n')) {
    const n = byteLength(line) + 1
    if (used + n > maxBytes) break
    out.push(line)
    used += n
  }
  return { patch: out.join('\n'), truncated: true, bytes }
}

// ─── Shape mappings ──────────────────────────────────────────────────────────

/**
 * PR list filter from validated params.
 * @param {Record<string, any>} p
 */
export function prListFilter(p) {
  const states = /** @type {Record<string, string[]>} */ ({ open: ['open'], closed: ['closed'], merged: ['merged'], all: ['open', 'closed', 'merged'] })[p.state || 'open']
  return {
    states,
    ...(p.scope && p.scope !== 'all' ? { scope: p.scope } : {}),
    ...(p.author ? { author: p.author } : {}),
    ...(p.sort ? { sort: p.sort } : {}),
    limit: p.limit ?? 30,
    ...(p.cursor ? { after: p.cursor } : {}),
  }
}

/**
 * Issue list filter from validated params.
 * @param {Record<string, any>} p
 */
export function issueListFilter(p) {
  return {
    state: p.state || 'open',
    ...(p.author ? { author: p.author } : {}),
    ...(p.assignee ? { assignee: p.assignee } : {}),
    ...(p.label ? { label: p.label } : {}),
    ...(p.sort ? { sort: p.sort } : {}),
    limit: p.limit ?? 30,
    ...(p.cursor ? { after: p.cursor } : {}),
  }
}

/**
 * A cursor page as the wire shape: `{ items, hasNextPage, nextCursor, totalCount }`.
 * @param {{ items: any[], hasNextPage?: boolean, endCursor?: string|null, totalCount?: number, exactTotal?: boolean }} page
 */
export const pageShape = (page) => ({
  items: page.items,
  hasNextPage: Boolean(page.hasNextPage),
  nextCursor: page.hasNextPage ? page.endCursor ?? null : null,
  totalCount: page.totalCount ?? page.items.length,
  ...(page.exactTotal === undefined ? {} : { exactTotal: page.exactTotal }),
})

/**
 * Notification rows plus the two flags the list carries; gh's partial error text is reduced to a boolean.
 * @param {any[] & { truncated?: boolean, partialError?: string|null }} rows
 */
export const notificationsShape = (rows) => ({
  notifications: Array.from(rows),
  truncated: Boolean(rows.truncated),
  partial: Boolean(rows.partialError),
})

/**
 * Check rows plus the flags; the trailing synthetic "incomplete" row getPRChecks adds is dropped (the flags say it).
 * @param {any[] & { truncated?: boolean, error?: string|null }} rows
 */
export const checksShape = (rows) => ({
  checks: Array.from(rows).filter(c => c?.status !== 'incomplete'),
  truncated: Boolean(rows.truncated),
  partial: Boolean(rows.error),
})
