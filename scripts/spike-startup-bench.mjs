#!/usr/bin/env node
/**
 * scripts/spike-startup-bench.mjs — #623 spike: startup A/B for launch modes (not a gate).
 *
 * Usage: node scripts/spike-startup-bench.mjs --modes modes.json [--runs 7]
 *   modes.json: [{ "name": "...", "cmd": "/path/to/node-or-sea", "args": ["dist/lazyhub.js"], "env": {"K":"V"} }]
 *
 * Runs every mode round-robin (back to back, same session), each run in a fresh 80x24 PTY against the
 * `perf` fake gh (300 ms per call, same fixture as `npm run vitals`) and prints medians of:
 *   FIRST-BYTE  spawn -> first terminal byte
 *   FOCUS       spawn -> "My open PRs" on screen (process start + module load + bootstrap + first frame)
 *   FMF-cold    `g p` pressed 800 ms after FOCUS -> PR rows on screen (the exact `npm run vitals` metric)
 * The compile cache lives in a shared XDG_CACHE_HOME (warmed by one unmeasured run per mode) unless a
 * mode sets LAZYHUB_NO_COMPILE_CACHE=1. No shell strings: argv lists only.
 */
import { mkdtempSync, readFileSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { delimiter, dirname, join, resolve } from 'path'
import pty from 'node-pty'
import { TerminalScreen } from '../test/pty/fixtures.js'
import { installShim } from '../test/support/gh-shim/shim.mjs'

const argv = process.argv.slice(2)
const opt = (n, d) => (argv.includes(n) ? argv[argv.indexOf(n) + 1] : d)
const RUNS = Number(opt('--runs', '7'))
const modes = JSON.parse(readFileSync(resolve(opt('--modes', 'modes.json')), 'utf8'))
const ROOT = new URL('..', import.meta.url).pathname
const sleep = ms => new Promise(r => setTimeout(r, ms))
const median = xs => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]
const sharedCache = mkdtempSync(join(tmpdir(), 'lazyhub-spike-cache-'))

async function once(mode) {
  const temp = mkdtempSync(join(tmpdir(), 'lazyhub-spike-'))
  const stubBin = dirname(installShim(join(temp, 'bin'), 'perf'))
  const screen = new TerminalScreen(80, 24)
  const t0 = performance.now()
  let first = NaN
  const term = pty.spawn(mode.cmd, mode.args ?? [], {
    name: 'xterm-256color', cols: 80, rows: 24, cwd: ROOT,
    env: {
      PATH: `${stubBin}${delimiter}${process.env.PATH}`, HOME: temp, USER: 'lazyhub', GHUI_REPO: 'o/r',
      TERM: 'xterm-256color', COLORTERM: 'truecolor', NO_COLOR: '1', LAZYHUB_NO_DAEMON: '1',
      XDG_CACHE_HOME: sharedCache, LAZYHUB_CACHE_DIR: join(temp, 'cache'), LAZYHUB_GH_DELAY_MS: '300',
      ...mode.env,
    },
  })
  term.onData(d => { if (Number.isNaN(first)) first = performance.now() - t0; screen.feed(d) })
  const waitFor = (test, ms = 20000) => new Promise((res, rej) => {
    const s = performance.now()
    const p = setInterval(() => {
      if (test(screen.text())) { clearInterval(p); res(performance.now() - s) }
      else if (performance.now() - s > ms) { clearInterval(p); rej(new Error(`timeout\n${screen.text()}`)) }
    }, 2)
  })
  try {
    await waitFor(t => t.includes('My open PRs'))
    const focus = performance.now() - t0
    await sleep(800)
    term.write('g'); await sleep(25)
    const k = performance.now()
    term.write('p')
    await waitFor(t => /\b\d+ of 5000\b/.test(t))
    return { first, focus, cold: performance.now() - k }
  } finally {
    try { term.kill() } catch { /* gone */ }
    await sleep(300)
    rmSync(temp, { recursive: true, force: true })
  }
}

const res = Object.fromEntries(modes.map(m => [m.name, []]))
for (const m of modes) await once(m) // warm compile cache / fs cache, not counted
for (let i = 0; i < RUNS; i++) for (const m of modes) res[m.name].push(await once(m))
console.log(`runs=${RUNS} node=${process.version} (ms, median [min-max])`)
const fmt = xs => `${Math.round(median(xs))} [${Math.round(Math.min(...xs))}-${Math.round(Math.max(...xs))}]`
console.log('| mode | FIRST-BYTE | FOCUS | FMF-cold |\n|---|---|---|---|')
for (const m of modes) {
  const r = res[m.name]
  console.log(`| ${m.name} | ${fmt(r.map(x => x.first))} | ${fmt(r.map(x => x.focus))} | ${fmt(r.map(x => x.cold))} |`)
}
rmSync(sharedCache, { recursive: true, force: true })
process.exit(0)
