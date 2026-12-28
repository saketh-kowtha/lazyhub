// @ts-nocheck
// TODO(#197): IPC handler registry needs explicit protocol typedefs.
/**
 * src/ipc.js — IPC Unix-socket server for IDE integrations
 *
 * Starts a Unix domain socket server at:
 *   $LAZYHUB_SOCKET  (if set)
 *   <private dir>/ipc-<pid>.sock  (default; Windows: random named pipe)
 *
 * The private dir is $XDG_RUNTIME_DIR/lazyhub or ~/.config/lazyhub/run (never a
 * shared /tmp path another user could pre-create): it is
 * created 0700 and verified (real directory, owned by us, not group/world
 * accessible) before bind; the socket is chmod 0600; pre-existing symlinks or
 * foreign/non-socket entries at the path are rejected (#253).
 *
 * Also writes the socket path to ~/.lazyhub-socket (0600) so clients can
 * discover the most recent instance without knowing the PID.
 *
 * Authentication (#491): the same session-token model the daemon uses. Each run
 * writes a random secret to `<socket path>.token` (0600, next to the socket; on
 * Windows in the private run dir) and removes it on exit. Every request must carry
 * the protocol version `v` and the secret as `auth`; anything else is answered with
 * { id, ok: false, code, error } and no handler runs. Connections only receive
 * pushed events after their first authenticated request.
 *
 * Protocol: newline-delimited JSON (NDJSON)
 *
 * Requests  → { id, v: 1, auth, type, ...params }
 * Responses → { id, type, ...result }
 * Events    → { type: "event", event, data }   (pushed to authenticated clients)
 *
 * Methods are declared in src/ipc/registry.js (one file each under src/ipc/methods/); params are validated
 * per schema before a handler runs, and an inbound frame is capped at 1 MiB. The contract snapshot is
 * test/fixtures/ipc-contract.json (`npm run ipc:contract`). Failures: { id, ok:false, error:{ code, message } }.
 *
 * Request types:
 *   ping                           → { pong, pid, version, protocol:{major,minor}, capabilities, writes, writeMethods, repo }
 *   state                          → current lazyhub state snapshot
 *   navigate  { view, prNumber, issueNumber }  → navigate the TUI
 *   open-file { file, line }       → open file in editor from IDE side
 *   pr-for-branch { branch, repo? }
 *                                  → { prNumber, prState?, ciStatus? }
 *                                     or { prNumber: null } if no PR for the branch
 *   review-comments { prNumber }   → { comments: [{ id, threadId, path, line, body, user, resolved }] }
 *   reply-thread { threadId, body } → { ok: true, commentId }
 *   resolve-thread { threadId }    → { ok: true }
 *     — both are GitHub writes and are refused with
 *       { ok: false, error: 'writes-disabled', message } unless [ipc].allow_writes
 *       is true (local opt-in; default off). Allowed writes go through runGh().
 *   subscribe { event }             → subscribe this client to an event stream
 *   invalidate { repo? }            → request cache invalidation
 *   watch { event? }                → alias for subscribe, used by daemon clients
 *
 * Events emitted to all clients (via emitIPC):
 *   cursor-changed    { view, prNumber, file, line }
 *   view-changed      { view }
 *   pr-merged         { prNumber }
 *   pr-state-changed  { branch, prNumber, ciStatus }
 *     — broadcast helper provided; triggers (CI refresh, merge) ship in later phases.
 *       Call emitIPC('pr-state-changed', payload) from any refresh path.
 *   review-comment-added   { prNumber, comment }
 *   review-thread-resolved { prNumber, threadId }
 */

import { createServer } from 'net'
import { join } from 'path'
import { homedir } from 'os'
import { randomBytes } from 'crypto'
import { chmodSync, lstatSync, mkdirSync, readdirSync, readFileSync, unlinkSync } from 'fs'
import { assertPrivateDir, prepareSocketPath, writePrivateFile } from './secure-fs.js'
import { logger } from './utils-core.js'
import { ERR, issueSession } from './daemon/protocol.js'
import { authorize, currentSession, deny, parseRequest, send } from './daemon/wire.js'
import { IPC_ERR, errorResponse } from './ipc/errors.js'
import { splitFrames } from './ipc/frames.js'
import { createReads } from './ipc/reads.js'
import { newBucket, take } from './ipc/ratelimit.js'
import { createWrites } from './ipc/writes.js'
import { REGISTRY, capabilitiesOf, protocolOf, planRequest } from './ipc/registry.js'
import { effectiveWriteMethods } from './ipc/contract.js'
import {
  getPRStateForBranch as _defaultGetPRStateForBranch,
  getPRReviewCommentsPage as _defaultGetPRReviewComments,
  addPRReviewThreadReply as _defaultAddPRReviewThreadReply,
  resolvePRReviewThread as _defaultResolvePRReviewThread,
} from './executor.js'

