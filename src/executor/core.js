/**
 * executor.js — the ONLY place the `gh` CLI is invoked in lazyhub.
 *
 * `runGh(args, opts)` is the single chokepoint: every exported function routes
 * through it. That gives one place to mock in tests, one place to type errors
 * (GhError), and one place to instrument (timeout, future retry/observability).
 */

import { execa } from 'execa'
import { GhError } from './gh-error.js'
import { recordDuration } from '../perf.js'
import { invalidateRepoCache } from '../cache.js'
import { notifyWrite } from '../data/invalidation.js'
import { DAEMON_RETRY_AFTER_MS, clearDaemonFallback, daemonReadsSuspended, noteDaemonFallback } from '../daemon/fallback.js'
import { requestDaemon } from '../daemon/lifecycle.js'
import { classifyGh, toTypedRead } from '../daemon/protocol.js'
import { hashArgs, writeAuditEntry } from '../daemon/audit.js'
import { randomUUID } from 'crypto'
import { availableParallelism } from 'os'

// Re-exported so `import { GhError } from './executor.js'` keeps working.
export { GhError }

// ─── runGh() — the gh chokepoint ──────────────────────────────────────────────

/** Default per-call timeout for the gh CLI (ms). Override via opts.timeout. */
const GH_TIMEOUT = 30_000
const GH_HISTORY_LIMIT = 20
/** @type {any[]} */
const ghCallHistory = []

function pushGhCall(/** @type {any} */ entry) {
  ghCallHistory.push({
    args: Array.isArray(entry.args) ? entry.args.map((/** @type {any} */ arg) => String(arg)) : [],
    durationMs: Math.max(0, Math.round(entry.durationMs || 0)),
    exitCode: Number.isInteger(entry.exitCode) ? entry.exitCode : 1,
    ...(entry.error ? { error: String(entry.error).slice(0, 240) } : {}),
  })
  if (ghCallHistory.length > GH_HISTORY_LIMIT) {
    ghCallHistory.splice(0, ghCallHistory.length - GH_HISTORY_LIMIT)
  }
}

/**
 * Args safe to attach to a refusal error (token-length runs redacted).
 *
 * @param {unknown} args
 */
function redactArgs(args) {
  return Array.isArray(args)
    ? args.map(arg => typeof arg === 'string' ? arg.replace(/[a-zA-Z0-9_-]{40,}/g, '[REDACTED]') : arg)
    : []
}

function ghOpName(/** @type {any} */ args) {
  return args.slice(0, 2).join(' ') || 'gh'
}

function repoFromArgs(/** @type {any} */ args) {
  const repoIndex = args.indexOf('--repo')
  if (repoIndex >= 0 && args[repoIndex + 1]) return args[repoIndex + 1]
  const apiPath = args[0] === 'api' ? args[1] : null
  const match = typeof apiPath === 'string' ? apiPath.match(/^repos\/([^/]+\/[^/]+)/) : null
  return match?.[1] || null
}

/**
 * Return a sanitized copy of the recent gh CLI call history.
 * @returns {{args:string[],durationMs:number,exitCode:number,error?:string}[]}
 */
export function getGhCallHistory() {
  return ghCallHistory.map(entry => ({ ...entry, args: [...entry.args] }))
}

/**
 * The ONLY function that spawns the `gh` CLI. All executor functions route here.
 *
 * On exit code 0: returns parsed JSON, or the raw stdout string when the body
 * is not JSON (e.g. a diff). On non-zero exit, timeout, or spawn failure: throws
 * a GhError carrying sanitized stderr, the exit code, and the args.
 *
 * @param {string[]} args            argv to pass to gh
 * @param {object}   [opts]
 * @param {number}   [opts.timeout]  per-call timeout in ms (default 30s)
	 * @param {boolean}  [opts.json]     false → never JSON.parse (return raw text);
	 *                                   true/undefined → parse JSON, fall back to raw
	 * @param {string}   [opts.stdin]    optional payload written to the gh stdin
	 * @param {boolean}  [opts.interactive] inherit the terminal's stdio (e.g. `gh auth login`);
	 *                                   nothing is captured, so the result is null. Pass
	 *                                   timeout: 0 for flows that wait on the user.
	 * @param {boolean}  [opts.combine]  return stdout and stderr interleaved as raw text
	 *                                   (`gh auth status` reports on stderr)
	 * @param {'low'}    [opts.priority] a speculative read (prefetch): queues behind normal calls and keeps a slot free
 * @param {number}   [opts.maxBuffer] cap on captured stdout/stderr bytes (execa default 100 MB);
	 *                                   exceeding it throws a GhError mentioning maxBuffer
	 * @param {boolean}  [opts.skipDaemon] bypass the local daemon even when available
	 * @param {number}   [opts.ttl]      daemon cache TTL override in ms
	 * @param {boolean}  [opts.partialGraphql] `gh api graphql` only: when gh exits non-zero because the
	 *                                   response carries `errors` but also a non-null `data` object, return
	 *                                   the parsed `{data, errors}` instead of throwing, so the caller can
	 *                                   degrade only the fields the errors name (#175). Rate limits, auth
	 *                                   failures and responses without `data` still throw as usual.
	 * @returns {Promise<any>}           parsed JSON or raw string (null if empty)
 * @throws {GhError}                 on non-zero exit, timeout, or spawn failure
 */
