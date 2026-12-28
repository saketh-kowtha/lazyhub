// Shared stub `gh` for the memory/portability PTY scripts (#311).
//
// Default dataset: one PR, a 3-file diff. `scale: true` serves SCALE_PRS pull
// requests through cursor-paginated GraphQL search and a SCALE_FILES-file diff,
// so large-organization behavior can be measured without network access.
import { spawnSync } from 'child_process'
import { chmodSync, closeSync, constants, existsSync, mkdirSync, openSync, readdirSync, writeFileSync } from 'fs'
import { createRequire } from 'module'
import { dirname, join } from 'path'

export const SCALE_PRS = 1200
export const SCALE_FILES = 1000
// Review queue at scale (#177 amendment): 1,000 open PRs (500 review requests, 500 authored) across 500 repositories.
export const QUEUE_SCALE_PRS = 1000
export const QUEUE_SCALE_REPOS = 500

const PR = {
  number: 186, title: 'PTY harness fixture PR', state: 'OPEN', author: { login: 'octocat' }, labels: [],
  reviewRequests: [], statusCheckRollup: [], reviewDecision: 'REVIEW_REQUIRED', updatedAt: '2026-06-13T00:00:00Z',
  isDraft: false, headRefName: 'feature/pty', baseRefName: 'main', assignees: [], body: 'Fixture body',
  mergeable: 'MERGEABLE', autoMergeRequest: null, url: 'https://github.com/o/r/pull/186',
}

/**
 * Install a stub `gh` into `<dir>/bin` and return that directory.
 * @param {string} dir scratch directory
 * @param {string} traceFile appended with `S <ms>` / `E <ms>` per gh process
 * @param {{ scale?: boolean }} [opts]
 */