const SOCKET_POINTER = join(homedir(), '.lazyhub-socket')

let _server = null
let _cleanup = null
let _clients = new Set()
// The running app publishes its snapshot (repo, pane, view, open PR) through setIPCState; every repo-bound
// method reads the repo from it, so an empty default would leave editors with no repo and no PR.
let _appState = {}
let _stateGetter = () => _appState
let _navigateHandler = null
let _prForBranchHandler = _defaultGetPRStateForBranch
let _reviewCommentsHandler = _defaultGetPRReviewComments
let _replyThreadHandler = _defaultAddPRReviewThreadReply
let _resolveThreadHandler = _defaultResolvePRReviewThread
let _allowWrites = false
/** @type {string[]|null} the [ipc].write_methods allow-list; null allows every write method */
let _writeMethods = null
/**
 * One write token bucket for the whole server (D3.4). Deliberately not per connection: a client that reconnects
 * after every write would otherwise get a fresh bucket each time.
 * @type {import('./ipc/ratelimit.js').Bucket|null}
 */
let _writeBucket = null
/** @type {{token:string, expiresAt:number, revoked:boolean}|null} */
let _session = null
let _tokenPath = null

// ─── Helpers ──────────────────────────────────────────────────────────────────

let _defaultPath = null

/** Private per-user directory that holds the default Unix socket. */
function socketDir() {
  const base = process.env.XDG_RUNTIME_DIR
  if (base) return join(base, 'lazyhub')
  return join(homedir(), '.config', 'lazyhub', 'run')
}

function socketPath() {
  if (process.env.LAZYHUB_SOCKET) return process.env.LAZYHUB_SOCKET
  if (!_defaultPath) {
    _defaultPath = process.platform === 'win32'
      ? `\\\\.\\pipe\\lazyhub-${randomBytes(16).toString('hex')}`
      : join(socketDir(), `ipc-${process.pid}.sock`)
  }
  return _defaultPath
}

/**
 * True unless the pid is definitely gone (EPERM means it exists under another user).
 * @param {number} pid
 * @returns {boolean}
 */
function pidAlive(pid) {
  try { process.kill(pid, 0); return true } catch (err) { return err.code !== 'ESRCH' }
}

/**
 * Remove `ipc-<pid>.sock` and `ipc-<pid>.sock.token` left in the private run dir by runs
 * that crashed or were killed (the paths are per-pid, so nothing else would ever reuse
 * them). Only our own files whose pid no longer exists are touched; a failure is logged,
 * never fatal.
 * @param {string} dir
 */
function pruneStaleEndpoints(dir) {
  let names
  try { names = readdirSync(dir) } catch { return }
  for (const name of names) {
    const m = /^ipc-(\d+)\.sock(\.token)?$/.exec(name)
    if (!m || pidAlive(Number(m[1]))) continue
    const file = join(dir, name)
    try {
      const st = lstatSync(file)
      const ours = typeof process.getuid !== 'function' || st.uid === process.getuid()
      if (ours && !st.isDirectory() && !st.isSymbolicLink()) unlinkSync(file)
    } catch (err) {
      if (err.code !== 'ENOENT') logger.warn(`ipc: could not remove stale ${file}: ${err.message}`)
    }
  }
}

/**
 * Validate the bind location before listen(). Throws on any ownership,
 * symlink, type or permission problem; nothing here is best-effort.
 * @param {string} path
 */
function prepareEndpoint(path) {
  if (process.platform === 'win32') return
  if (!process.env.LAZYHUB_SOCKET) {
    // Verify before any chmod so a planted symlink is never followed.
    mkdirSync(socketDir(), { recursive: true, mode: 0o700 })
    assertPrivateDir(socketDir())
    pruneStaleEndpoints(socketDir())
  }
  prepareSocketPath(path)
}

/**
 * Where the session secret lives: beside the socket, or in the private run dir for a named pipe.
 * @param {string} path
 */
function tokenPathFor(path) {
  return process.platform === 'win32' ? join(socketDir(), `ipc-${process.pid}.token`) : `${path}.token`
}

function reportIPCError(err, onError) {
  logger.error(`ipc: ${err.message}`)
  if (onError) { try { onError(err) } catch { /* caller bug must not mask the IPC error */ } }
}

function removeIfPresent(path) {
  try { unlinkSync(path) } catch (err) {
    if (err.code !== 'ENOENT') logger.error(`ipc: could not remove ${path}: ${err.message}`)
  }
}

function broadcast(event, data) {
  const msg = JSON.stringify({ type: 'event', event, data }) + '\n'
  for (const client of _clients) {
    try { client.write(msg) } catch { _clients.delete(client) }
  }
}

