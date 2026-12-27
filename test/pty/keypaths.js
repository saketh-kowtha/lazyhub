// Key paths with real stdin (#485 R7): the keys a hint names do what the hint says, on the built
// binary in a pseudo-terminal, against the fixture gh. Runs on import from run.js.
//  1. checks mode: the hint names Ctrl+R for re-run; Ctrl+R asks first and Esc writes nothing (#445);
//  2. command palette: its footer is the registry's, Ctrl+N moves, Tab fills, Esc closes (#449);
//  3. a text box owns the keyboard: `g` then `p` typed into the PR search box are text, no which-key
//     popup opens and the pane does not change (#689).
import assert from 'assert/strict'
import { existsSync, mkdtempSync, readFileSync } from 'fs'
import { tmpdir } from 'os'
import { delimiter, dirname, join } from 'path'
import pty from 'node-pty'
import { removeTempDir, stopTerminal } from './cleanup.js'
import { nodePtyProblem, skipOrFail, TerminalScreen, waitForRawMode } from './fixtures.js'
import { installShim } from '../support/gh-shim/shim.mjs'

const ROOT = new URL('../..', import.meta.url).pathname
const BIN = join(ROOT, 'dist', 'lazyhub.js')
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

const ptyProblem = nodePtyProblem(pty, ROOT)
if (ptyProblem) skipOrFail(`node-pty cannot spawn in this shell: ${ptyProblem}`)

/** Start the built app on a fixture gh; resolves once the terminal is in raw mode. */
async function start(name, extraEnv = {}) {
  const temp = mkdtempSync(join(tmpdir(), `lazyhub-pty-keypath-${name}-`))
  const stubBin = dirname(installShim(join(temp, 'bin'), 'pty'))
  const ghLog = join(temp, 'gh.log')
  const screen = new TerminalScreen(110, 36)
  const term = pty.spawn(process.execPath, [BIN], {
    name: 'xterm-256color', cols: 110, rows: 36, cwd: ROOT,
    env: {
      PATH: `${stubBin}${delimiter}${process.env.PATH}`, HOME: temp, USER: process.env.USER || 'lazyhub',
      GHUI_REPO: 'saketh-kowtha/lazyhub', TERM: 'xterm-256color', COLORTERM: 'truecolor', NO_COLOR: '1',
      LAZYHUB_NO_DAEMON: '1', LAZYHUB_GH_LOG: ghLog, ...extraEnv,
    },
  })
  term.onData(data => screen.feed(data))
  const ghCalls = () => (existsSync(ghLog) ? readFileSync(ghLog, 'utf8') : '')
  const waitFor = async (pattern, label, want = true, timeoutMs = 10000) => {
    const started = Date.now()
    while (pattern.test(screen.text()) !== want) {
      if (Date.now() - started > timeoutMs) throw new Error(`[keypaths ${name}] timed out waiting for ${label}\n${screen.text()}`)
      await sleep(50)
    }
  }
  // Resend a key until the screen shows its effect (the first key can land before focus settles on slow runners).
  const sendUntil = async (keys, pattern, label) => {
    for (let attempt = 0; attempt < 4; attempt += 1) {
      for (const ch of keys) { term.write(ch); await sleep(50) }
      try { await waitFor(pattern, label, true, 2500); return } catch (err) { if (attempt === 3) throw err }
    }
  }
  await waitFor(/Focus/, 'first paint')
  await waitForRawMode(term)
  return { term, screen, waitFor, sendUntil, ghCalls, done: async () => { await stopTerminal(term); removeTempDir(temp) } }
}

// The status bar names the pane ("⎇  Pull Requests"). The fixture PR title alone is not enough:
// Focus lists the same PR, so a wait on it can pass before `g p` has switched panes.
const PR_LIST = /⎇ {2}Pull Requests/

// 1. Checks mode re-run (#445).
{
  const app = await start('checks', { LAZYHUB_GH_FAILED_CHECK: '1' })
  try {
    await app.sendUntil(['g', 'p'], PR_LIST, 'the PR list')
    await app.sendUntil(['\r'], /Fixture body/, 'the PR detail')
    await app.sendUntil(['c'], /\[Ctrl\+R\] re-run/, 'checks mode names Ctrl+R for re-run')
    assert.doesNotMatch(app.screen.text(), /\[R\] rerun/, 'no hint names a bare R')
    // Ctrl+R, resent until the confirm shows: on a slow runner the first key can arrive before checks
    // mode owns the keyboard. Resending is safe, because nothing re-runs without the confirm.
    await app.sendUntil(['\x12'], /Re-run check/, 'Ctrl+R asks before re-running the check')
    app.term.write('\x1b')
    await app.waitFor(/Re-run check/, 'Esc cancels the confirm', false)
    await app.waitFor(/\[Ctrl\+R\] re-run/, 'back in checks mode')
    await sleep(300)
    assert.doesNotMatch(app.ghCalls(), /rerun/, 'cancel writes nothing')
  } finally { await app.done() }
}

// 2. Command palette keys (#449).
{
  const app = await start('palette')
  try {
    await app.sendUntil([':'], /\[Tab\] fill/, 'the command palette')
    const text = app.screen.text()
    assert.match(text, /\[↓ \/ Ctrl\+N\] down/, 'the palette footer names its registry keys')
    assert.match(text, /\[Enter\] run/)
    const filled = /▶ +[^\s▍][^▍\n]*▍/ // the query line holds text before the cursor
    assert.doesNotMatch(text, filled, 'the query starts empty')
    app.term.write('\x0e') // Ctrl+N: the second row is highlighted
    await sleep(200)
    app.term.write('\t') // Tab fills the query with the highlighted label
    await app.waitFor(filled, 'Tab fills the query')
    app.term.write('\x1b')
    await app.waitFor(/\[Tab\] fill/, 'Esc closes the palette', false)
  } finally { await app.done() }
}

// 3. A text box owns the keyboard (#689).
{
  const app = await start('textbox')
  try {
    await app.sendUntil(['g', 'p'], PR_LIST, 'the PR list')
    await app.sendUntil(['/'], /Search pull requests/, 'the PR search box')
    for (const ch of 'xgp') { app.term.write(ch); await sleep(60) }
    await app.waitFor(/xgp/, 'g and p are typed into the box')
    assert.doesNotMatch(app.screen.text(), /go to \/ prefix/, 'no which-key popup opened')
    assert.match(app.screen.text(), /Search pull requests/, 'the box is still open')
    app.term.write('\x1b')
    await app.waitFor(/Search pull requests/, 'Esc closes the box', false)
    await app.waitFor(/Pull Requests/, 'still on the PR list')
  } finally { await app.done() }
}

process.stdout.write('PTY key paths passed (checks re-run, command palette, text box owns g)\n')
