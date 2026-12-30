import assert from 'assert/strict'
import { spawnSync } from 'child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'fs'
import { createServer } from 'net'
import { tmpdir } from 'os'
import { dirname, join, delimiter } from 'path'
import pty from 'node-pty'
import { removeTempDir, stopTerminal, stopTmuxSession } from './cleanup.js'
import { nodePtyProblem, skipOrFail, TerminalScreen } from './fixtures.js'
import { installShim } from '../support/gh-shim/shim.mjs'
import { GH_STDERR } from '../../src/executor/gh-stderr-fixtures.js'

const ROOT = new URL('../..', import.meta.url).pathname
const BIN = join(ROOT, 'dist', 'lazyhub.js')

function installGhStub(dir) {
  // installShim returns the gh file; PATH needs its directory.
  return dirname(installShim(join(dir, 'bin'), 'pty'))
}

function stripAnsi(text) {
  return text
    .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '')
    .replace(/\x1b\][^\x07]*(?:\x07|\x1b\\)/g, '')
}

function waitForScreen(getText, pattern, label, timeoutMs = 8000) {
  const started = Date.now()
  return new Promise((resolve, reject) => {
    const tick = () => {
      const text = stripAnsi(getText())
      if (typeof pattern === 'string' ? text.includes(pattern) : pattern.test(text)) {
        resolve(text)
        return
      }
      if (Date.now() - started > timeoutMs) {
        reject(new Error(`Timed out waiting for ${label}\n--- screen ---\n${text.slice(-2000)}`))
        return
      }
      setTimeout(tick, 50)
    }
    tick()
  })
}

function spawnTerminal(env, args = [], { cols = 80, rows = 24 } = {}) {
  const term = pty.spawn(process.execPath, [BIN, ...args], {
    name: 'xterm-256color',
    cols,
    rows,
    cwd: ROOT,
    env,
  })
  const exited = new Promise(resolve => term.onExit(resolve))
  return {
    pid: term.pid,
    exited,
    write: data => term.write(data),
    resize: (cols, rows) => term.resize(cols, rows),
    kill: () => term.kill(),
    onData: cb => term.onData(cb),
    onExit: cb => term.onExit(cb),
  }
}

// The first frame paints before Ink has put stdin in raw mode and attached its
// key handler; keys sent in that window are dropped (slow CI runners hit it).
const settle = () => new Promise(resolve => setTimeout(resolve, 400))

function childEnv(stubBin, homeDir) {
  return {
    PATH: `${stubBin}${delimiter}${process.env.PATH}`,
    HOME: homeDir,
    USER: process.env.USER || 'lazyhub',
    GHUI_REPO: 'saketh-kowtha/lazyhub',
    TERM: 'xterm-256color',
    COLORTERM: 'truecolor',
    NO_COLOR: '1',
    LAZYHUB_NO_DAEMON: '1',
  }
}

async function waitForExit(term, timeoutMs = 3000) {
  return new Promise(resolve => {
    const done = setTimeout(() => resolve({ exitCode: null, signal: null }), timeoutMs)
    term.onExit(event => {
      clearTimeout(done)
      resolve(event)
    })
  })
}

async function runLazyhubFlow({ useTmux = false } = {}) {
  const temp = mkdtempSync(join(tmpdir(), 'lazyhub-pty-'))
  const stubBin = installGhStub(temp)
  let term
  let output = ''
  let tmuxSession = null
  const env = childEnv(stubBin, temp)

  try {
    if (useTmux) {
      const session = `lazyhub-pty-${Date.now()}-${process.pid}`
      tmuxSession = session
      // The tmux server inherits this process's env, and Ink renders only the final frame when CI is set.
      const command = `(unset CI GITHUB_ACTIONS; cd ${JSON.stringify(ROOT)} && PATH=${JSON.stringify(env.PATH)} HOME=${JSON.stringify(env.HOME)} USER=${JSON.stringify(env.USER)} GHUI_REPO=${env.GHUI_REPO} TERM=xterm-256color COLORTERM=truecolor NO_COLOR=1 LAZYHUB_NO_DAEMON=1 node ${JSON.stringify(BIN)} 2>${JSON.stringify(join(temp, 'tmux-stderr.log'))}); echo "lazyhub exited: $?"; sleep 60`
      const started = spawnSync('tmux', ['new-session', '-d', '-x', '80', '-y', '24', '-s', session, command])
      assert.equal(started.status, 0, started.stderr?.toString())
      const capture = () => {
        const result = spawnSync('tmux', ['capture-pane', '-pt', session])
        if (result.stdout.toString()) return result.stdout.toString()
        return `[tmux capture-pane status=${result.status} stderr=${result.stderr}; ls: ${spawnSync('tmux', ['ls']).stderr}${spawnSync('tmux', ['ls']).stdout}]`
      }
      try {
        await waitForScreen(capture, /Pull Requests|Focus|PTY harness fixture PR/, 'tmux startup')
      } catch (error) {
        const info = [['list-panes', '-a', '-F', '#{pane_pid} dead=#{pane_dead} cmd=#{pane_current_command} alt=#{alternate_on} #{pane_width}x#{pane_height}'], ['capture-pane', '-apq', '-t', session]]
          .map(args => `$ tmux ${args[0]}\n${spawnSync('tmux', args).stdout}`).join('\n')
        throw new Error(`${error.message}\n--- tmux diagnostics ---\n${info}\nstderr: ${existsSync(join(temp, 'tmux-stderr.log')) ? readFileSync(join(temp, 'tmux-stderr.log'), 'utf8') : '(none)'}\n${spawnSync('ps', ['-eo', 'pid,ppid,etime,args']).stdout.toString().split('\n').filter(l => /lazyhub|node|gh/.test(l)).join('\n')}\n${spawnSync('tmux', ['-V']).stdout}`)
      }
      spawnSync('tmux', ['send-keys', '-t', session, 'g'])
      await new Promise(resolve => setTimeout(resolve, 50))
      spawnSync('tmux', ['send-keys', '-t', session, 'p'])
      await waitForScreen(capture, /Pull Requests|PTY harness fixture PR/, 'tmux pane switch')
      spawnSync('tmux', ['send-keys', '-t', session, 'q'])
      return
    }

    term = spawnTerminal(env)
    term.onData(data => { output += data })

    await waitForScreen(() => output, /Focus|Pull Requests|PTY harness fixture PR/, 'startup')
    await settle()
    output = ''
    // g p: go to Pull Requests (digits are reserved for PR-detail sections)
    await sendUntil(() => writeChord(term, 'gp'), () => output, /Pull Requests|PTY harness fixture PR/, 'g p pull requests')
    // One fixture row: j/k move nothing, and Ink repaints only changed cells, so
    // there is no screen text to wait on. Send them and let the keys settle.
    term.write('j')
    await new Promise(resolve => setTimeout(resolve, 100))
    term.write('k')
    await new Promise(resolve => setTimeout(resolve, 100))
    output = ''
    // Resend Enter if the first one lands before the list has focus (slow CI runners).
    await sendUntil(() => term.write('\r'), () => output, /Fixture body/, 'Enter detail', { tries: 3, eachMs: 4000 })
    output = ''
    term.write('\x1b')
    await waitForScreen(() => output, /open.*closed.*merged/, 'Esc back')
    for (const [key, label] of [['gi', 'issues'], ['gb', 'branches'], ['ga', 'actions']]) {
      output = ''
      await writeChord(term, key)
      await waitForScreen(() => output, /Issues|Branches|Actions|Debug state fixture issue|main|CI/, `pane ${label}`)
    }
    term.write('q')
    await new Promise(resolve => {
      const done = setTimeout(resolve, 2000)
      term.onExit(() => { clearTimeout(done); resolve() })
    })
  } finally {
    await stopTerminal(term)
    if (tmuxSession) await stopTmuxSession(tmuxSession)
    removeTempDir(temp)
  }
}