export function installGhStub(dir, traceFile, { scale = false } = {}) {
  const binDir = join(dir, 'bin')
  mkdirSync(binDir, { recursive: true })
  const ghPath = join(binDir, 'gh')
  writeFileSync(ghPath, `#!/usr/bin/env node
const fs = require('fs')
const args = process.argv.slice(2)
const trace = ${JSON.stringify(traceFile)}
const SCALE = ${scale}
const BASE = ${JSON.stringify(PR)}
fs.appendFileSync(trace, 'S ' + Date.now() + '\\n')
process.on('exit', () => fs.appendFileSync(trace, 'E ' + Date.now() + '\\n'))
const out = value => { process.stdout.write(typeof value === 'string' ? value : JSON.stringify(value)); process.exit(0) }
const wait = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
const arg = name => { const hit = args.find(a => a.startsWith(name + '=')); return hit ? hit.slice(name.length + 1) : undefined }
const prAt = i => ({ ...BASE, number: ${SCALE_PRS} - i, title: SCALE ? 'Scale PR #' + (${SCALE_PRS} - i) + ' fixture' : BASE.title })
const node = pr => ({ __typename: 'PullRequest', ...pr, labels: { nodes: [] }, reviewRequests: { nodes: [] }, statusCheckRollup: { nodes: [] }, assignees: { nodes: [] } })
const diffFor = names => names.map(n => {
  const body = Array.from({ length: 12 }, (_, k) => ' const keep' + k + ' = ' + k).join('\\n')
  return 'diff --git a/src/' + n + '.js b/src/' + n + '.js\\n--- a/src/' + n + '.js\\n+++ b/src/' + n + '.js\\n@@ -1,13 +1,13 @@\\n' + body + '\\n-const old = 1\\n+const next = 2\\n'
}).join('')
const fileNames = () => SCALE ? Array.from({ length: ${SCALE_FILES} }, (_, i) => 'file' + String(i).padStart(4, '0')) : ['alpha', 'beta', 'gamma']
const patchFor = () => '@@ -1,13 +1,13 @@\\n' + Array.from({ length: 12 }, (_, k) => ' const keep' + k + ' = ' + k).join('\\n') + '\\n-const old = 1\\n+const next = 2'
wait(60) // a real gh call is never instant; keeps overlap measurable
// Per-file diff (#509): the file list by cursor, then one file's patch (gh has already applied the --jq select).
if (args[0] === 'api' && args[1] === 'graphql' && args.some(a => a.includes('files(first: $limit'))) {
  const names = fileNames()
  const first = Number(arg('limit') || 100)
  const start = Number(arg('after') || 0)
  const end = Math.min(names.length, start + first)
  out({ data: { repository: { pullRequest: { files: {
    totalCount: names.length, pageInfo: { hasNextPage: end < names.length, endCursor: String(end) },
    nodes: names.slice(start, end).map(n => ({ path: 'src/' + n + '.js', additions: 1, deletions: 1, changeType: 'MODIFIED' })),
  } } } } })
}
if (args[0] === 'api' && /\\/pulls\\/\\d+\\/files/.test(args[1] || '')) {
  const hit = /filename == "([^"]+)"/.exec(args.join(' '))
  if (!hit) out('')
  out(JSON.stringify({ filename: hit[1], status: 'modified', additions: 1, deletions: 1, patch: patchFor() }) + '\\n')
}
// Review queue (#177): the two aliased searches of fetchReviewQueueEvidence, paged by cursor like GitHub.
// Scale: ${QUEUE_SCALE_PRS / 2} review requests and ${QUEUE_SCALE_PRS / 2} authored PRs over ${QUEUE_SCALE_REPOS} repositories.
// Each read is logged to <trace>.queue as "<reviewAfter> <authoredAfter>" so the caller can prove every page was read.
if (args[0] === 'api' && args[1] === 'graphql' && args.some(a => a.includes('reviewRequested: search'))) {
  const half = SCALE ? ${QUEUE_SCALE_PRS / 2} : 1
  const first = Number(arg('limit') || 30)
  const PASSED = { state: 'SUCCESS', contexts: { totalCount: 1, nodes: [{ __typename: 'CheckRun', status: 'COMPLETED', conclusion: 'SUCCESS' }] } }
  const none = { pageInfo: { hasNextPage: false }, nodes: [] }
  const queueNode = (n, requested) => ({
    __typename: 'PullRequest', number: n + 1, title: 'Queue PR #' + (n + 1) + ' fixture', url: 'https://github.com/o/r/pull/' + (n + 1),
    state: 'OPEN', isDraft: false, updatedAt: '2026-06-13T00:00:00Z', headRefOid: 'a'.repeat(40), baseRefName: 'main',
    mergeable: 'MERGEABLE', reviewDecision: 'REVIEW_REQUIRED', additions: 3, deletions: 1, changedFiles: 2,
    files: { pageInfo: { hasNextPage: false }, nodes: [{ path: 'src/a.js', additions: 2, deletions: 1 }, { path: 'yarn.lock', additions: 1, deletions: 0 }] },
    repository: { nameWithOwner: 'scale' + (n % 50) + '/repo' + (n % ${QUEUE_SCALE_REPOS}) },
    author: { login: requested ? 'alice' : 'octocat', __typename: 'User' },
    reviewRequests: requested ? { pageInfo: { hasNextPage: false }, nodes: [{ requestedReviewer: { __typename: 'User', login: 'octocat' } }] } : none,
    latestOpinionatedReviews: none, reviewThreads: { totalCount: 0, pageInfo: { hasNextPage: false }, nodes: [] },
    commits: { nodes: [{ commit: { oid: 'a'.repeat(40), statusCheckRollup: PASSED } }] },
  })
  const page = (requested, after) => {
    const start = Number(after || 0)
    const end = Math.min(half, start + first)
    const nodes = []
    for (let i = start; i < end; i++) nodes.push(queueNode(requested ? i : half + i, requested))
    return { issueCount: half, pageInfo: { hasNextPage: end < half, endCursor: String(end) }, nodes }
  }
  fs.appendFileSync(trace + '.queue', (arg('reviewAfter') || '0') + ' ' + (arg('authoredAfter') || '0') + '\\n')
  out({ data: {
    viewer: { login: 'octocat' }, rateLimit: { remaining: 4999, cost: 1, resetAt: '2026-06-13T01:00:00Z' },
    reviewRequested: page(true, arg('reviewAfter')), authored: page(false, arg('authoredAfter')),
  } })
}
if (args.includes('--version')) out('gh version 2.0.0\\n')
if (args[0] === 'auth' && args[1] === 'token') out('stub-auth\\n')
if (args[0] === 'auth' && args[1] === 'status') out('github.com\\n  ✓ Logged in to github.com account octocat (stub)\\n')
if (args[0] === 'api' && args[1] === 'user') out('octocat\\n')
if (args[0] === 'api' && args[1] === 'graphql') {
  if (!SCALE) out({ data: { search: { nodes: [node(prAt(${SCALE_PRS} - BASE.number))] } } })
  const first = Number(arg('limit') || 100)
  const start = Number(arg('after') || 0)
  const end = Math.min(${SCALE_PRS}, start + first)
  const nodes = []
  for (let i = start; i < end; i++) nodes.push(node(prAt(i)))
  out({ data: { search: { nodes, pageInfo: { hasNextPage: end < ${SCALE_PRS}, endCursor: String(end) } } } })
}
if (args[0] === 'repo' && args[1] === 'view') out({ name: 'r', owner: { login: 'o' } })
if (args[0] === 'pr' && args[1] === 'list') out([BASE])
if (args[0] === 'pr' && args[1] === 'diff') out(diffFor(SCALE ? Array.from({ length: ${SCALE_FILES} }, (_, i) => 'file' + String(i).padStart(4, '0')) : ['alpha', 'beta', 'gamma']))
if (args[0] === 'pr' && args[1] === 'view') out({ ...BASE, reviews: [], files: [], additions: 3, deletions: 3, changedFiles: SCALE ? ${SCALE_FILES} : 3, mergeStateStatus: 'CLEAN', headRefOid: 'abc123' })
if (args[0] === 'api' && /\\/branches/.test(args[1] || '')) out([{ name: 'main', protected: true, commit: { sha: 'abc123' } }])
out([])
`, 'utf8')
  chmodSync(ghPath, 0o755)
  return binDir
}