function sendResponse(socket, id, payload) {
  send(socket, { id, ...payload })
}

/**
 * What a method's `run` may touch: injected, so methods stay plain data plus small functions.
 * @param {(fn: () => void) => void} afterReply
 */
function methodContext(afterReply) {
  return {
    afterReply, // queue a side effect (a broadcast) to run once the reply is sent
    getState: _stateGetter,
    reads: createReads(_stateGetter), // repo-bound GitHub reads for the read-only methods (P4a)
    writes: createWrites(_stateGetter), // repo-bound GitHub writes (P4b); only reached after the write gates
    navigate: _navigateHandler,
    prForBranch: _prForBranchHandler,
    reviewComments: _reviewCommentsHandler,
    replyThread: _replyThreadHandler,
    resolveThread: _resolveThreadHandler,
    broadcast,
    version: appVersion(),
    protocol: protocolOf(REGISTRY),
    capabilities: capabilitiesOf(REGISTRY),
    writesEnabled: _allowWrites,
    writeMethods: effectiveWriteMethods(REGISTRY, _allowWrites, _writeMethods),
    root: process.cwd(),
  }
}

let _version = null
function appVersion() {
  if (_version) return _version
  try {
    _version = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version
  } catch {
    _version = 'unknown'
  }
  return _version
}

/** Spend one write token (the clock is read here, the bucket math is pure). */
function takeWriteToken() {
  const now = Date.now()
  const r = take(_writeBucket ?? newBucket(now), now)
  _writeBucket = r.bucket
  return r.allowed
}

function handleMessage(socket, raw) {
  const parsed = parseRequest(raw)
  // The editor socket ignores noise that is not even a JSON object; a wrong version is answered.
  if (parsed.error?.code === ERR.MALFORMED) return
  if (parsed.error) return deny(socket, parsed.id, parsed.error.code, parsed.error.message)
  const { msg, id } = parsed
  // Rotate an expired secret in place so a long-running TUI stays reachable for clients that re-read the file.
  _session = currentSession(_session, _tokenPath)
  const denied = authorize(_session, msg.auth)
  if (denied) return deny(socket, id, denied, 'request denied')
  _clients.add(socket) // only authenticated connections receive pushed events

  // Everything past authentication goes through the registry: validate, gate writes, then run.
  const plan = planRequest(REGISTRY, msg, { writesEnabled: _allowWrites, writeMethods: _writeMethods, takeWrite: takeWriteToken })
  if (plan.reply) return send(socket, plan.reply)
  const after = []
  const done = (payload) => {
    sendResponse(socket, id, payload)
    for (const fn of after) fn()
  }
  const failed = () => send(socket, errorResponse(id, IPC_ERR.INTERNAL, 'internal error'))
  try {
    const out = plan.method.run(plan.params, methodContext(fn => after.push(fn)))
    if (out && typeof out.then === 'function') out.then(done, failed)
    else done(out)
  } catch {
    failed()
  }
}

// ─── Server ───────────────────────────────────────────────────────────────────

/**
 * Start the IPC server.
 *
 * @param {object} opts
 * @param {Function} [opts.getState]         - returns current lazyhub state object
 * @param {Function} [opts.onNavigate]       - called when IDE sends a navigate request
 * @param {Function} [opts.onPRForBranch]    - async (branch, repo) => { prNumber, ... }
 *                                             defaults to executor.getPRStateForBranch
 * @param {Function} [opts.onReviewComments] - async (repo, prNumber) => comments[]
 *                                             defaults to executor.getPRReviewComments
 * @param {Function} [opts.onReplyThread]    - async (threadId, body) => { ok, commentId }
 *                                             defaults to executor.addPRReviewThreadReply
 * @param {Function} [opts.onResolveThread]  - async (threadId) => { ok }
 *                                             defaults to executor.resolvePRReviewThread
 * @param {boolean} [opts.allowWrites]     - permit write methods (default false)
 * @param {string[]} [opts.writeMethods]   - narrow the write methods to this list ([ipc].write_methods; default all)
 * @param {Function} [opts.onError]          - called with any bind/chmod/ownership error
 * @returns {string|null} socket path, or null when the endpoint could not be
 *                        secured (the error is logged and passed to onError)
 */
