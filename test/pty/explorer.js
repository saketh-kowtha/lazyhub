// Explorer split layout gate (#790): the built binary in a pseudo-terminal, against the fixture gh.
// Opens a PR diff at 120, 80 and 60 columns, toggles the explorer with T and checks the frame: the
// split shows both sides with the divider where the layout says, Tab and Ctrl+W resize move focus
// and width, below 61 columns only the focused side is drawn, and no frame wraps, overflows its
// width or scrolls the terminal. Live resize and focus kept across it are covered by
// src/features/prs/diff/explorer.test.jsx; a width-only resize repaints without a key (#871). Runs on import from run.js.
import assert from 'assert/strict'
import { mkdtempSync } from 'fs'
import { tmpdir } from 'os'
import { delimiter, join } from 'path'
import pty from 'node-pty'
import { removeTempDir, stopTerminal } from './cleanup.js'
import { installGhStub, nodePtyProblem, skipOrFail, TerminalScreen, waitForRawMode } from './fixtures.js'

const ROOT = new URL('../..', import.meta.url).pathname
const BIN = join(ROOT, 'dist', 'lazyhub.js')
const ROWS = 30
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

const ptyProblem = nodePtyProblem(pty, ROOT)
if (ptyProblem) skipOrFail(`node-pty cannot spawn in this shell: ${ptyProblem}`)

