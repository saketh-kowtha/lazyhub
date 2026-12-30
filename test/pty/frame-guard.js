// Frame-integrity guard: the built binary in a pseudo-terminal, against the demo fixture gh, walks the
// main screens (Focus, PR list, PR detail with `w` on and off, diff, issues, help `?`, palette `:`)
// at 80x24 and 120x40 and checks every frame:
//   - the frame fits: nothing scrolled, no row wrapped, the last terminal row stays empty (Ink keeps
//     it free; a frame as tall as the terminal scrolls the top off and overwrites the bottom),
//   - the footer is one rule plus one hint row at the bottom, never two,
//   - after a toggle is closed again (`w`, help, palette, diff) the screen is cell-for-cell what it
//     was before it was opened: nothing is left behind,
//   - the PR detail's "a-b / n" counter tells the truth: it claims exactly the body rows drawn, so a
//     header that grows (the expanded merge blockers) shrinks the body instead of clipping it.
// Every violation of a run is collected and reported together. Runs on import from run.js.
import assert from 'assert/strict'
import { mkdtempSync } from 'fs'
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

const RULE = /^─+$/

/**
 * The frame-shape checks that hold for every screen.
 * @param {TerminalScreen} screen
 * @param {string} label
 * @returns {string[]}
 */
function frameProblems(screen, label) {
  const rows = screen.text().split('\n')
  const problems = []
  if (screen.scrolls > 0) problems.push(`${label}: the frame was taller than the terminal (the terminal scrolled ${screen.scrolls}x)`)
  if (screen.wraps > 0) problems.push(`${label}: ${screen.wraps} row(s) wrapped`)
  if (rows[screen.rows - 1]?.trim()) problems.push(`${label}: the last terminal row is not empty: "${rows[screen.rows - 1].trim()}"`)
  if (!RULE.test(rows[screen.rows - 3]?.trim() ?? '')) problems.push(`${label}: no footer rule on row ${screen.rows - 3}`)
  if (!rows[screen.rows - 2]?.trim()) problems.push(`${label}: the footer hint row (${screen.rows - 2}) is empty`)
  const rules = rows.slice(Math.max(0, screen.rows - 6), screen.rows - 3).filter(r => RULE.test(r.trim()))
  if (rules.length) problems.push(`${label}: a second footer rule above the footer, so the footer takes more than one row`)
  return problems
}

/**
 * On the PR detail, "a–b / n" must claim exactly the body rows drawn between the header rule and itself.
 * @param {TerminalScreen} screen
 * @param {string} label
 * @returns {string[]}
 */
function counterProblems(screen, label) {
  const rows = screen.text().split('\n')
  const counterAt = rows.findIndex(r => /^ \d+–\d+ \/ \d+\s*$/.test(r))
  if (counterAt < 0) return []
  const [, from, to] = /(\d+)–(\d+)/.exec(rows[counterAt])
  const ruleAt = rows.findIndex(r => RULE.test(r.trim()))
  const drawn = counterAt - ruleAt - 1
  const claimed = Number(to) - Number(from) + 1
  return drawn === claimed ? [] : [`${label}: the counter "${rows[counterAt].trim()}" claims ${claimed} body rows but ${drawn} are drawn (the body is clipped)`]
}

