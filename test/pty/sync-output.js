// Synchronized output gate (#618): on a terminal that advertises DEC mode 2026, every begin-sync
// (ESC[?2026h) has its end-sync (ESC[?2026l) before the next begin, including across a forced resize,
// a crash and a SIGTERM, and the stream never ends inside a begin. CLEAR (#597) stays 0 with sync on.
// On an unlisted terminal no 2026 sequence is written at all.
import assert from 'assert/strict'
import { mkdtempSync } from 'fs'
import { tmpdir } from 'os'
import { delimiter, dirname, join } from 'path'
import pty from 'node-pty'
import { removeTempDir, stopTerminal } from './cleanup.js'
import { nodePtyProblem, skipOrFail, TerminalScreen } from './fixtures.js'
import { installShim } from '../support/gh-shim/shim.mjs'

const ROOT = new URL('../..', import.meta.url).pathname
const BIN = join(ROOT, 'dist', 'lazyhub.js')
const BSU = '\x1b[?2026h'
const ESU = '\x1b[?2026l'
// eslint-disable-next-line no-control-regex
const SYNC = /\x1b\[\?2026([hl])/g
// eslint-disable-next-line no-control-regex
const CLEAR = /\x1b\[[23]J/g

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

const ptyProblem = nodePtyProblem(pty, ROOT)
if (ptyProblem) skipOrFail(`node-pty cannot spawn in this shell: ${ptyProblem}`)

/**
 * Every begin is closed before the next begin, and the stream does not end inside a begin.
 * @param {string} stream
 * @param {string} label
 * @returns {number} the number of synchronized frames
 */
function assertBalanced(stream, label) {
  let open = false
  let frames = 0
  for (const [, kind] of stream.matchAll(SYNC)) {
    if (kind === 'h') {
      assert.equal(open, false, `${label}: a begin-sync while the previous frame was still open`)
      open = true
      frames += 1
    } else {
      open = false
    }
  }
  assert.equal(open, false, `${label}: the stream ends inside a begin-sync`)
  return frames
}

/**
 * Run one session; `act(term, screen, read)` drives it and returns once the app has exited or is
 * about to be stopped. Returns everything the PTY received.
 */
async function session(label, extraEnv, act) {
  const temp = mkdtempSync(join(tmpdir(), 'lazyhub-pty-sync-'))
  const stubBin = dirname(installShim(join(temp, 'bin'), 'pty'))
  const screen = new TerminalScreen(80, 24)
  let term
  let stream = ''
  try {
    term = pty.spawn(process.execPath, [BIN], {
      name: 'xterm-256color', cols: 80, rows: 24, cwd: ROOT,
      env: {
        PATH: `${stubBin}${delimiter}${process.env.PATH}`, HOME: temp, USER: process.env.USER || 'lazyhub',
        GHUI_REPO: 'saketh-kowtha/lazyhub', TERM: 'xterm-256color', COLORTERM: 'truecolor', NO_COLOR: '1',
        LAZYHUB_NO_DAEMON: '1', LAZYHUB_CACHE_DIR: join(temp, 'cache'), ...extraEnv,
      },
    })
    const exited = new Promise(resolve => term.onExit(resolve))
    term.onData(data => { stream += data; screen.feed(data) })
    const started = Date.now()
    while (!/Focus/.test(screen.text())) {
      if (Date.now() - started > 15000) throw new Error(`${label}: no first paint\n${screen.text()}`)
      await sleep(50)
    }
    await sleep(600) // Ink attaches its key handler after the first paint
    await act({ term, screen, read: () => stream, exited })
    await Promise.race([exited, sleep(3000)])
    return stream
  } finally {
    await stopTerminal(term)
    removeTempDir(temp)
  }
}

const keys = async (term, text) => { for (const k of text) { term.write(k); await sleep(120) } }
const SUPPORTED = { TERM_PROGRAM: 'WezTerm' }

// 1. Supported terminal: navigation, help, a forced resize, then q.
let clears = -1
const normal = await session('supported', SUPPORTED, async ({ term, read, exited }) => {
  const firstPaint = read().length
  await keys(term, 'jjjkk?\x1bjj\rj\x1b')
  await sleep(300)
  clears = (read().slice(firstPaint).match(CLEAR) || []).length
  term.resize(100, 30)
  await sleep(400)
  term.resize(80, 24)
  await sleep(400)
  await keys(term, 'jk')
  term.write('q')
  await Promise.race([exited, sleep(3000)])
})
const frames = assertBalanced(normal, 'supported terminal, resize and q')
assert.ok(frames > 10, `supported terminal: expected synchronized frames, saw ${frames}`)
assert.equal(clears, 0, `CLEAR gate with sync output on: ${clears} full-terminal clears after first paint`)
assert.ok(normal.lastIndexOf(ESU) > normal.lastIndexOf(BSU), 'supported terminal: no stray begin-sync at exit')

// 2. Supported terminal: an uncaught crash.
const crashed = await session('crash', { ...SUPPORTED, LAZYHUB_CRASH_TEST: '1' }, async ({ term, exited }) => {
  await keys(term, 'jj')
  term.write('\x1f')
  await Promise.race([exited, sleep(5000)])
})
assert.match(crashed, /LAZYHUB_CRASH_TEST crash/, 'the crash path ran')
assertBalanced(crashed, 'supported terminal, crash')

// 3. Supported terminal: SIGTERM.
const terminated = await session('sigterm', SUPPORTED, async ({ term, exited }) => {
  await keys(term, 'jj')
  term.kill('SIGTERM')
  await Promise.race([exited, sleep(5000)])
})
assertBalanced(terminated, 'supported terminal, SIGTERM')
assert.ok(terminated.includes('\x1b[?1049l'), 'SIGTERM restored the terminal')

// 4. Unlisted terminal (plain xterm-256color) and the kill switch: no 2026 sequence at all.
for (const [label, env] of [['unsupported TERM', {}], ['LAZYHUB_SYNC_OUTPUT=0', { ...SUPPORTED, LAZYHUB_SYNC_OUTPUT: '0' }]]) {
  const plain = await session(label, env, async ({ term, exited }) => {
    await keys(term, 'jjk?\x1b')
    term.write('q')
    await Promise.race([exited, sleep(3000)])
  })
  assert.equal((plain.match(SYNC) || []).length, 0, `${label}: wrote 2026 sequences`)
}

process.stdout.write(`PTY sync-output gate passed (${frames} synchronized frames, CLEAR ${clears})\n`)