export function startIPC({ getState, onNavigate, onPRForBranch, onReviewComments, onReplyThread, onResolveThread, allowWrites, writeMethods, onError } = {}) {
  if (_server) return socketPath()

  _allowWrites = allowWrites === true
  _writeMethods = Array.isArray(writeMethods) ? writeMethods.filter(m => typeof m === 'string') : null

  if (getState)          _stateGetter           = getState
  if (onNavigate)        _navigateHandler       = onNavigate
  if (onPRForBranch)     _prForBranchHandler    = onPRForBranch
  if (onReviewComments)  _reviewCommentsHandler = onReviewComments
  if (onReplyThread)     _replyThreadHandler    = onReplyThread
  if (onResolveThread)   _resolveThreadHandler  = onResolveThread

  const path = socketPath()

  // Reject squatted/symlinked/foreign paths; remove only our own stale socket.
  try {
    prepareEndpoint(path)
  } catch (err) {
    reportIPCError(err, onError)
    process.stderr.write(`lazyhub: IPC disabled: ${err.message}\n`)
    return null
  }

  // Issue the session secret before the socket exists, so a client that finds the socket can read it.
  try {
    _tokenPath = tokenPathFor(path)
    if (process.platform === 'win32') mkdirSync(socketDir(), { recursive: true, mode: 0o700 })
    _session = issueSession(_tokenPath)
  } catch (err) {
    _session = null
    _tokenPath = null
    reportIPCError(err, onError)
    process.stderr.write(`lazyhub: IPC disabled: ${err.message}\n`)
    return null
  }

  _server = createServer((socket) => {
    let buffer = ''
    socket.on('data', chunk => {
      const framed = splitFrames(buffer, chunk.toString())
      if (framed.tooLarge) {
        deny(socket, null, ERR.TOO_LARGE, 'message too large')
        socket.destroy()
        return
      }
      buffer = framed.buffer
      for (const line of framed.lines) handleMessage(socket, line)
    })

    socket.on('close', () => _clients.delete(socket))
    socket.on('error', () => _clients.delete(socket))
  })

  const server = _server

  // Cleanup on exit.
  // NOTE: Do NOT call process.exit() here — that is the app's responsibility.
  // Registering process.once('SIGINT') here would conflict with app.jsx's
  // process.on('SIGINT') handler: the first Ctrl+C would consume this once-
  // handler AND app's persistent handler, causing the second Ctrl+C to have no
  // handler at all (raw mode never restored).  Instead, just clean up the
  // socket files on exit and rely on app.jsx to handle the signal exit.
  let bound = false // only unlink a socket this process actually bound
  const sessionFile = _tokenPath
  const cleanup = () => {
    removeIfPresent(sessionFile)
    if (bound && process.platform !== 'win32') removeIfPresent(path)
    // Only drop the pointer if it still names this instance.
    if (!bound) return
    try {
      if (readFileSync(SOCKET_POINTER, 'utf8') === path) removeIfPresent(SOCKET_POINTER)
    } catch (err) {
      if (err.code !== 'ENOENT') logger.error(`ipc: could not read pointer file: ${err.message}`)
    }
  }
  _cleanup = cleanup

  const fail = (err) => {
    reportIPCError(err, onError)
    server.close()
    if (_server === server) stopIPC()
  }

  // EADDRINUSE, EACCES, ... — never swallowed for a privileged endpoint.
  server.on('error', fail)
  server.listen(path, () => {
    bound = true
    try {
      if (process.platform !== 'win32') chmodSync(path, 0o600)
      // Pointer file lets clients find us without knowing the PID.
      writePrivateFile(SOCKET_POINTER, path)
    } catch (err) {
      // Never leave a reachable socket whose mode we could not set.
      fail(err)
    }
  })

  process.on('exit',   cleanup)
  process.once('SIGINT',  cleanup)
  process.once('SIGTERM', cleanup)

  return path
}

/**
 * Stop the IPC server and remove its socket and pointer file.
 */
export function stopIPC() {
  if (!_server) return
  const cleanup = _cleanup
  for (const client of _clients) client.destroy()
  _clients.clear()
  _server.close()
  _server = null
  _cleanup = null
  _defaultPath = null
  _allowWrites = false
  _writeMethods = null
  _writeBucket = null
  _session = null
  _tokenPath = null
  process.off('exit', cleanup)
  process.off('SIGINT', cleanup)
  process.off('SIGTERM', cleanup)
  cleanup()
}

/**
 * Emit a state-change event to all connected IDE clients.
 *
 * @param {string} event  - event name
 * @param {object} data   - event payload
 */
export function emitIPC(event, data = {}) {
  broadcast(event, data)
}

/**
 * Publish the app's current snapshot for the `state` method and the repo-bound reads and writes.
 *
 * @param {{repo?: string|null, pane?: string, view?: string, prNumber?: number|null, issueNumber?: number|null}} state
 */
export function setIPCState(state) {
  _appState = state && typeof state === 'object' ? { ...state } : {}
}

/**
 * Register the app's handler for editor `navigate` requests; null unregisters it.
 *
 * @param {((msg: {view?: string, prNumber?: number, issueNumber?: number}) => void)|null} fn
 */
export function setIPCNavigate(fn) {
  _navigateHandler = typeof fn === 'function' ? fn : null
}
