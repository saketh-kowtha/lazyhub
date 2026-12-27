// gh spawns per journey (#622): drives the built dist/lazyhub.js in a PTY against the generated
// `perf` fake gh (test/perf/vitals-lib.js, one {t, args} line per call) and asserts the EXACT number
// of gh processes each journey starts. Every call is a child process, which is what costs on a
// 2-core machine, so a new or duplicated call fails this run instead of slipping in.
//
// Counts on main before #622 are kept in BEFORE so the reduction stays visible. To change an
// expected count, change EXPECTED here on purpose and say why in the PR: never raise one to make a
// run pass.
//
// Run: npm run build && node test/perf/gh-calls.js   (part of npm run test:perf)
import { existsSync } from 'fs'
import pty from 'node-pty'
import { nodePtyProblem, skipOrFail } from '../pty/fixtures.js'
import { BIN, DELAY_MS, ROOT, VitalsSession, sleep } from './vitals-lib.js'

/** gh calls per journey on main before #622. */
export const BEFORE = { startup: 5, 'open PR list': 3, 'open PR detail': 4, 'back to list': 0, 'issues list': 1, 'reopen PR list': 0 }

/**
 * gh calls per journey now, with what they are:
 * - startup: `gh --version`, `gh auth token` (bootstrap probes), then the Focus panes (assigned
 *   issues, my PRs, review requests).
 * - open PR list: the first page, which also carries the repository info the list needs (was a
 *   separate `gh repo view`), and the diff-file prefetch for the PR under the cursor (#482).
 * - open PR detail: `gh pr view`, branch protection and the head's check runs; the check runs reuse
 *   the head commit of the `pr view` in flight (was a second `pr view --json headRefOid`).
 * - back to list, reopen PR list: served from the cache.
 * - issues list: the first page.
 */
export const EXPECTED = { startup: 5, 'open PR list': 2, 'open PR detail': 3, 'back to list': 0, 'issues list': 1, 'reopen PR list': 0 }

/**
 * R4 #482: `d` from a PR detail waits on at most one gh call before the first diff line shows. The
 * detail prefetched the diff's file list, so the first content needs only the first file's patch.
 * Counted as the calls that started at least one simulated round trip before the content showed
 * (a call the content waited on did; one started after the content arrived cannot have).
 */
export const DIFF_CALLS_BEFORE_CONTENT = 1

const problem = nodePtyProblem(pty, ROOT)
if (problem) skipOrFail(`node-pty cannot spawn: ${problem}`)
if (!existsSync(BIN)) skipOrFail('dist/lazyhub.js is missing: run npm run build first')

const listData = text => /\b\d+ of 5000\b/.test(text)
const issueData = text => /\b\d+ of 2000\b/.test(text)
/** Short, argument-free description of a call for the failure message. */
const describe = c => {
  const query = (c.args.find(a => a.startsWith('query=')) ?? '').replace(/\s+/g, ' ').slice(6, 70)
  return `${c.args.slice(0, 3).filter(a => !a.startsWith('-')).join(' ')}${query ? ` ${query}` : ''}`
}

const session = new VitalsSession({ cols: 100, rows: 30 }).start()
const results = []
let since = 0
/** @type {string[] | null} */
let diffCritical = null
let diffFirstMs = 0
/** Run a journey, let its background reads settle, and count the gh calls it started. */
async function journey(name, run, settleMs = 2500) {
  const from = since
  await run()
  await sleep(settleMs)
  const calls = session.calls().filter(c => c.t >= from)
  since = Date.now()
  results.push({ name, count: calls.length, calls: calls.map(describe) })
}

try {
  await journey('startup', () => session.waitFor(text => text.includes('My open PRs'), 'the Focus screen'))
  await journey('open PR list', async () => { await session.press('gp'); await session.waitFor(listData, 'the PR list rows') })
  await journey('open PR detail', async () => { await session.press('\r'); await session.waitFor(text => !listData(text), 'the PR detail') }, 3500)
  await journey('back to list', async () => { await session.press('\x1b'); await session.waitFor(listData, 'the PR list after back') })
  await journey('issues list', async () => { await session.press('gi'); await session.waitFor(issueData, 'the issue list rows') })
  await journey('reopen PR list', async () => { await session.press('gp'); await session.waitFor(listData, 'the PR list again') })
  await session.press('\r')
  await session.waitFor(text => !listData(text), 'the PR detail again')
  await sleep(2500) // the detail's reads and its diff prefetch settle
  const pressedAt = Date.now()
  await session.press('d')
  // First content: the first file's patch (its hunk header comes with the patch text), not just the file bar.
  await session.waitFor(text => /@@ -1,\d+ \+1,\d+ @@/.test(text), 'the first diff hunk')
  const shownAt = Date.now()
  diffCritical = session.calls().filter(c => c.t >= pressedAt && c.t <= shownAt - DELAY_MS).map(describe)
  diffFirstMs = shownAt - pressedAt
} finally {
  await session.stop()
}

let failures = 0
process.stdout.write('gh calls per journey (fake gh, 300 ms/call)\n')
for (const r of results) {
  const want = EXPECTED[r.name]
  const ok = r.count === want
  if (!ok) failures += 1
  process.stdout.write(`  ${r.name.padEnd(16)} ${String(r.count).padStart(2)}  expected ${want}  (main before #622: ${BEFORE[r.name]})  ${ok ? 'ok' : 'FAIL'}\n`)
  if (!ok) for (const c of r.calls) process.stdout.write(`      ${c}\n`)
}
if (diffCritical) {
  const ok = diffCritical.length <= DIFF_CALLS_BEFORE_CONTENT
  if (!ok) failures += 1
  process.stdout.write(`  ${'d to first diff'.padEnd(16)} ${String(diffCritical.length).padStart(2)}  calls before content, at most ${DIFF_CALLS_BEFORE_CONTENT} (${Math.round(diffFirstMs)} ms)  ${ok ? 'ok' : 'FAIL'}\n`)
  if (!ok) for (const c of diffCritical) process.stdout.write(`      ${c}\n`)
} else {
  failures += 1
  process.stdout.write('  d to first diff: not measured  FAIL\n')
}
process.exit(failures ? 1 : 0)