/**
 * node-pty 1.1.0 ships its macOS prebuilt `spawn-helper` without the execute
 * bit (npm preserves the tarball mode), so every `pty.spawn` fails with
 * `posix_spawnp failed`. Restore the bit before the first spawn. No-op elsewhere.
 */
export function ensureSpawnHelperExecutable() {
  try {
    const prebuilds = join(dirname(createRequire(import.meta.url).resolve('node-pty/package.json')), 'prebuilds')
    if (!existsSync(prebuilds)) return
    for (const dir of readdirSync(prebuilds)) {
      const helper = join(prebuilds, dir, 'spawn-helper')
      if (existsSync(helper)) chmodSync(helper, 0o755)
    }
  } catch {
    // Reported by the spawn probe below if it actually matters.
  }
}

/** Probe node-pty with a trivial child. Returns null when it works, else the error message. */
export function nodePtyProblem(pty, cwd) {
  ensureSpawnHelperExecutable()
  try {
    const term = pty.spawn('/bin/sh', ['-c', 'exit 0'], {
      name: 'xterm-256color', cols: 80, rows: 24, cwd, env: { TERM: 'xterm-256color', PATH: process.env.PATH },
    })
    term.kill()
    return null
  } catch (error) {
    return error instanceof Error ? error.message : String(error)
  }
}

/** Whether the terminal behind a node-pty slave still echoes input (cooked mode): `stty -a` on that device. */
export function terminalEchoes(ptsName) {
  const fd = openSync(ptsName, constants.O_RDONLY | constants.O_NOCTTY)
  try {
    const result = spawnSync('stty', ['-a'], { stdio: [fd, 'pipe', 'pipe'], encoding: 'utf8' })
    if (result.status !== 0) throw new Error(`stty -a on ${ptsName} failed: ${result.stderr || result.error}`)
    return /(?:^|\s)echo(?:\s|$)/.test(result.stdout)
  } finally {
    closeSync(fd)
  }
}

/**
 * Wait until the app has put its terminal in raw mode (Ink does that when it attaches its key handler, after
 * the first paint). Before that the terminal is in cooked mode and the kernel echoes every key the test writes
 * straight into the app's output, between any two bytes of a frame still being written: a `?` echoed inside a
 * box-drawing character (3 bytes) decodes as U+FFFD ? U+FFFD, two columns wider than the app drew.
 * Write the first key only after this resolves.
 */
export async function waitForRawMode(term, label = 'the app puts the terminal in raw mode', timeoutMs = 10000) {
  const startedAt = Date.now()
  while (terminalEchoes(term.ptsName)) {
    if (Date.now() - startedAt > timeoutMs) throw new Error(`timed out waiting for ${label}: the terminal still echoes input`)
    await new Promise(resolve => setTimeout(resolve, 40))
  }
}