export async function runGh(args, opts = {}) {
  const { timeout = GH_TIMEOUT, json, stdin, skipDaemon, ttl } = opts
  // D8: only allowlisted reads may be cached or served by the daemon. Unknown
  // operations are refused; writes are audited first and never cached, routed
  // through the daemon, or retried.
  const kind = classifyGh(args)
  if (kind === 'unknown') {
    throw new GhError({ message: 'Operation is not an allowlisted gh command', stderr: '', exitCode: 1, args: redactArgs(args) })
  }
  // Programmer-error guard: terminal-owning and merged-stream modes are for bootstrap only.
  if (opts.interactive && !(args[0] === 'auth' && args[1] === 'login')) {
    throw new TypeError('runGh: interactive is only allowed for `gh auth login`')
  }
  if (opts.combine && !(args[0] === 'auth' && args[1] === 'status')) {
    throw new TypeError('runGh: combine is only allowed for `gh auth status`')
  }
  const typed = kind === 'read' && !skipDaemon && process.env.LAZYHUB_DAEMON_SOCKET && stdin === undefined && json !== false && !daemonReadsSuspended()
    ? toTypedRead(args)
    : null
  if (typed) {
    try {
      const response = await requestDaemon(process.env.LAZYHUB_DAEMON_SOCKET, {
        type: 'read',
        ...typed,
        ttl,
      }, Math.min(timeout, 5000))
      clearDaemonFallback()
      return response.payload
    } catch {
      // Reads only: fall back to direct gh if the daemon vanished or is stale, say so
      // in the status bar, and leave the daemon alone for a while so a hung one cannot
      // add its timeout to every read (#491).
      noteDaemonFallback('read-failed', { retryAfterMs: DAEMON_RETRY_AFTER_MS })
    }
  }
  if (kind === 'read') return sharedRead(args, opts)

  const reqId = randomUUID()
  const repo = repoFromArgs(args)
  try {
    writeAuditEntry({ phase: 'intent', reqId, op: ghOpName(args), repo, argsHash: hashArgs(args) })
  } catch {
    throw new GhError({ message: 'Write blocked: audit log unavailable', stderr: '', exitCode: 1, args: redactArgs(args) })
  }
  let outcome = 'error'
  try {
    const result = await spawnGh(args, opts)
    outcome = 'ok'
    return result
  } finally {
    // The remote outcome may be ambiguous on error, so drop cached reads either way.
    try { invalidateRepoCache(repo) } catch { /* cache is best-effort */ }
    // A read that started before this write must not answer the revalidation that follows it.
    sharedReads.clear()
    await invalidateDaemonCache(repo)
    // After the daemon cache is dropped, so the revalidation this triggers reads fresh data (#481).
    notifyWrite(repo)
    try { writeAuditEntry({ phase: 'result', reqId, outcome }) } catch { /* write already happened */ }
  }
}

/**
 * Drop the daemon's in-memory cache after a write so daemon-served reads are not
 * stale. Best-effort: a failure never fails the write, but is logged.
 *
 * @param {string|null} repo
 */
async function invalidateDaemonCache(repo) {
  const socket = process.env.LAZYHUB_DAEMON_SOCKET
  if (!socket) return
  try {
    await requestDaemon(socket, { type: 'invalidate', repo }, 2000, { tokenPath: process.env.LAZYHUB_DAEMON_TOKEN_FILE })
  } catch (err) {
    // Surfaces in the gh call history (debug export); the write itself already happened.
    pushGhCall({ args: ['daemon', 'invalidate'], durationMs: 0, exitCode: 1, error: `daemon cache invalidate failed: ${err.message}` })
  }
}