// Keys sent while a slow runner is still wiring up Ink's stdin handler are dropped,
// and a dropped key leaves no output to wait on. Re-send an idempotent key until
// the screen reacts instead of guessing a startup delay.
async function sendUntil(send, getText, pattern, label, { tries = 4, eachMs = 2500 } = {}) {
  let last
  for (let attempt = 0; attempt < tries; attempt += 1) {
    await send()
    try { return await waitForScreen(getText, pattern, label, eachMs) } catch (error) { last = error }
  }
  throw last
}

// Two-key chords must arrive as separate key events (Ink would read "gp" as one string).
async function writeChord(term, chord) {
  for (const ch of chord) {
    term.write(ch)
    await new Promise(resolve => setTimeout(resolve, 50))
  }
}

// #315: `lazyhub owner/repo#N` opens the PR detail read-only; Esc returns to that repo's list.
async function runReferenceFlow() {
  const temp = mkdtempSync(join(tmpdir(), 'lazyhub-pty-ref-'))
  const stubBin = installGhStub(temp)
  const ghLog = join(temp, 'gh-calls.ndjson')
  let output = ''
  let term
  try {
    term = spawnTerminal({ ...childEnv(stubBin, temp), LAZYHUB_GH_LOG: ghLog }, ['saketh-kowtha/lazyhub#186'])
    term.onData(data => { output += data })
    await waitForScreen(() => output, /Fixture body/, 'PR detail opened by reference')
    assert.match(output, /estimate 6 lines · 3 files · ~1 min/)
    output = ''
    term.write('\x1b')
    await waitForScreen(() => output, /open.*closed.*merged/, 'Esc back to the PR list')
    term.write('q')
    await waitForExit(term)
    const { classifyGh } = await import(new URL('../../src/daemon/protocol.js', import.meta.url).href)
    const calls = readFileSync(ghLog, 'utf8').trim().split('\n').map(line => JSON.parse(line))
    assert.ok(calls.some(args => args[0] === 'pr' && args[1] === 'view'), 'PR detail was fetched')
    assert.deepEqual(calls.filter(args => classifyGh(args) === 'write'), [])
  } finally {
    await stopTerminal(term)
    removeTempDir(temp)
  }
}