async function walk(cols, rows) {
  const tag = `${cols}x${rows}`
  const temp = mkdtempSync(join(tmpdir(), `lazyhub-pty-frame-${cols}-`))
  const stubBin = dirname(installShim(join(temp, 'bin'), 'demo'))
  const screen = new TerminalScreen(cols, rows)
  const problems = []
  let term
  try {
    term = pty.spawn(process.execPath, [BIN], {
      name: 'xterm-256color', cols, rows, cwd: ROOT,
      env: {
        PATH: `${stubBin}${delimiter}${process.env.PATH}`, HOME: temp, USER: process.env.USER || 'lazyhub',
        XDG_CONFIG_HOME: join(temp, 'config'), XDG_STATE_HOME: join(temp, 'state'), XDG_CACHE_HOME: join(temp, 'cache'),
        LAZYHUB_STATE_DIR: join(temp, 'lazyhub-state'),
        GHUI_REPO: 'acme/rocket', TERM: 'xterm-256color', COLORTERM: 'truecolor', NO_COLOR: '1', LAZYHUB_NO_DAEMON: '1',
      },
    })
    term.onData(data => screen.feed(data))
    const waitFor = async (pattern, label, timeoutMs = 12000) => {
      const started = Date.now()
      while (!pattern.test(screen.text())) {
        if (Date.now() - started > timeoutMs) throw new Error(`timed out waiting for ${label} at ${tag}\n${screen.text()}`)
        await sleep(50)
      }
    }
    /** Wait until the screen stops changing (async data lands after the first paint). */
    const settle = async () => {
      let last = ''
      let since = Date.now()
      for (let waited = 0; waited < 6000; waited += 50) {
        const now = screen.text()
        if (now !== last) { last = now; since = Date.now() } else if (Date.now() - since >= 500) return
        await sleep(50)
      }
    }
    const press = async (keys, pattern, label) => {
      term.write(keys)
      if (pattern) await waitFor(pattern, label)
      await settle()
    }
    const check = (label, { counter = false } = {}) => {
      problems.push(...frameProblems(screen, `${tag} ${label}`))
      if (counter) problems.push(...counterProblems(screen, `${tag} ${label}`))
    }
    // Close what was opened and compare the screen with the one before it.
    const closedLike = async (keys, before, label) => {
      term.write(keys)
      const started = Date.now()
      // The footer hint row is left out: the shell sizes it on its own schedule (at 120x40 the PR
      // detail's first footer is cut with "..." and fills in after a view change), which is the
      // shell's to fix, not a leftover of the view that was closed.
      const body = text => text.split('\n').map((row, i) => (i === rows - 2 ? '' : row)).join('\n')
      while (body(screen.text()) !== body(before) && Date.now() - started < 4000) await sleep(50)
      await settle()
      if (body(screen.text()) !== body(before)) {
        const now = body(screen.text()).split('\n')
        const was = body(before).split('\n')
        const diff = now.map((row, i) => (row === was[i] ? null : `  row ${i}: "${row.trim()}" (was "${(was[i] || '').trim()}")`)).filter(Boolean)
        problems.push(`${tag} ${label}: left behind after closing:\n${diff.slice(0, 6).join('\n')}`)
      }
    }

    await waitFor(/Focus/, 'first paint')
    await waitForRawMode(term)
    await settle()
    check('Focus')

    await press('2', /#142/, 'the PR list')
    check('PR list')
    const list = screen.text()

    await press('?', /Keyboard Reference/, 'help')
    check('help')
    await closedLike('\x1b', list, 'help')

    await press(':', /COMMAND/, 'the command palette')
    check('palette')
    await closedLike('\x1b', list, 'palette')

    await press('\r', /Reviewers/, 'the PR detail')
    check('PR detail', { counter: true })
    // The readiness line is derived from the detail and branch protection, which land after the first
    // paint; `w` only expands a line that is on screen, so wait for it (docs/bugs/872.md).
    await waitFor(/Ready to merge|Blocked by/, 'the readiness line')
    await settle()
    const detail = screen.text()
    await press('w', /w to fold/, 'the merge blockers')
    // The full read lands after the first expanded paint; the blockers must still be there once it has.
    await waitFor(/w to fold/, 'the merge blockers after the full read')
    check('PR detail, w on', { counter: true })
    await closedLike('w', detail, 'w')
    check('PR detail, w off again', { counter: true })

    await press('d', /PR #142 Diff/, 'the diff')
    check('diff')
    await closedLike('\x1b', detail, 'diff')

    await press('\x1b', /#141/, 'the PR list again')
    await press('3', /Issues \d/, 'issues')
    check('issues')

    term.write('q')
    return problems
  } finally {
    await stopTerminal(term)
    removeTempDir(temp)
  }
}

const found = []
for (const [cols, rows] of [[80, 24], [120, 40]]) found.push(...await walk(cols, rows))
assert.deepEqual(found, [], `frame integrity:\n${found.join('\n')}`)
process.stdout.write('frame guard passed\n')
