/**
 * store.js - local review-draft store (#799, part of #775).
 *
 * Private notes a reviewer writes on diff lines before submitting one review.
 * Pure Node, no React. Draft bodies are user text: this module never logs them.
 *
 * Layout: one JSON file per host/repo/PR under the state dir, so unrelated PRs
 * never contend and one corrupt file cannot hide the drafts of another PR.
 * Each operation is a read-modify-write under a per-file lock (`<file>.lock`,
 * created with O_EXCL), so two lazyhub processes editing the same PR cannot
 * lose each other's draft. A lock older than STALE_LOCK_MS is treated as left
 * by a crashed process and removed. Writes go through writePrivateFile
 * (0600 temp file, fsync, rename); the directory is 0700.
 *
 * A file that does not parse, or has an unknown schemaVersion, is renamed to
 * `<name>.corrupt-<timestamp>` and the caller gets a `warning` string. It is
 * never deleted or overwritten.
 */

import { closeSync, constants, openSync, readFileSync, renameSync, rmSync, statSync, writeSync } from 'fs'
import { homedir } from 'os'
import { join } from 'path'
import { createHash, randomUUID } from 'crypto'
import { ensurePrivateDir, writePrivateFile } from '../../../secure-fs.js'

export const SCHEMA_VERSION = 1
const STALE_LOCK_MS = 10_000
const LOCK_WAIT_MS = 5_000
const LOCK_POLL_MS = 10

/** State dir for drafts. LAZYHUB_STATE_DIR overrides it; tests pass `dir` or set it. */
export function draftsDir() {
  const base = process.env.LAZYHUB_STATE_DIR || join(homedir(), '.local', 'state', 'lazyhub')
  return join(base, 'drafts')
}

function fileFor(dir, host, repo, pr) {
  const key = createHash('sha256').update(JSON.stringify([host, repo, Number(pr)])).digest('hex').slice(0, 24)
  return join(dir, `${key}.json`)
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/**
 * True when the lock file is older than STALE_LOCK_MS. A lock that vanished is not stale.
 * @param {string} lock
 */
function isStale(lock) {
  try {
    return Date.now() - statSync(lock).mtimeMs > STALE_LOCK_MS
  } catch (err) {
    if (err.code === 'ENOENT') return false
    throw err
  }
}

async function withLock(file, fn) {
  const lock = `${file}.lock`
  const deadline = Date.now() + LOCK_WAIT_MS
  for (;;) {
    try {
      const fd = openSync(lock, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL, 0o600)
      writeSync(fd, String(process.pid))
      closeSync(fd)
      break
    } catch (err) {
      if (err.code !== 'EEXIST') throw err
      if (isStale(lock)) rmSync(lock, { force: true })
      if (Date.now() > deadline) throw new Error('draft store is locked by another lazyhub process')
      await sleep(LOCK_POLL_MS)
    }
  }
  try {
    return await fn()
  } finally {
    rmSync(lock, { force: true })
  }
}

function setAside(file, reason) {
  const aside = `${file}.corrupt-${Date.now()}-${randomUUID().slice(0, 8)}`
  renameSync(file, aside)
  return `Draft file ${reason}; kept at ${aside}`
}

/**
 * @param {string} file
 * @returns {{ drafts: object[], warning?: string }}
 */
function load(file) {
  let raw
  try {
    raw = readFileSync(file, 'utf8')
  } catch (err) {
    if (err.code === 'ENOENT') return { drafts: [] }
    throw err
  }
  let data
  try { data = JSON.parse(raw) } catch { data = null }
  if (!data || typeof data !== 'object') return { drafts: [], warning: setAside(file, 'was unreadable') }
  if (data.schemaVersion !== SCHEMA_VERSION || !Array.isArray(data.drafts)) {
    return { drafts: [], warning: setAside(file, `has unsupported schema version ${String(data.schemaVersion)}`) }
  }
  return { drafts: data.drafts }
}

function save(file, drafts) {
  writePrivateFile(file, JSON.stringify({ schemaVersion: SCHEMA_VERSION, drafts }) + '\n')
}

async function mutate(host, repo, pr, dir, fn) {
  const d = dir || draftsDir()
  ensurePrivateDir(d)
  const file = fileFor(d, host, repo, pr)
  return withLock(file, () => {
    const { drafts, warning } = load(file)
    const { next, result } = fn(drafts)
    if (next) save(file, next)
    return warning ? { ...result, warning } : result
  })
}

/**
 * Drafts for one PR, oldest first.
 * @param {string} host
 * @param {string} repo
 * @param {number} pr
 * @param {{ dir?: string }} [opts] state dir override (tests)
 * @returns {Promise<{ drafts: object[], warning?: string }>}
 */
export async function list(host, repo, pr, opts = {}) {
  const d = opts.dir || draftsDir()
  ensurePrivateDir(d)
  const file = fileFor(d, host, repo, pr)
  return withLock(file, () => load(file))
}

/**
 * Add a draft.
 * @param {{ host: string, repo: string, pr: number, body: string, path: string, line: number, startLine?: number, side: string, label?: string, headSha: string }} input
 * @param {{ dir?: string }} [opts] state dir override (tests)
 * @returns {Promise<{ draft: object, warning?: string }>}
 */
export async function add(input, opts = {}) {
  const now = new Date().toISOString()
  const draft = { ...input, id: randomUUID(), createdAt: now, updatedAt: now }
  return mutate(input.host, input.repo, input.pr, opts.dir, (drafts) => ({ next: [...drafts, draft], result: { draft } }))
}

/**
 * Patch a draft by id (id, host, repo, pr, createdAt are not patchable).
 * @param {string} host
 * @param {string} repo
 * @param {number} pr
 * @param {string} id
 * @param {object} patch
 * @param {{ dir?: string }} [opts] state dir override (tests)
 * @returns {Promise<{ draft: object|null, warning?: string }>} draft is null when the id is unknown.
 */
export async function update(host, repo, pr, id, patch, opts = {}) {
  return mutate(host, repo, pr, opts.dir, (drafts) => {
    const i = drafts.findIndex((x) => x.id === id)
    if (i < 0) return { next: null, result: { draft: null } }
    const old = drafts[i]
    const draft = { ...old, ...patch, id: old.id, host: old.host, repo: old.repo, pr: old.pr, createdAt: old.createdAt, updatedAt: new Date().toISOString() }
    const next = drafts.slice()
    next[i] = draft
    return { next, result: { draft } }
  })
}

/**
 * Remove one draft.
 * @param {string} host
 * @param {string} repo
 * @param {number} pr
 * @param {string} id
 * @param {{ dir?: string }} [opts] state dir override (tests)
 * @returns {Promise<{ removed: boolean, warning?: string }>}
 */
export async function remove(host, repo, pr, id, opts = {}) {
  return mutate(host, repo, pr, opts.dir, (drafts) => {
    const next = drafts.filter((x) => x.id !== id)
    return next.length === drafts.length ? { next: null, result: { removed: false } } : { next, result: { removed: true } }
  })
}

/**
 * Remove every draft for the PR (after a successful submit).
 * @param {string} host
 * @param {string} repo
 * @param {number} pr
 * @param {{ dir?: string }} [opts] state dir override (tests)
 * @returns {Promise<{ cleared: number, warning?: string }>}
 */
export async function clear(host, repo, pr, opts = {}) {
  return mutate(host, repo, pr, opts.dir, (drafts) => ({ next: [], result: { cleared: drafts.length } }))
}