/** A PTY test cannot run. Fatal under CI (a skipped test must never look green); a local skip otherwise. */
export function skipOrFail(message) {
  if (process.env.CI) {
    process.stderr.write(`FAIL (CI): ${message}\n`)
    process.exit(1)
  }
  process.stdout.write(`skipped: ${message}\n`)
  process.exit(0)
}

/** Minimal terminal model: the subset of escapes Ink emits (cursor up, erase line/screen, home, CR/LF). */
export class TerminalScreen {
  constructor(cols, rows) { this.cols = cols; this.rows = rows; this.grid = Array.from({ length: rows }, () => Array(cols).fill(' ')); this.r = 0; this.c = 0; this.scrolls = 0; this.wraps = 0; this.autowrap = true; this.sgr = []; this.unhandled = new Set() }
  feed(data) {
    // A PTY may split an escape sequence across two chunks; hold the incomplete tail for the next one.
    // eslint-disable-next-line no-control-regex
    const tail = /\x1b(?:\[[0-9;?]*|\][^\x07]*)?$/.exec(`${this.pending ?? ''}${data}`)
    data = `${this.pending ?? ''}${data}`
    this.pending = tail ? tail[0] : ''
    if (tail) data = data.slice(0, tail.index)
    // eslint-disable-next-line no-control-regex
    const re = /\x1b\[([0-9;?]*)([A-Za-z])|\x1b[=>78]|\x1b\][^\x07]*\x07|([\s\S])/g
    for (const m of data.matchAll(re)) {
      if (m[2]) this.csi(m[1], m[2])
      else if (m[3] !== undefined) this.put(m[3])
    }
  }
  csi(params, cmd) {
    const n = Number(params) || 1
    if (cmd === 'm') this.sgr.push(params)
    else if ((cmd === 'h' || cmd === 'l') && params === '?7') this.autowrap = cmd === 'h'
    else if (cmd === 'C') this.c = Math.min(this.cols - 1, this.c + n)
    else if (cmd === 'D') this.c = Math.max(0, this.c - n)
    else if (cmd === 'X') this.grid[this.r].fill(' ', this.c, this.c + n)
    else if (!'hlJKHfABG'.includes(cmd)) this.unhandled.add(cmd + params)
    else if (cmd === 'A') this.r = Math.max(0, this.r - n)
    else if (cmd === 'B') this.r = Math.min(this.rows - 1, this.r + n)
    else if (cmd === 'G') this.c = Math.max(0, n - 1)
    else if (cmd === 'H' || cmd === 'f') {
      const [row, col] = params.split(';').map(Number)
      this.r = Math.min(this.rows - 1, (row || 1) - 1); this.c = (col || 1) - 1
    } else if (cmd === 'K') {
      if (params === '2') this.grid[this.r].fill(' ')
      else if (params === '1') this.grid[this.r].fill(' ', 0, this.c + 1)
      else this.grid[this.r].fill(' ', this.c)
    } else if (cmd === 'J') {
      if (params === '2' || params === '3') this.grid.forEach(row => row.fill(' '))
      else if (params === '' || params === '0') { this.grid[this.r].fill(' ', this.c); for (let i = this.r + 1; i < this.rows; i++) this.grid[i].fill(' ') }
    }
  }
  put(ch) {
    if (ch === '\r') this.c = 0
    else if (ch === '\n') this.lineFeed()
    else if (ch >= ' ') {
      if (this.c >= this.cols) {
        if (this.autowrap) { this.wraps += 1; this.c = 0; this.lineFeed() } else this.c = this.cols - 1
      }
      this.grid[this.r][this.c] = ch
      this.c += 1
    }
  }
  lineFeed() {
    if (this.r < this.rows - 1) { this.r += 1; return }
    this.scrolls += 1
    this.grid.shift(); this.grid.push(Array(this.cols).fill(' '))
  }
  /** A real terminal keeps the old cells (cropped/padded) on resize; the app must repaint what it needs. */
  resize(cols, rows) {
    const grid = Array.from({ length: rows }, (_, r) => Array.from({ length: cols }, (_, c) => this.grid[r]?.[c] ?? ' '))
    this.grid = grid; this.cols = cols; this.rows = rows
    this.r = Math.min(this.r, rows - 1); this.c = Math.min(this.c, cols - 1)
  }
  text() { return this.grid.map(row => row.join('').trimEnd()).join('\n') }
}