// ─── In-flight read sharing (#622) ────────────────────────────────────────────

/**
 * Identical reads in flight at the same time share one gh child. Keyed by the exact argv and
 * the options that change the result; reads with stdin or a terminal are never shared. Every
 * caller after the first gets its own copy of the parsed result, so no caller can change what
 * another one sees. A write clears the table (see runGh), so the revalidation after a write
 * always spawns a fresh read.
 * @type {Map<string, {low: boolean, joiners: {resolve: (v: any) => void, reject: (e: any) => void}[]}>}
 */
const sharedReads = new Map()

/** @param {any} value */
function copyResult(value) {
  return value !== null && typeof value === 'object' ? structuredClone(value) : value
}

/**
 * @param {string[]} args
 * @param {{json?: boolean, stdin?: string, interactive?: boolean, combine?: boolean, maxBuffer?: number, priority?: 'low', timeout?: number, partialGraphql?: boolean}} opts
 */
function sharedRead(args, opts) {
  if (opts.stdin !== undefined || opts.interactive) return spawnGh(args, opts)
  const key = JSON.stringify([args, opts.json ?? null, Boolean(opts.combine), opts.maxBuffer ?? null, Boolean(opts.partialGraphql)])
  const low = opts.priority === 'low'
  const existing = sharedReads.get(key)
  // A user read never waits behind a queued speculative one; a speculative read may join anything.
  if (existing && (low || !existing.low)) {
    return new Promise((resolve, reject) => existing.joiners.push({ resolve, reject }))
  }
  /** @type {{low: boolean, joiners: {resolve: (v: any) => void, reject: (e: any) => void}[]}} */
  const entry = { low, joiners: [] }
  sharedReads.set(key, entry)
  const drop = () => { if (sharedReads.get(key) === entry) sharedReads.delete(key) }
  // The copies are made before the first caller resumes, so nothing it does to its result reaches them.
  return spawnGh(args, opts).then(value => {
    drop()
    for (const j of entry.joiners) {
      try { j.resolve(copyResult(value)) } catch (err) { j.reject(err) }
    }
    return value
  }, err => {
    drop()
    for (const j of entry.joiners) j.reject(err)
    throw err
  })
}

/** Number of distinct reads currently shared (tests). */
export function sharedReadCount() {
  return sharedReads.size
}

// ─── Bounded gh concurrency ───────────────────────────────────────────────────

/** Bounds of the CPU-derived default cap on simultaneous gh child processes. */
export const GH_CONCURRENCY_MIN = 2
export const GH_CONCURRENCY_MAX = 8

/**
 * Default cap on simultaneous gh child processes: the machine's CPU count, clamped to
 * GH_CONCURRENCY_MIN..GH_CONCURRENCY_MAX, so a 2-core machine is not flooded with children
 * and a large one is not held to a fixed 4. LAZYHUB_GH_CONCURRENCY always wins.
 * @param {number} [cpus]
 */
export function defaultGhConcurrency(cpus = availableParallelism()) {
  const n = Number.isFinite(cpus) ? Math.floor(cpus) : GH_CONCURRENCY_MIN
  return Math.min(GH_CONCURRENCY_MAX, Math.max(GH_CONCURRENCY_MIN, n))
}
/** @type {any[]} */
const ghWaiters = []
/** Speculative reads (prefetch, #482): served only after every normal waiter, and never take the last slot. */
/** @type {any[]} */
const ghLowWaiters = []
let ghInFlight = 0

function ghConcurrencyLimit() {
  const raw = (process.env.LAZYHUB_GH_CONCURRENCY ?? '').trim()
  const n = /^\d+$/.test(raw) ? Number(raw) : 0
  return Number.isSafeInteger(n) && n > 0 ? n : defaultGhConcurrency()
}

/** @param {boolean} [low] a speculative read that must never delay a user-initiated one */
async function acquireGhSlot(low = false) {
  const limit = ghConcurrencyLimit()
  // A low-priority call leaves one slot free (when there is more than one) so a user action
  // arriving next starts at once, and it never starts while a normal call is waiting.
  if (low ? (ghInFlight < Math.max(1, limit - 1) && ghWaiters.length === 0) : ghInFlight < limit) {
    ghInFlight += 1
    return
  }
  // The releasing call hands its slot straight to the next waiter (FIFO, normal before low).
  await new Promise(resolve => (low ? ghLowWaiters : ghWaiters).push(resolve))
}

