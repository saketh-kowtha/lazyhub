/**
 * cli/update.js - `lazyhub update` (#892).
 *
 * Prints the command that upgrades this install and, after the user confirms (or with --yes), runs it
 * as an argument array with no shell and inherited stdio. lazyhub never updates itself silently and
 * never downloads or runs anything but that one package-manager command. The upgrade command comes
 * from install.js, never from GitHub data.
 */

import { createInterface } from 'node:readline/promises'
import { runInherited } from '../services/platform.js'
import { checkForUpdate } from '../update/check.js'
import { commandText, currentVersion, detectInstall } from '../update/install.js'
import { releaseUrl } from '../update/state.js'
import { isNewerRelease } from '../update/version.js'
import { sanitize } from '../utils-core.js'

export const UPDATE_USAGE = `Usage: lazyhub update [--yes]

Show the command that upgrades lazyhub for the way it was installed (Homebrew or npm) and,
after you confirm, run it. lazyhub never updates itself on its own.

Options:
  -y, --yes   run the command without asking (required when there is no terminal)
  -h, --help  print this help

Exit codes: 0 done or nothing to do, 1 not run or the command failed (its exit code is passed through), 2 bad arguments, 127 the package manager could not be started
`

/**
 * @param {string} question
 * @param {{stdin: any, stdout: any}} io
 */
async function askYesNo(question, { stdin, stdout }) {
  const rl = createInterface({ input: stdin, output: stdout })
  try {
    return /^y(es)?$/i.test((await rl.question(question)).trim())
  } finally {
    rl.close()
  }
}

/**
 * @param {string[]} argv
 * @param {{out?: {write: (s: string) => any}, err?: {write: (s: string) => any}, stdin?: any, stdout?: any,
 *   ask?: (q: string) => Promise<boolean>, exec?: (cmd: string, args: string[]) => Promise<{exitCode?: number|null}>,
 *   check?: typeof checkForUpdate, install?: typeof detectInstall, current?: string}} [io]
 * @returns {Promise<number>} the exit code
 */
export async function runUpdate(argv, io = {}) {
  const {
    out = process.stdout, err = process.stderr, stdin = process.stdin, stdout = process.stdout,
    check = checkForUpdate, install = detectInstall, current = currentVersion(),
    exec = runInherited,
  } = io
  const ask = io.ask ?? ((q) => askYesNo(q, { stdin, stdout }))
  if (argv.includes('--help') || argv.includes('-h')) { out.write(UPDATE_USAGE); return 0 }
  const bad = argv.find(a => a !== '--yes' && a !== '-y')
  if (bad !== undefined) { err.write(`lazyhub update: unknown argument: ${sanitize(bad)} (see lazyhub update --help)\n`); return 2 }
  const yes = argv.includes('--yes') || argv.includes('-y')

  // Refuse before any network read when nothing could be confirmed or run.
  if (!yes && (!stdin?.isTTY || !stdout?.isTTY)) {
    err.write('lazyhub update: not a terminal, so nothing was run. Run `lazyhub update` in a terminal, or pass --yes.\n')
    return 1
  }

  // The user asked, so look now: this ignores [updates].check and the daily interval, but still needs a github.com gh login.
  const { cache } = await check({ force: true })
  if (cache.latest && !isNewerRelease(cache.latest, current)) {
    out.write(`lazyhub ${sanitize(current)} is up to date (latest release: ${cache.latest}).\n`)
    return 0
  }
  out.write(cache.latest
    ? `lazyhub ${cache.latest} is out (you have ${sanitize(current)}). Release notes: ${releaseUrl(cache.latest)}\n`
    : `Could not read the latest release through gh (you have ${sanitize(current)}); the command below installs whatever is latest.\n`)

  const info = install()
  if (info.method === 'npx') { out.write('You are running lazyhub through npx, which fetches the latest on the next run. Nothing to update.\n'); return 0 }
  if (info.method === 'unknown') {
    out.write(`${info.note ? `${info.note}. ` : ''}Run the command that matches how you installed it:\n`)
    for (const c of info.commands) out.write(`  ${commandText(c)}\n`)
    return 1
  }
  const [command] = info.commands
  out.write(`Upgrade command: ${commandText(command)}\n`)

  if (!yes) {
    if (!(await ask(`Run "${commandText(command)}" now? [y/N] `))) { out.write('Not run.\n'); return 1 }
  }

  try {
    const result = await exec(command.cmd, [...command.args])
    return typeof result.exitCode === 'number' ? result.exitCode : 1
  } catch (e) {
    err.write(`lazyhub update: could not run ${command.cmd}: ${sanitize(String(/** @type {any} */ (e)?.message ?? e))}\n`)
    return 127
  }
}