/** Open the PR diff at `cols` columns, run `check` with helpers, then quit. */
async function atWidth(cols, check) {
  const temp = mkdtempSync(join(tmpdir(), `lazyhub-pty-explorer-${cols}-`))
  const stubBin = installGhStub(temp, join(temp, 'gh-trace'))
  const screen = new TerminalScreen(cols, ROWS)
  let term
  try {
    term = pty.spawn(process.execPath, [BIN], {
      name: 'xterm-256color', cols, rows: ROWS, cwd: ROOT,
      env: {
        PATH: `${stubBin}${delimiter}${process.env.PATH}`, HOME: temp, USER: process.env.USER || 'lazyhub',
        GHUI_REPO: 'o/r', TERM: 'xterm-256color', COLORTERM: 'truecolor', NO_COLOR: '1',
        LAZYHUB_NO_DAEMON: '1',
      },
    })
    term.onData(data => screen.feed(data))
    const waitFor = async (pattern, label, want = true, timeoutMs = 12000) => {
      const started = Date.now()
      while (pattern.test(screen.text()) !== want) {
        if (Date.now() - started > timeoutMs) throw new Error(`timed out waiting for ${label} at ${cols} columns\n${screen.text()}`)
        await sleep(50)
      }
    }
    const press = async (keys, settleMs = 300) => { term.write(keys); await sleep(settleMs) }
    // Resend a key until the screen shows its effect (the first key can land before focus settles).
    const pressUntil = async (keys, pattern, label) => {
      for (let attempt = 0; attempt < 4; attempt += 1) {
        term.write(keys)
        try { await waitFor(pattern, label, true, 2500); return } catch (err) { if (attempt === 3) throw err }
      }
    }
    const dividerColumn = () => {
      const line = screen.text().split('\n').find(l => /Files \d/.test(l))
      return line ? line.indexOf('│') : -1
    }
    /** The frame fits the terminal: no row wrapped, nothing scrolled, no row wider than the terminal. */
    const assertFits = label => {
      assert.equal(screen.wraps, 0, `${cols} columns, ${label}: a row wrapped\n${screen.text()}`)
      assert.equal(screen.scrolls, 0, `${cols} columns, ${label}: the terminal scrolled\n${screen.text()}`)
      assert.ok(screen.text().split('\n').every(l => [...l].length <= cols), `${cols} columns, ${label}: a row is wider than the terminal`)
    }

    await waitFor(/Focus/, 'first paint')
    await waitForRawMode(term)
    // Chords go one key at a time (Ink reads "gp" as a single string).
    term.write('g'); await sleep(50); term.write('p')
    await waitFor(/#186\s+\S/, 'the PR list')
    await pressUntil('\r', /Fixture body/, 'the PR detail')
    await pressUntil('d', /src\/alpha\.js/, 'the diff')
    if (cols < 100) assertFits('diff without the explorer')
    // [diff].explorer = "auto" opens the tree on the diff at 100+ columns (focus on the patch); narrower ones press T.
    if (cols >= 100) await waitFor(/Files 3/, 'the explorer open by default')
    else await pressUntil('T', /Files 3/, 'the explorer')
    await sleep(300)
    // The app answers a resize after a short debounce; give it time to clear and repaint before looking at the screen.
    const resize = async (newCols) => { term.resize(newCols, ROWS); screen.resize(newCols, ROWS); await sleep(600) }
    await check({ screen, press, waitFor, dividerColumn, assertFits, resize })
    term.write('q')
  } finally {
    await stopTerminal(term)
    removeTempDir(temp)
  }
}

// 120 columns: the tree is open by default at 42 cells with focus on the patch, so j scrolls the patch; Ctrl+W < and > move the divider by 2.
await atWidth(120, async ({ screen, press, waitFor, dividerColumn, assertFits }) => {
  await waitFor(/const old/, 'the patch beside the tree')
  assertFits('split')
  // The patch and the tree fill the height: the tree's status line is the last row above the footer rule,
  // and the patch reaches it too (no rows held back for a comment box that is not open).
  const lines = screen.text().split('\n')
  const rule = lines.findIndex(l => /^─{20}/.test(l))
  assert.ok(rule > 0, `the footer rule is on screen\n${screen.text()}`)
  assert.match(lines[rule - 1], /^\S.*\s+M \+\d+ -\d+\s+│/, `the tree status line sits on the pane's last row\n${screen.text()}`)
  assert.match(lines[rule - 2], /│ +\d+│/, `the patch fills down to the status row\n${screen.text()}`)
  assert.equal(dividerColumn(), 42, 'the divider follows the 42-cell default at 120 columns')
  assert.match(screen.text(), /alpha\.js \+1 \/ -1/, 'the file header names the selected file')
  await press('j')
  assert.equal(dividerColumn(), 42, 'j in the patch leaves the tree alone')
  await press('\x17', 150); await press('<')
  assert.equal(dividerColumn(), 40, 'Ctrl+W < shrinks the tree by 2')
  await press('\x17', 150); await press('>')
  await press('\x17', 150); await press('>')
  assert.equal(dividerColumn(), 44, 'Ctrl+W > grows it by 2')
  assertFits('after resizing')
  await press('T')
  await waitFor(/Files \d/, 'the explorer to close', false)
  assertFits('explorer closed')
})

// 80 columns: 26 tree cells at the default; the tree stops at 20 cells however often Ctrl+W < is pressed.
await atWidth(80, async ({ screen, press, waitFor, dividerColumn, assertFits }) => {
  await waitFor(/const old/, 'the patch beside the tree')
  assertFits('split')
  assert.equal(dividerColumn(), 26, 'the divider follows the 26-cell default at 80 columns')
  for (let i = 0; i < 5; i++) { await press('\x17', 100); await press('<', 150) }
  assert.equal(dividerColumn(), 20, 'the tree keeps at least 20 cells')
  assert.match(screen.text(), /const old/, 'the patch is still beside the tree')
  for (let i = 0; i < 25; i++) { await press('\x17', 60); await press('>', 100) }
  assert.equal(dividerColumn(), 39, 'the patch keeps at least 40 cells (80 - 1 - 40)')
  assertFits('after resizing')
})

// 60 columns: only the focused side is drawn.
await atWidth(60, async ({ screen, press, waitFor, assertFits }) => {
  await waitFor(/Files 3/, 'the tree')
  assertFits('tree only')
  assert.doesNotMatch(screen.text(), /const old/, 'the unfocused patch is hidden')
  await press('\t')
  await waitFor(/const old/, 'the patch')
  assert.doesNotMatch(screen.text(), /Files \d/, 'the unfocused tree is hidden')
  assertFits('patch only')
  await press('\x17', 150); await press('h')
  await waitFor(/Files 3/, 'the tree again through Ctrl+W h')
  assertFits('tree only again')
})

// A width-only resize (#871): the screen is cleared and Ink would skip the identical frame, so the diff stayed blank until a key.
await atWidth(100, async ({ screen, waitFor, resize }) => {
  await waitFor(/const old/, 'the patch beside the tree')
  for (const next of [90, 100]) {
    await resize(next)
    assert.match(screen.text(), /Files \d[\s\S]*alpha\.js/, `the diff is repainted at ${next} columns without a key press\n${screen.text()}`)
    assert.ok(screen.text().split('\n').every(l => [...l].length <= next), `no row wider than ${next} columns after the resize`)
  }
})

process.stdout.write('PTY explorer layout gate passed (120, 80, 60 columns, resize 100-90-100)\n')