function releaseGhSlot() {
  const next = ghWaiters.shift()
  if (next) { next(); return }
  // Hand the slot to a low waiter only while the low-priority cap (one slot kept free) holds.
  if (ghLowWaiters.length > 0 && ghInFlight <= Math.max(1, ghConcurrencyLimit() - 1)) { ghLowWaiters.shift()(); return }
  ghInFlight -= 1
}

/**
 * Spawn gh once (no retry) and parse its output. Callers classify first.
 * Non-interactive calls queue behind a small concurrency cap so a refresh can
 * never fan out into unbounded gh processes; interactive terminal flows (auth
 * login) bypass the queue so they can never starve behind background reads.
 *
 * @param {string[]} args
 * @param {{timeout?: number, json?: boolean, stdin?: string, interactive?: boolean, combine?: boolean, maxBuffer?: number, priority?: 'low', partialGraphql?: boolean}} [opts]
 */
async function spawnGh(args, opts = {}) {
  if (opts.interactive) return execGh(args, opts)
  await acquireGhSlot(opts.priority === 'low')
  try {
    return await execGh(args, opts)
  } finally {
    releaseGhSlot()
  }
}

/**
 * @param {string[]} args
 * @param {{timeout?: number, json?: boolean, stdin?: string, interactive?: boolean, combine?: boolean, maxBuffer?: number, partialGraphql?: boolean}} [opts]
 */
async function execGh(args, { timeout = GH_TIMEOUT, json, stdin, interactive, combine, maxBuffer, partialGraphql } = {}) {
  const started = Date.now()
  // GH_HOST / GH_TOKEN are inherited by the child process from process.env
  // (we pass no curated env here — see ARCHITECT_DECISIONS invariant 4, which
  // scopes env-stripping to AI provider subprocesses, NOT gh). gh CLI honors
  // GH_HOST for `--repo OWNER/REPO`-style invocations. We deliberately do NOT
  // pass --hostname: it's a per-subcommand flag (valid on `gh api`, `gh auth *`,
  // `gh repo *`) and is rejected globally by `gh pr list`, `gh issue list`, etc.
  let result
  try {
    const proc = execa('gh', args, {
      reject: false,
      timeout,
      stdio: interactive ? 'inherit' : 'pipe',
      all: Boolean(combine),
      ...(maxBuffer ? { maxBuffer } : {}),
    })
    if (stdin !== undefined && proc.stdin) {
      proc.stdin.write(stdin)
      proc.stdin.end()
    }
    result = await proc
  } catch (err) {
    pushGhCall({
      args,
      durationMs: Date.now() - started,
      exitCode: err.exitCode ?? 1,
      error: err.message,
    })
    recordDuration('gh', ghOpName(args), Date.now() - started)
    throw new GhError({
      message: err.message,
      stderr: err.stderr || '',
      exitCode: err.exitCode ?? 1,
      args,
    })
  }

  if (result.timedOut) {
    pushGhCall({
      args,
      durationMs: Date.now() - started,
      exitCode: result.exitCode ?? 1,
      error: 'timeout',
    })
    recordDuration('gh', ghOpName(args), Date.now() - started)
    throw new GhError({
      message: `gh ${args.slice(0, 3).join(' ')} timed out after ${timeout}ms`,
      stderr: (result.stderr || '').replace(/[a-zA-Z0-9_-]{20,}/g, '[REDACTED]'),
      exitCode: result.exitCode ?? 1,
      args: args.map(arg => typeof arg === 'string' ? arg.replace(/[a-zA-Z0-9_-]{40,}/g, '[REDACTED]') : arg),
    })
  }

  // No exit code and failed=true means gh never started (e.g. ENOENT off PATH).
  const spawnFailed = result.exitCode === undefined && Boolean(result.failed)

  if (result.exitCode !== 0) {
    const stderr = (combine ? result.all : result.stderr) || ''
    const partial = takePartialGraphql(partialGraphql, args, result, stderr, started)
    if (partial) return partial
    let message = `gh ${args.slice(0, 3).join(' ')} failed`

    if (spawnFailed) {
      message = result.shortMessage || result.message || message
      message = message.replace(/[a-zA-Z0-9_-]{40,}/g, '[REDACTED]')
    } else if (stderr.includes('rate limit')) {
      message = 'GitHub API rate limit exceeded'
    } else if (stderr.includes('not found') || stderr.includes('Could not resolve') || /HTTP\s*404/i.test(stderr)) {
      message = 'Resource not found'
    } else if (stderr) {
      // Sanitize the user-facing message: redact only token-length runs (40+
      // chars — the length of a gh PAT like `ghp_…`). The char class excludes
      // `/` and `.`, so repo names (myorg/very-long-repo-name) and branch names
      // (feature/jira-XYZ-123-…) survive intact. The full `stderr` field below
      // stays more aggressive (20+) since it's diagnostic, not user-facing.
      message = stderr.split('\n')[0].trim().replace(/[a-zA-Z0-9_-]{40,}/g, '[REDACTED]')
    }

    pushGhCall({
      args,
      durationMs: Date.now() - started,
      exitCode: result.exitCode,
      error: message,
    })
    recordDuration('gh', ghOpName(args), Date.now() - started)
    throw new GhError({
      message,
      stderr: stderr.replace(/[a-zA-Z0-9_-]{20,}/g, '[REDACTED]'),
      exitCode: spawnFailed ? 127 : result.exitCode,
      args: args.map(arg => typeof arg === 'string' ? arg.replace(/[a-zA-Z0-9_-]{40,}/g, '[REDACTED]') : arg),
      ...(spawnFailed ? { code: result.code } : {}),
    })
  }

  pushGhCall({
    args,
    durationMs: Date.now() - started,
    exitCode: 0,
  })
  recordDuration('gh', ghOpName(args), Date.now() - started)
  const stdout = (combine ? result.all : result.stdout)?.trim()
  if (!stdout) return null

  if (json === false) return stdout // caller wants raw text (diff, logs, …)

  try {
    return JSON.parse(stdout)
  } catch {
    // Not JSON — return raw string (e.g. diff output)
    return stdout
  }
}