// #517: a true first run (no config, no preselected repo) must reach Focus within
// 2 keys. The governance report is no longer a step in between.
async function runFirstRunFlow() {
  const temp = mkdtempSync(join(tmpdir(), 'lazyhub-pty-first-'))
  const stubBin = installGhStub(temp)
  let output = ''
  let term
  try {
    const { GHUI_REPO: _preselected, ...env } = childEnv(stubBin, temp)
    term = spawnTerminal(env)
    term.onData(data => { output += data })
    await waitForScreen(() => output, /Pick a repository to open/, 'first-run repository list')
    // NO_COLOR is honoured by the first-run screen too (E2).
    assert.doesNotMatch(output, /\x1b\[(?:3[0-7]|9[0-7]|4[0-7]|38|48)[;0-9]*m/, 'NO_COLOR: no colour codes on the first-run screen')
    await settle()
    output = ''
    term.write('\r') // key 1: open the highlighted repository
    const screen = await waitForScreen(() => output, /Focus|Pull Requests|PTY harness fixture PR/, 'Focus after one key')
    assert.doesNotMatch(screen, /Coverage \(|ungoverned|Enforcement/, 'no governance report before Focus')
    term.write('q')
    await waitForExit(term)
  } finally {
    await stopTerminal(term)
    removeTempDir(temp)
  }
}

// E1/E5: the first-run screen follows the terminal: ASCII glyphs under a non-UTF-8 locale, and no
// full-screen clear (Ink does that when a frame is as tall as the screen) on a short terminal.
async function runFirstRunTerminalFlow() {
  for (const { env: extra, cols, rows, check } of [
    { env: { LANG: 'C', LC_ALL: 'C' }, cols: 80, rows: 24, check: text => assert.doesNotMatch(text, /[^\x00-\x7f]/, 'LANG=C: first-run screen must be ASCII') },
    { env: {}, cols: 50, rows: 12, check: (text, raw) => assert.equal((raw.match(/\x1b\[[23]J/g) || []).length, 0, 'a 12-row terminal must not be cleared on every frame') },
    { env: {}, cols: 30, rows: 8, check: text => assert.match(text, /Terminal too small/) },
  ]) {
    const temp = mkdtempSync(join(tmpdir(), 'lazyhub-pty-firstterm-'))
    let term
    let output = ''
    try {
      const { GHUI_REPO: _preselected, ...env } = childEnv(installGhStub(temp), temp)
      term = spawnTerminal({ ...env, ...extra }, [], { cols, rows })
      term.onData(data => { output += data })
      await waitForScreen(() => output, /Pick a repository to open|Terminal too small/, `first run at ${cols}x${rows}`)
      await settle()
      check(stripAnsi(output), output)
      term.write('q')
      await waitForExit(term)
    } finally {
      await stopTerminal(term)
      removeTempDir(temp)
    }
  }
}

// E3: CI=true in a real terminal (dev containers, `act` shells) must not blank the UI: Ink only renders the final frame under CI.
async function runCiEnvFlow() {
  const temp = mkdtempSync(join(tmpdir(), 'lazyhub-pty-ci-'))
  let term
  let output = ''
  try {
    term = spawnTerminal({ ...childEnv(installGhStub(temp), temp), CI: 'true' })
    term.onData(data => { output += data })
    await waitForScreen(() => output, /Focus|Pull Requests|PTY harness fixture PR/, 'UI under CI=true in a terminal')
    term.write('q')
    await waitForExit(term)
  } finally {
    await stopTerminal(term)
    removeTempDir(temp)
  }
}

async function runCrashFlow() {
  const temp = mkdtempSync(join(tmpdir(), 'lazyhub-pty-crash-'))
  const stubBin = installGhStub(temp)
  let output = ''
  let term
  try {
    term = spawnTerminal({ ...childEnv(stubBin, temp), LAZYHUB_CRASH_TEST: '1' })
    term.onData(data => { output += data })
    await waitForScreen(() => output, /Focus|Pull Requests|PTY harness fixture PR/, 'crash flow startup')
    term.write('\x1f')
    const exit = await waitForExit(term)
    assert.equal(exit.exitCode, 1)
    assert.match(output, /LAZYHUB_CRASH_TEST crash/)
    assert.match(output, /lazyhub --debug-state/)
    assert.match(output, /\x1b\[\?1049l/)
  } finally {
    await stopTerminal(term)
    removeTempDir(temp)
  }
}

async function runDegradedFlow() {
  const temp = mkdtempSync(join(tmpdir(), 'lazyhub-pty-degraded-'))
  const stubBin = installGhStub(temp)
  const failFile = join(temp, 'gh-failed-once')
  let output = ''
  let term
  try {
    term = spawnTerminal({ ...childEnv(stubBin, temp), LAZYHUB_GH_FAIL_ONCE_FILE: failFile })
    term.onData(data => { output += data })
    await waitForScreen(() => output, /stub gh failure|rate limit|press r to retry/, 'degraded banner')
    await sendUntil(async () => term.write('r'), () => output, /PTY harness fixture PR/, 'degraded recovery')
    // The banner ellipsizes its message, never the retry hint.
    assert.match(stripAnsi(output), /press r to retry/)
    term.write('q')
    await waitForExit(term)
  } finally {
    await stopTerminal(term)
    removeTempDir(temp)
  }
}

async function runDayOneErrorFlow({ name, env, expected }) {
  const temp = mkdtempSync(join(tmpdir(), `lazyhub-pty-${name}-`))
  const stubBin = installGhStub(temp)
  let output = ''
  let term
  try {
    term = spawnTerminal({ ...childEnv(stubBin, temp), ...env })
    term.onData(data => { output += data })
    await waitForScreen(() => output, /Focus|Pull Requests/, `${name} startup`)
    await settle()
    await sendUntil(() => writeChord(term, 'gp'), () => output, expected, `${name} message`)
    term.write('q')
    await waitForExit(term)
  } finally {
    await stopTerminal(term)
    removeTempDir(temp)
  }
}

async function runPerfFlow() {
  const temp = mkdtempSync(join(tmpdir(), 'lazyhub-pty-perf-'))
  const stubBin = installGhStub(temp)
  const perfPath = join(temp, 'perf.ndjson')
  let output = ''
  let term
  try {
    term = spawnTerminal({ ...childEnv(stubBin, temp), LAZYHUB_PERF: '1', LAZYHUB_PERF_PATH: perfPath })
    term.onData(data => { output += data })
    await waitForScreen(() => output, /Focus|Pull Requests|PTY harness fixture PR/, 'perf startup')
    await settle()
    // keypress-render is recorded when App re-renders after a key, so use keys
    // that change App state (pane switches); j/k on a one-row list change nothing.
    for (let i = 0; i < 5; i += 1) {
      await writeChord(term, 'gp')
      await writeChord(term, 'gi')
    }
    await new Promise(resolve => setTimeout(resolve, 200))
    term.write('q')
    await waitForExit(term)
    assert.equal(existsSync(perfPath), true)
    const rows = readFileSync(perfPath, 'utf8').trim().split('\n').map(line => JSON.parse(line))
    assert.ok(rows.filter(row => row.type === 'input' && row.name === 'keypress-render').length >= 10)
  } finally {
    await stopTerminal(term)
    removeTempDir(temp)
  }
}

async function runSwrCacheFlow() {
  const temp = mkdtempSync(join(tmpdir(), 'lazyhub-pty-swr-'))
  const stubBin = installGhStub(temp)
  const cacheDir = join(temp, 'cache')
  let first
  let second
  let firstOutput = ''
  let secondOutput = ''
  try {
    first = spawnTerminal({ ...childEnv(stubBin, temp), LAZYHUB_CACHE_DIR: cacheDir })
    first.onData(data => { firstOutput += data })
    await waitForScreen(() => firstOutput, /PTY harness fixture PR/, 'cache warm')
    first.write('q')
    await waitForExit(first)

    second = spawnTerminal({ ...childEnv(stubBin, temp), LAZYHUB_CACHE_DIR: cacheDir, LAZYHUB_GH_LATENCY_MS: '5000' })
    second.onData(data => { secondOutput += data })
    // The cached frame must beat the (slow) fresh fetch: 5s of gh latency vs a 3s window.
    // Cold start itself is ~1s on a busy runner, so the window cannot be tighter.
    await waitForScreen(() => secondOutput, /PTY harness fixture PR/, 'stale cache first frame', 3000)
    second.write('q')
    await waitForExit(second)
  } finally {
    await stopTerminal(first)
    await stopTerminal(second)
    removeTempDir(temp)
  }
}

// Responsive layout: 120x40 -> 60x18 -> too small -> 120x40 on a real PTY, replayed through a
// terminal model. After each resize the frame must fit the new size (nothing wrapped, nothing
// from the previous geometry left behind) and the breakpoint must have changed.
async function waitUntil(check, label, timeoutMs = 8000) {
  const started = Date.now()
  for (;;) {
    const verdict = check()
    if (verdict === true) return
    if (Date.now() - started > timeoutMs) throw new Error(`Timed out waiting for ${label}\n--- screen ---\n${verdict}`)
    await new Promise(resolve => setTimeout(resolve, 50))
  }
}

async function runResizeFlow() {
  const temp = mkdtempSync(join(tmpdir(), 'lazyhub-pty-resize-'))
  const stubBin = installGhStub(temp)
  const screen = new TerminalScreen(120, 40)
  let term
  try {
    term = spawnTerminal(childEnv(stubBin, temp), [], { cols: 120, rows: 40 })
    // Frames the app wrote for the old size may still be in flight when the PTY is resized; a real
    // terminal shows those at the old geometry. The app's first answer to SIGWINCH (it switches
    // auto-wrap off) marks the point where the new geometry applies.
    let pendingSize = null
    term.onData(data => {
      if (pendingSize && data.includes('\x1b[?7l')) {
        const [head, ...rest] = data.split('\x1b[?7l')
        screen.feed(head)
        screen.resize(pendingSize.cols, pendingSize.rows)
        pendingSize = null
        screen.feed('\x1b[?7l' + rest.join('\x1b[?7l'))
        return
      }
      screen.feed(data)
    })
    const showing = (re, want = true) => () => (re.test(screen.text()) === want ? true : screen.text())
    await waitUntil(showing(/Focus|Pull Requests/), 'startup at 120x40')
    await settle()
    await sendUntil(() => writeChord(term, 'gp'), () => screen.text(), /PTY harness fixture PR/, 'PR list at 120x40')
    await waitUntil(showing(/o[‿_]o lazyhub/), 'sidebar at 120x40')
    // The footer paints in the same frame burst as the sidebar but a PTY may split that burst across chunks, so wait for it.
    await waitUntil(() => (screen.text().split('\n').some(l => /^─{120}$/.test(l.trim())) ? true : screen.text()), 'footer rule spans 120 columns')

    const resizeTo = (cols, rows) => {
      const wrapsBefore = screen.wraps
      pendingSize = { cols, rows }
      term.resize(cols, rows)
      return () => assert.equal(screen.wraps, wrapsBefore, `a line wider than ${cols} columns was written after resizing to ${cols}x${rows}`)
    }

    // shrink: the sidebar collapses to the tab strip and nothing wider than 60 columns is drawn
    const check60 = resizeTo(60, 18)
    await waitUntil(showing(/o[‿_]o lazyhub/, false), 'sidebar collapsed at 60x18')
    await waitUntil(showing(/#186/), 'PR list at 60x18')
    check60()
    assert.ok(screen.text().split('\n').every(l => [...l].length <= 60), 'every row fits 60 columns')

    // too small: one clear message instead of a broken frame
    const check30 = resizeTo(30, 8)
    await waitUntil(showing(/Terminal too small/), 'too-small message at 30x8')
    assert.match(screen.text(), /needs 40x10/)
    assert.doesNotMatch(screen.text(), /#186/, 'no list content behind the too-small message')
    check30()

    // grow back: the full layout returns, repainted at the new width
    const check120 = resizeTo(120, 40)
    await waitUntil(showing(/o[‿_]o lazyhub/), 'sidebar restored at 120x40')
    await waitUntil(showing(/Terminal too small/, false), 'too-small message cleared')
    await waitUntil(() => (screen.text().split('\n').some(l => /^─{120}$/.test(l.trim())) ? true : screen.text()), 'footer rule repainted at 120 columns')
    check120()

    term.write('q')
    await waitForExit(term)
  } finally {
    await stopTerminal(term)
    removeTempDir(temp)
  }
}

// #491: the first frame must not wait on the background helper. The helper's socket is a listener that
// accepts and never answers, which is the worst case for a probe that blocks the launcher. Cold start to first
// frame is measured with the helper disabled and with the hung one; the difference must stay small, and the probe
// must still happen (after the frame), so the check cannot pass by never looking for the helper.
async function coldStartMs({ hungHelper }) {
  const temp = mkdtempSync(join(tmpdir(), 'lh-'))
  const stubBin = installGhStub(temp)
  const env = childEnv(stubBin, temp)
  let probes = 0
  let helper = null
  const held = new Set()
  let term
  let output = ''
  try {
    if (hungHelper) {
      delete env.LAZYHUB_NO_DAEMON
      const dir = join(temp, '.config', 'lazyhub')
      mkdirSync(dir, { recursive: true, mode: 0o700 })
      helper = createServer(socket => { probes += 1; held.add(socket); socket.on('error', () => {}) })
      await new Promise((resolve, reject) => { helper.once('error', reject); helper.listen(join(dir, 'daemon.sock'), resolve) })
    }
    const started = Date.now()
    term = spawnTerminal(env)
    term.onData(data => { output += data })
    await waitForScreen(() => output, /Focus|PTY harness fixture PR/, `cold start (${hungHelper ? 'hung helper' : 'no helper'})`)
    const ms = Date.now() - started
    if (hungHelper) await waitUntil(() => (probes > 0 ? true : 'the launcher never probed the helper'), 'the background probe after the first frame')
    term.write('q')
    await waitForExit(term)
    return { ms, probes }
  } finally {
    await stopTerminal(term)
    for (const socket of held) socket.destroy()
    helper?.close()
    removeTempDir(temp)
  }
}

async function runColdStartFlow() {
  const median = values => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]
  const runs = { base: [], hung: [] }
  for (let i = 0; i < 3; i += 1) {
    runs.base.push((await coldStartMs({ hungHelper: false })).ms)
    const hung = await coldStartMs({ hungHelper: true })
    assert.ok(hung.probes >= 1, 'the helper was probed')
    runs.hung.push(hung.ms)
  }
  const base = median(runs.base)
  const hung = median(runs.hung)
  process.stdout.write(`PTY cold start to first frame: no helper ${base} ms, hung helper ${hung} ms (runs: ${runs.base.join('/')} vs ${runs.hung.join('/')})\n`)
  // A launcher that awaited the probe and the spawn window would add seconds; noise is a few hundred ms.
  assert.ok(hung - base < 1000, `a hung helper delayed the first frame by ${hung - base} ms`)
}

// #463: Enter on a failed PR check opens the log viewer on its failure excerpt; f shows the full log and back.
async function runFailedLogFlow() {
  const temp = mkdtempSync(join(tmpdir(), 'lazyhub-pty-faillog-'))
  const stubBin = installGhStub(temp)
  const screen = new TerminalScreen(100, 40)
  let term
  try {
    term = spawnTerminal({ ...childEnv(stubBin, temp), LAZYHUB_GH_FAILED_CHECK: '1' }, [], { cols: 100, rows: 40 })
    term.onData(data => screen.feed(data))
    const showing = (re, want = true) => () => (re.test(screen.text()) === want ? true : screen.text())
    await waitUntil(showing(/Focus/), 'failed-log flow startup')
    await settle()
    await sendUntil(() => writeChord(term, 'gp'), () => screen.text(), /PTY harness fixture PR/, 'PR list for the failed-log flow')
    // Enter opens the plain PR detail even when CI is failing (smart Enter is opt-in, #314).
    // Resend Enter if the first one lands before the list has focus (slow CI runners).
    await sendUntil(() => term.write('\r'), () => screen.text(), /Fixture body/, 'Enter opens the PR detail', { tries: 3, eachMs: 4000 })
    assert.doesNotMatch(screen.text(), /Failure excerpt/, 'the log is not opened by Enter')
    // The #463 path from detail: c -> checks mode -> Enter opens the failure excerpt first.
    term.write('c')
    await waitUntil(showing(/\[Ctrl\+R\] re-run/), 'checks mode')
    await sendUntil(() => term.write('\r'), () => screen.text(), /Failure excerpt/, 'the failure excerpt opens first', { tries: 3, eachMs: 4000 })
    // The excerpt frame can paint before the log text loads; wait for it (slow CI runners).
    await waitUntil(showing(/AssertionError/), 'the failed-step log text is shown first')
    assert.doesNotMatch(screen.text(), /RUN {2}v3\.2\.4/, 'the full log is not shown yet')
    term.write('f')
    await waitUntil(showing(/RUN {2}v3\.2\.4/), 'f shows the full log')
    assert.doesNotMatch(screen.text(), /Failure excerpt/)
    term.write('f')
    await waitUntil(showing(/Failure excerpt/), 'f returns to the excerpt')
    term.write('\x1b')
    await waitUntil(showing(/Failure excerpt/, false), 'Esc closes the viewer')
    term.write('\x1b')
    await waitUntil(showing(/\[Ctrl\+R\] re-run/, false), 'Esc leaves checks mode')
    // #359: f on the PR opens "Why is CI red?" with the failing check, step, excerpt and an explicit unknown for the rest.
    term.write('f')
    await waitUntil(showing(/Why is CI red\?/), 'f opens Why is CI red')
    await waitUntil(showing(/failing step: Run npm test/), 'the failing step is shown')
    assert.match(screen.text(), /test \(20\)/)
    // The excerpt and the base-branch comparison arrive after the step ("still loading").
    await waitUntil(showing(/AssertionError/), 'the log excerpt is shown')
    await waitUntil(showing(/unknown/), 'what could not be determined is labelled unknown')
    term.write('\x1b')
    await waitUntil(showing(/Why is CI red\?/, false), 'Esc closes the view')
    term.write('q')
    await waitForExit(term)
  } finally {
    await stopTerminal(term)
    removeTempDir(temp)
  }
}

// #279: Focus -> PR -> detail -> back -> issue -> detail -> back with real stdin. Coming back must
// restore the section, the selected row and the scroll position. 30 rows per section forces the window
// to scroll; `G` selects the last one so the first rows are provably out of view.
async function runFocusReturnFlow({ cols, rows, single = false }) {
  const temp = mkdtempSync(join(tmpdir(), 'lazyhub-pty-focus-'))
  const stubBin = installGhStub(temp)
  const screen = new TerminalScreen(cols, rows)
  const label = `${cols}x${rows}`
  let term
  try {
    term = spawnTerminal({ ...childEnv(stubBin, temp), LAZYHUB_GH_MANY: '30' }, [], { cols, rows })
    term.onData(data => screen.feed(data))
    const showing = (re, want = true) => () => (re.test(screen.text()) === want ? true : screen.text())
    const key = async (k, pause = 120) => { term.write(k); await new Promise(resolve => setTimeout(resolve, pause)) }
    // The row under the cursor: the marker and the number on one line.
    const selected = number => new RegExp(`▸\\s+#${number}\\b`)
    // The text of one dashboard section (its title row to its bottom border), since every section lists numbers.
    const sectionOf = title => {
      const lines = screen.text().split('\n')
      const start = lines.findIndex(l => l.includes(title))
      const end = lines.findIndex((l, i) => i > start && l.includes('╰'))
      return start < 0 ? '' : lines.slice(start, end < 0 ? undefined : end).join('\n')
    }

    await waitUntil(showing(/Focus/), `${label}: Focus on start`)
    await settle()
    await waitUntil(showing(selected(300)), `${label}: first PR selected on Focus`)

    // Section 1 (PRs): jump to the last row, so the window has scrolled away from the top.
    await key('G')
    await waitUntil(showing(selected(329)), `${label}: last PR selected`)
    assert.doesNotMatch(sectionOf('Review requested'), /#300\b/, `${label}: the window scrolled past the first PR`)
    const prView = screen.text()

    await key('\r')
    await waitUntil(showing(/Fixture body 329|#329 Fixture PR 329/), `${label}: the last PR opened in detail`)
    await key('\x1b')
    await waitUntil(showing(selected(329)), `${label}: PR row restored after Esc`)
    assert.doesNotMatch(sectionOf('Review requested'), /#300\b/, `${label}: PR scroll position restored`)
    assert.equal(screen.text().split('\n').find(l => selected(329).test(l)), prView.split('\n').find(l => selected(329).test(l)), `${label}: same row text`)

    // Section 3 (issues): same dance.
    await key(']')
    await key(']')
    if (single) await waitUntil(showing(/section 3\/3/), `${label}: one-section mode shows section 3/3`)
    await waitUntil(showing(selected(400)), `${label}: first issue selected in section 3`)
    await key('G')
    await waitUntil(showing(selected(429)), `${label}: last issue selected`)
    assert.doesNotMatch(sectionOf('Assigned issues'), /#400\b/, `${label}: the window scrolled past the first issue`)
    await key('\r')
    await waitUntil(showing(/Fixture issue body 429|#429 Fixture issue 429/), `${label}: the last issue opened in detail`)
    await key('\x1b')
    await waitUntil(showing(selected(429)), `${label}: issue row restored after Esc`)
    assert.doesNotMatch(sectionOf('Assigned issues'), /#400\b/, `${label}: issue scroll position restored`)
    if (single) assert.match(screen.text(), /section 3\/3/, `${label}: section 3 restored`)

    // The PR section kept its own selection while the issue section was active.
    await key('[')
    await key('[')
    await waitUntil(showing(selected(329)), `${label}: PR selection kept after visiting the issue section`)

    term.write('q')
    await waitForExit(term)
  } finally {
    await stopTerminal(term)
    removeTempDir(temp)
  }
}

// #485: key ownership with real stdin. `M` is the merged filter in the PR list (auto-merge moved into the
// merge picker, #448), and while the search box owns the keyboard, pane keys (`a` approve, `m` merge, `q`
// quit, `M`) are text: no confirm dialog opens, the app does not quit, and Esc hands the keys back.
async function runKeyOwnershipFlow() {
  const temp = mkdtempSync(join(tmpdir(), 'lazyhub-pty-keyown-'))
  const stubBin = installGhStub(temp)
  const screen = new TerminalScreen(120, 40)
  let term
  try {
    term = spawnTerminal(childEnv(stubBin, temp), [], { cols: 120, rows: 40 })
    term.onData(data => screen.feed(data))
    const showing = (re, want = true) => () => (re.test(screen.text()) === want ? true : screen.text())
    await waitUntil(showing(/Focus/), 'key-ownership flow startup')
    await settle()
    await sendUntil(() => writeChord(term, 'gp'), () => screen.text(), /PTY harness fixture PR/, 'PR list for the key-ownership flow')

    // M is the merged filter, never the auto-merge confirmation.
    term.write('M')
    await new Promise(resolve => setTimeout(resolve, 400))
    assert.doesNotMatch(screen.text(), /auto-merge/i, 'M must not open the auto-merge confirmation')
    term.write('O')
    await waitUntil(showing(/PTY harness fixture PR/), 'the open filter is back')

    // The search box owns the keyboard: pane keys are typed, not run.
    // Wait for the box itself rather than a fixed delay; a resent `/` is harmless once it is open.
    await sendUntil(() => term.write('/'), () => screen.text(), /Search pull requests/, 'the search box opens')
    for (const ch of 'qamM') term.write(ch)
    await waitUntil(showing(/qamM/), 'pane keys are typed into the search box')
    assert.doesNotMatch(screen.text(), /Approve PR|Merge PR|auto-merge/i, 'no write dialog opened under the search box')
    term.write('\x1b')
    await waitUntil(showing(/qamM/, false), 'Esc closes the search box')
    await waitUntil(showing(/Pull Requests/), 'the app is still running on the PR list')

    term.write('q')
    await waitForExit(term)
  } finally {
    await stopTerminal(term)
    removeTempDir(temp)
  }
}

// #314: the issue list state filter is remembered per repository across launches ([state] issueFilters).
async function runRememberedFilterFlow() {
  const temp = mkdtempSync(join(tmpdir(), 'lazyhub-pty-remember-'))
  const stubBin = installGhStub(temp)
  let term
  try {
    for (const [launch, want] of [[1, /filter: open/], [2, /filter: closed/]]) {
      const screen = new TerminalScreen(100, 30)
      term = spawnTerminal(childEnv(stubBin, temp), [], { cols: 100, rows: 30 })
      term.onData(data => screen.feed(data))
      const showing = (re) => () => (re.test(screen.text()) ? true : screen.text())
      await waitUntil(showing(/Focus/), `remembered-filter launch ${launch}`)
      await settle()
      await sendUntil(() => writeChord(term, 'gi'), () => screen.text(), want, `launch ${launch}: issue list opens on ${want}`)
      if (launch === 1) {
        await sendUntil(() => term.write('C'), () => screen.text(), /filter: closed/, 'C shows closed issues')
      }
      term.write('q')
      await waitForExit(term)
      await stopTerminal(term)
      term = null
    }
  } finally {
    await stopTerminal(term)
    removeTempDir(temp)
  }
}

// #314: `v` marks PR rows and `y` copies every marked link at once; Esc clears the marks.
// The clipboard tools are stubs in the temp bin that write what they get to a file.
async function runMultiMarkFlow() {
  const temp = mkdtempSync(join(tmpdir(), 'lazyhub-pty-marks-'))
  const stubBin = installGhStub(temp)
  const clip = join(temp, 'clipboard.txt')
  for (const name of ['pbcopy', 'xclip', 'xsel']) {
    writeFileSync(join(stubBin, name), `#!/bin/sh\ncat > ${JSON.stringify(clip)}\n`)
    chmodSync(join(stubBin, name), 0o755)
  }
  const screen = new TerminalScreen(120, 30)
  let term
  try {
    term = spawnTerminal({ ...childEnv(stubBin, temp), LAZYHUB_GH_MANY: '3' }, [], { cols: 120, rows: 30 })
    term.onData(data => screen.feed(data))
    const showing = (re, want = true) => () => (re.test(screen.text()) === want ? true : screen.text())
    await waitUntil(showing(/Focus/), 'multi-mark flow startup')
    await settle()
    // Wait for the PR pane's status-bar label: Focus may list the same fixture PRs, so a title alone can
    // match before `g p` has switched panes. The first `v` is resent until it lands (slow runners).
    await sendUntil(() => writeChord(term, 'gp'), () => screen.text(), /⎇ {2}Pull Requests[\s\S]*Fixture PR 302|Fixture PR 302[\s\S]*⎇ {2}Pull Requests/, 'PR list for the multi-mark flow')
    await sendUntil(() => term.write('v'), () => screen.text(), /1 marked/, 'v marks the first row')
    term.write('v')
    await waitUntil(showing(/2 marked/), 'v marks the second row')
    assert.doesNotMatch(screen.text(), /\[Enter\] confirm/, 'marking never prompts')
    term.write('y')
    await waitUntil(showing(/Copied 2 links/), 'y copies the marked links')
    assert.equal(readFileSync(clip, 'utf8'), 'https://github.com/saketh-kowtha/lazyhub/pull/300\nhttps://github.com/saketh-kowtha/lazyhub/pull/301')
    term.write('\x1b')
    await waitUntil(showing(/marks cleared/), 'Esc clears the marks')
    assert.doesNotMatch(screen.text(), /\d marked/)
    term.write('q')
    await waitForExit(term)
  } finally {
    await stopTerminal(term)
    removeTempDir(temp)
  }
}

// The same flow inside a real terminal emulator (tmux), which crops and reflows like a user's terminal.
async function runTmuxResizeFlow() {
  const temp = mkdtempSync(join(tmpdir(), 'lazyhub-pty-tmuxresize-'))
  const stubBin = installGhStub(temp)
  const env = childEnv(stubBin, temp)
  const session = `lazyhub-resize-${Date.now()}-${process.pid}`
  const tmux = (...args) => spawnSync('tmux', args).stdout.toString()
  const command = `(unset CI GITHUB_ACTIONS; cd ${JSON.stringify(ROOT)} && PATH=${JSON.stringify(env.PATH)} HOME=${JSON.stringify(env.HOME)} USER=${JSON.stringify(env.USER)} GHUI_REPO=${env.GHUI_REPO} TERM=xterm-256color COLORTERM=truecolor NO_COLOR=1 LAZYHUB_NO_DAEMON=1 node ${JSON.stringify(BIN)} 2>${JSON.stringify(join(temp, 'tmux-stderr.log'))}); sleep 60`
  try {
    const started = spawnSync('tmux', ['new-session', '-d', '-x', '120', '-y', '40', '-s', session, command])
    assert.equal(started.status, 0, started.stderr?.toString())
    const capture = () => tmux('capture-pane', '-p', '-t', session)
    const frameFits = (cols, rows) => {
      const lines = capture().replace(/\n$/, '').split('\n')
      return lines.length <= rows && lines.every(l => [...l].length <= cols) ? true : capture()
    }
    await waitForScreen(capture, /Focus|Pull Requests/, 'tmux startup at 120x40')
    await waitForScreen(capture, /o[‿_]o lazyhub/, 'tmux sidebar at 120x40')
    for (const [cols, rows, want, absent] of [[60, 18, /Pull Requests|Focus/, /o[‿_]o lazyhub/], [81, 24, /o[‿_]o lazyhub/, /Terminal too small/], [50, 15, /Pull Requests|Focus/, /o[‿_]o lazyhub/], [120, 40, /o[‿_]o lazyhub/, /Terminal too small/]]) {
      tmux('resize-window', '-t', session, '-x', String(cols), '-y', String(rows))
      await waitForScreen(capture, want, `tmux ${cols}x${rows}`)
      await waitUntil(() => (absent.test(capture()) ? capture() : true), `tmux ${cols}x${rows}: stale content gone`)
      await waitUntil(() => frameFits(cols, rows), `tmux ${cols}x${rows}: frame fits`)
    }
    // rapid repeated resizes settle on the final size
    for (const [cols, rows] of [[100, 30], [55, 16], [90, 26], [70, 20], [120, 40]]) {
      tmux('resize-window', '-t', session, '-x', String(cols), '-y', String(rows))
      await new Promise(resolve => setTimeout(resolve, 20))
    }
    await waitUntil(() => (/o[‿_]o lazyhub/.test(capture()) ? true : capture()), 'tmux settled at 120x40 after a resize burst')
    await waitUntil(() => frameFits(120, 40), 'tmux frame fits after a resize burst')
    spawnSync('tmux', ['send-keys', '-t', session, 'q'])
  } finally {
    await stopTmuxSession(session)
    removeTempDir(temp)
  }
}

const ptyProblem = nodePtyProblem(pty, ROOT)
if (ptyProblem) skipOrFail(`node-pty cannot spawn in this shell: ${ptyProblem}`)

// E3: without a terminal on stdin or stdout the TUI must not start: a one-line cause on stderr, nothing on stdout, exit 1.
async function runNonTtyFlow() {
  const temp = mkdtempSync(join(tmpdir(), 'lazyhub-pty-nontty-'))
  try {
    const env = childEnv(installGhStub(temp), temp)
    for (const stdio of [['ignore', 'pipe', 'pipe'], ['pipe', 'pipe', 'pipe']]) {
      const r = spawnSync(process.execPath, [BIN], { env, cwd: ROOT, stdio, input: stdio[0] === 'pipe' ? '' : undefined, timeout: 10000 })
      assert.equal(r.status, 1, `non-TTY launch must exit 1 (got ${r.status}, signal ${r.signal})`)
      assert.equal(r.stdout.length, 0, `non-TTY launch must print nothing on stdout: ${JSON.stringify(String(r.stdout).slice(0, 80))}`)
      assert.match(String(r.stderr), /needs a terminal/)
    }
  } finally {
    removeTempDir(temp)
  }
}

// E6: q (and Ctrl+C) must end the process and give the terminal back, with the editor socket enabled (the default).
async function runQuitFlow() {
  for (const key of ['q', '\x03']) {
    // A short HOME: a unix socket path over ~104 bytes cannot bind, which would silently turn the editor socket off.
    const temp = mkdtempSync(join(existsSync('/tmp') ? '/tmp' : tmpdir(), 'lhq-'))
    let term
    let output = ''
    try {
      term = spawnTerminal(childEnv(installGhStub(temp), temp))
      term.onData(data => { output += data })
      await waitForScreen(() => output, /Focus|Pull Requests|PTY harness fixture PR/, 'startup')
      await settle()
      const exited = new Promise(resolve => term.onExit(resolve))
      term.write(key)
      const event = await Promise.race([exited, new Promise(resolve => setTimeout(() => resolve(null), 4000))])
      assert.ok(event, `${JSON.stringify(key)} must end the process within 4s (it hung with the editor socket open)`)
      assert.equal(event.exitCode, 0)
      assert.ok(output.includes('\x1b[?1049l'), 'the alternate screen must be left')
      assert.equal(existsSync(join(temp, '.lazyhub-socket')), false, 'the socket pointer must be removed on quit')
      assert.deepEqual(existsSync(join(temp, '.config', 'lazyhub', 'run')) ? readdirSync(join(temp, '.config', 'lazyhub', 'run')) : [], [], 'no socket or token files may be left behind')
    } finally {
      await stopTerminal(term)
      removeTempDir(temp)
    }
  }
}

await runLazyhubFlow()
await runQuitFlow()
await runCiEnvFlow()
await runNonTtyFlow()
await runReferenceFlow()
await runFirstRunFlow()
await runFirstRunTerminalFlow()
await runCrashFlow()
await runDegradedFlow()
await runDayOneErrorFlow({
  name: 'not-signed-in',
  env: { LAZYHUB_GH_STUB_STDERR: GH_STDERR.not_signed_in.stderr, LAZYHUB_GH_STUB_EXIT: '4' },
  expected: /You are not signed in to GitHub/,
})
await runDayOneErrorFlow({
  name: 'empty-queue',
  env: { LAZYHUB_GH_STUB_EMPTY: '1' },
  expected: /No open pull requests/,
})
await runPerfFlow()
await runSwrCacheFlow()
await runResizeFlow()
await runColdStartFlow()
await runFailedLogFlow()
await runKeyOwnershipFlow()
await runRememberedFilterFlow()
await runMultiMarkFlow()
await runFocusReturnFlow({ cols: 100, rows: 40 })
await runFocusReturnFlow({ cols: 80, rows: 24 })
await runFocusReturnFlow({ cols: 60, rows: 16, single: true })
await import('./clear.js') // CLEAR gate (#597): runs its 50-key session on import
await import('./layers.js') // WARM-GH gate (#597 V3): overlays and back-navigation spawn no gh
await import('./alpha-journey.js') // Review Alpha gate (#295): the read-only maintainer journey, runs on import
await import('./claims.js') // claims check (#361): fixture PR, every status with evidence, AI pass fails closed, hostile text
await import('./sync-output.js') // synchronized output gate (#618): begin/end-sync always paired, runs on import
await import('./echo.js') // key echo check (#295): no key is echoed into a frame once waitForRawMode resolves
await import('./keypaths.js') // key paths (#485): checks re-run, command palette, a text box owns g, real stdin
await import('./explorer.js') // explorer split (#790): layout at 120, 80 and 60 columns, no overflow
await import('./frame-guard.js') // frame integrity (27.0.5 polish): main screens at 80x24 and 120x40 fit, footer is one row, nothing left behind after a toggle

if (spawnSync('tmux', ['-V']).status === 0) {
  await runLazyhubFlow({ useTmux: true })
  await runTmuxResizeFlow()
} else if (process.env.CI) {
  // CI installs tmux on Linux; macOS runners do not and the tmux flow is Linux-only coverage.
  if (process.platform === 'linux') skipOrFail('tmux is not installed but the CI job installs it')
  process.stdout.write('tmux not installed on this runner; skipped tmux PTY smoke flow\n')
} else {
  process.stdout.write('tmux not installed; skipped tmux PTY smoke flow\n')
}

process.stdout.write('PTY E2E passed\n')
