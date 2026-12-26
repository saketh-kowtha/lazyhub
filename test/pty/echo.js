// Key echo check (Part of #295): a key written to a PTY whose terminal is still in cooked mode is echoed by the
// kernel into the output, between any two bytes of a frame being written. A `?` echoed inside a box-drawing
// character (3 bytes) decodes as U+FFFD ? U+FFFD, two columns wider than the app drew, which failed the Alpha
// journey's 80-column check about 1 run in 10 to 20 under load. Tests write their first key after
// waitForRawMode(); this check shows the echo happens in cooked mode and is gone once the wait resolves.
import assert from 'assert/strict'
import pty from 'node-pty'
import { nodePtyProblem, skipOrFail, waitForRawMode } from './fixtures.js'

const ROOT = new URL('../..', import.meta.url).pathname
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

const ptyProblem = nodePtyProblem(pty, ROOT)
if (ptyProblem) skipOrFail(`node-pty cannot spawn in this shell: ${ptyProblem}`)

/** A child that writes a long box-drawing frame, after entering raw mode when `raw` is set (as Ink does). */
const child = raw => `const paint = () => { process.stdout.write('─'.repeat(400000) + '\\n'); setTimeout(() => process.exit(0), 200) }
if (${raw}) setTimeout(() => { process.stdin.setRawMode(true); setTimeout(paint, 100) }, 200); else paint()`

/** Write `?` 20 times while the child paints; return what came back. */
async function typeWhilePainting(raw) {
  const term = pty.spawn(process.execPath, ['-e', child(raw)], { name: 'xterm-256color', cols: 80, rows: 24, cwd: ROOT, env: { PATH: process.env.PATH } })
  let out = ''
  term.onData(data => { out += data })
  const exited = new Promise(resolve => term.onExit(resolve))
  if (raw) await waitForRawMode(term, 'the child enters raw mode')
  else await waitUntilPainting(() => out)
  for (let i = 0; i < 20; i += 1) { term.write('?'); await sleep(5) }
  await exited
  return out
}

async function waitUntilPainting(read) {
  for (let i = 0; i < 250 && !read().includes('─'); i += 1) await sleep(20)
}

// Control: cooked mode echoes the keys into the frame (this is what the journey hit).
const cooked = await typeWhilePainting(false)
assert.ok(cooked.includes('?'), 'control: a key written in cooked mode is echoed into the output')
// After waitForRawMode no key reaches the output, so the frame arrives exactly as written.
const raw = await typeWhilePainting(true)
assert.equal((raw.match(/\?/g) || []).length, 0, 'no key is echoed once the terminal is in raw mode')
assert.equal((raw.match(/�/g) || []).length, 0, 'no character of the frame is broken')
assert.equal((raw.match(/─/g) || []).length, 400000, 'the whole frame arrives intact')
process.stdout.write(`key echo check passed (cooked mode echoed ${(cooked.match(/\?/g) || []).length} keys and broke ${(cooked.match(/�/g) || []).length} characters; raw mode none)\n`)