/**
 * `gh api graphql` exits 1 when the response has `errors`, even when `data` came back too, and
 * still prints the whole response on stdout. Returns that response when it is a usable partial
 * one (a non-null `data` object and a non-empty `errors` array), else null so the call fails as
 * before. A rate limit is never partial: it must surface as the rate limit.
 *
 * @param {string[]} args
 * @param {unknown} stdout
 * @param {string} stderr
 * @returns {{data: Record<string, any>, errors: any[]}|null}
 */
function partialGraphqlResponse(args, stdout, stderr) {
  if (args[0] !== 'api' || args[1] !== 'graphql') return null
  if (/rate limit/i.test(stderr)) return null
  const text = typeof stdout === 'string' ? stdout.trim() : ''
  if (!text.startsWith('{')) return null
  let body
  try { body = JSON.parse(text) } catch { return null }
  const usable = body && typeof body.data === 'object' && body.data !== null && !Array.isArray(body.data)
    && Array.isArray(body.errors) && body.errors.length > 0
  return usable ? body : null
}

/**
 * For an opted-in call, the usable partial response of a failed `gh api graphql`, recorded in the
 * call history and perf log like any finished call; null otherwise (the caller throws as usual).
 *
 * @param {boolean|undefined} enabled opts.partialGraphql
 * @param {string[]} args
 * @param {any} result execa result (non-zero exit)
 * @param {string} stderr
 * @param {number} started
 */
function takePartialGraphql(enabled, args, result, stderr, started) {
  // A spawn failure has no exit code and no response to salvage.
  if (!enabled || result.exitCode === undefined) return null
  const partial = partialGraphqlResponse(args, result.stdout, stderr)
  if (!partial) return null
  pushGhCall({ args, durationMs: Date.now() - started, exitCode: result.exitCode, error: `graphql partial data: ${partial.errors.length} error(s)` })
  recordDuration('gh', ghOpName(args), Date.now() - started)
  return partial
}

// ─── Helper: get current repo from env ───────────────────────────────────────

/**
 * Resolve the effective repository for a gh call.
 * @param {string} overrideRepo
 */
export function getRepo(overrideRepo) {
  return overrideRepo || process.env.GHUI_REPO
}

/**
 * Resolve the effective repository and return it as a URL path fragment
 * (`owner/name`) with each segment percent-encoded. Throws unless the repo is
 * exactly `owner/name`, so a malformed value can never add or drop path segments.
 * @param {string} [overrideRepo]
 * @returns {string}
 */
export function repoPath(overrideRepo) {
  const repo = getRepo(/** @type {string} */ (overrideRepo))
  const parts = typeof repo === 'string' ? repo.split('/') : []
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    throw new Error(`Invalid repository "${repo}": expected "owner/name"`)
  }
  return `${encodeURIComponent(parts[0])}/${encodeURIComponent(parts[1])}`
}
