/**
 * `lazyhub queue|evidence|why-red|claims|collisions|story|merge-readiness|file-history|merged ... --json` (#627, #837): the review tools
 * for shell agents and scripts. A thin wrapper over the shared core in src/review-tools/
 * (the same code `lazyhub --mcp` serves), so both surfaces return the same JSON.
 *
 * Headless: never renders the TUI and never prompts. stdout carries exactly one JSON document
 * (the result envelope, or `{schema_version, tool, error}`), and stderr one plain line on
 * failure. Exit codes: 0 success, 1 a GitHub read failed, 2 invalid usage or arguments,
 * 3 setup (gh missing or not signed in).
 */

import { headlessPreflight } from '../bootstrap.js'
import { parseItemReference } from '../input-validation.js'
import { ERROR_CODES, ReviewToolError, errorEnvelope, reviewToolByCommand, runReviewTool, validateInputs, validateShaping } from '../review-tools/index.js'
import { sanitizeRaw } from '../utils-core.js'
import { reviewHelp } from './review-examples.js'

export const EXIT = Object.freeze({ OK: 0, GITHUB: 1, USAGE: 2, SETUP: 3 })

/** CLI commands, in help order, and whether the PR reference is required. */
export const REVIEW_COMMANDS = Object.freeze([
  ['queue', null],
  ['evidence', 'required'],
  ['why-red', 'required'],
  ['claims', 'required'],
  ['collisions', 'optional'],
  ['story', 'required'],
  ['merge-readiness', 'required'],
  // The positional is a repository path, or a date, not a PR reference.
  ['file-history', 'path'],
  ['merged', 'since'],
])
const PR_ARG = Object.fromEntries(REVIEW_COMMANDS)
/** Commands whose positional argument is a core input of this name instead of a PR reference. */
const POSITIONAL = /** @type {Record<string, string>} */ ({ 'file-history': 'path', merged: 'since' })

/** Flags with a value: CLI spelling -> core input name and type. */
const VALUE_FLAGS = /** @type {Record<string, {input: string, int?: boolean, list?: boolean, only?: string[]}>} */ ({
  '--repo': { input: 'repo' },
  '--org': { input: 'org', only: ['queue'] },
  '--limit': { input: 'limit', int: true, only: ['queue', 'file-history', 'merged'] },
  '--cursor': { input: 'cursor', only: ['file-history', 'merged'] },
  '--since': { input: 'since', only: ['file-history'] },
  '--path': { input: 'path', only: ['merged'] },
  '--after-review-requested': { input: 'after_review_requested', only: ['queue'] },
  '--after-authored': { input: 'after_authored', only: ['queue'] },
  '--base-runs': { input: 'base_runs', int: true, only: ['why-red'] },
  '--fields': { input: 'fields', list: true },
})

export const REVIEW_USAGE = `Usage: lazyhub <command> [<pr>] [--repo owner/name] [--fields a,b.c | --compact] --json

Read-only review commands for agents and scripts. Output is one JSON document
(schema_version 1, see docs/CONTRACT.md); nothing is ever written to GitHub.

  queue [--repo owner/name | --org login] [--limit 1-50]
        [--after-review-requested C] [--after-authored C]
                          PRs needing your attention, grouped, with reasons
  evidence <pr>           review evidence: reasons, checks, files, head
  why-red <pr> [--base-runs 1-10]
                          why CI is red: step, log excerpt, changed lines
  claims <pr>             description claims checked against the diff
  collisions [<pr>]       open PRs touching the same files, merge order
  story <pr>              the diff as an ordered walkthrough
  merge-readiness <pr>    what blocks the PR from merging, in one answer
  file-history <path> [--since YYYY-MM-DD] [--limit N] [--cursor C]
                          who changed a file, when, and the PR behind each commit
  merged <since> [--path P] [--limit N] [--cursor C]
                          PRs merged since YYYY-MM-DD, with merger and approvers

Smaller output for a model context (the default is the full document; the envelope is always kept):
  --fields a,b.c         keep only these fields of data (dot paths; a path through a list applies
                         to every item); an unknown name is an error that lists the valid ones
  --compact              keep the documented compact preset of the command (no long log excerpts,
                         bodies, per-reason prose or URLs); --fields wins when both are given

<pr> is 123, '#123', owner/name#123 or a pull request URL. A list that is cut
(complete false) is named under truncation, with next.command to continue (null when it cannot). Without --repo the
repository of the current directory (or the saved default) is used.

Exit codes: 0 ok, 1 GitHub read failed, 2 invalid usage, 3 gh missing or not signed in.
`

/**
 * A flag's value as the core input: a number for an integer flag (kept as text when it is not one,
 * so the core reports it), a trimmed list for a comma-separated one.
 * @param {{int?: boolean, list?: boolean}} spec
 * @param {string} value
 */
function flagValue(spec, value) {
  if (spec.list) return value.split(',').map(v => v.trim())
  return spec.int && /^\d{1,6}$/.test(value) ? Number(value) : value
}

/**
 * @param {string} command
 * @param {string[]} argv arguments after the command
 * @param {{hosts?: string[]}} [opts]
 * @returns {{help?: boolean, json: boolean, args?: Record<string, any>, error?: string}}
 */
export function parseReviewArgs(command, argv, { hosts = [] } = {}) {
  /** @type {Record<string, any>} */
  const args = {}
  // Known up front, so an error found before the flag is reached is still reported as JSON.
  const json = argv.includes('--json')
  let ref = null
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i]
    if (a === '--help' || a === '-h') return { help: true, json }
    if (a === '--json') continue
    if (a === '--compact') {
      if (args.compact) return { json, error: '--compact may be given only once' }
      args.compact = true
      continue
    }
    const eq = a.indexOf('=')
    const name = a.startsWith('--') && eq > 0 ? a.slice(0, eq) : a
    const spec = VALUE_FLAGS[name]
    if (spec) {
      if (spec.only && !spec.only.includes(command)) return { json, error: `${name} does not apply to ${command}` }
      if (args[spec.input] !== undefined) return { json, error: `${name} may be given only once` }
      const value = eq > 0 && name !== a ? a.slice(eq + 1) : argv[++i]
      if (value === undefined || value === '' || (name === a && value.startsWith('-'))) return { json, error: `${name} needs a value` }
      args[spec.input] = flagValue(spec, value)
      continue
    }
    if (a.startsWith('-')) return { json, error: `unknown option: ${a.slice(0, 60)}` }
    if (ref !== null) return { json, error: command === 'file-history' ? 'expected one path' : command === 'merged' ? 'expected one date, YYYY-MM-DD' : 'expected at most one PR reference' }
    ref = a
  }
  const error = applyReference(command, ref, args, hosts)
  return error ? { json, error } : { json, args }
}

/**
 * Put the PR reference (if any) into `args` as `number` and, from a long form, `repo`.
 * @param {string} command
 * @param {string|null} ref
 * @param {Record<string, any>} args
 * @param {string[]} hosts
 * @returns {string|null} the problem, or null
 */
function applyReference(command, ref, args, hosts) {
  const positional = POSITIONAL[command]
  if (positional) {
    if (ref === null) return `${command} needs ${positional === 'path' ? 'a file path' : 'a date written YYYY-MM-DD'}, e.g. lazyhub ${command} ${positional === 'path' ? 'src/app.js' : '2026-01-01'} --json`
    if (args[positional] !== undefined) return `${command} takes ${positional} once: as the argument or --${positional}, not both`
    args[positional] = ref
    return null
  }
  const need = PR_ARG[command]
  if (ref === null) return need === 'required' ? `${command} needs a PR number, e.g. lazyhub ${command} 123 --json` : null
  if (!need) return `${command} takes no PR reference`
  const parsed = parseItemReference(ref, { hosts })
  if (!parsed.ok || !parsed.ref) return `${parsed.error}: ${JSON.stringify(ref.slice(0, 80))}`
  if (parsed.ref.kind === 'issue') return `${command} needs a pull request, not an issue URL`
  if (parsed.ref.repo) {
    if (args.repo && args.repo.toLowerCase() !== parsed.ref.repo.toLowerCase()) return `--repo ${args.repo} conflicts with the reference's repository ${parsed.ref.repo}`
    args.repo = args.repo || parsed.ref.repo
  }
  args.number = parsed.ref.number
  return null
}

/** @typedef {{write: (s: string, cb?: () => void) => any}} Out */

/**
 * Write and wait until it is flushed: stdout to a pipe is asynchronous on macOS, and the
 * caller exits right after, which would cut a large document short.
 * @param {Out} stream
 * @param {string} text
 * @returns {Promise<void>}
 */
const emit = (stream, text) => new Promise(resolve => { stream.write(text, () => resolve()) })

/**
 * @param {{stdout: Out, stderr: Out}} io
 * @param {string|null} tool
 * @param {ReviewToolError} err
 * @param {boolean} json
 */
async function report(io, tool, err, json) {
  if (json) await emit(io.stdout, `${JSON.stringify(errorEnvelope(tool, err))}\n`)
  await emit(io.stderr, `lazyhub: ${sanitizeRaw(err.message)}${err.extra?.fix ? ` (try: ${sanitizeRaw(err.extra.fix)})` : ''}\n`)
}

/**
 * Run one review command.
 *
 * @param {string} command e.g. 'evidence'
 * @param {string[]} argv arguments after the command
 * @param {object} [opts]
 * @param {string[]} [opts.hosts] configured GitHub Enterprise hosts accepted in PR URLs
 * @param {() => Promise<{ok: boolean, message?: string}>} [opts.preflight]
 * @param {(name: string, args: any, o: any) => Promise<any>} [opts.run]
 * @param {{stdout: Out, stderr: Out}} [opts.io]
 * @returns {Promise<number>} exit code
 */
export async function runReviewCli(command, argv, { hosts = [], preflight = headlessPreflight, run = runReviewTool, io = process } = {}) {
  const tool = reviewToolByCommand(command)
  if (!tool) {
    await emit(io.stderr, `lazyhub: unknown review command ${JSON.stringify(String(command).slice(0, 40))}\n\n${REVIEW_USAGE}`)
    return EXIT.USAGE
  }
  const parsed = parseReviewArgs(command, argv, { hosts: [...hosts, process.env.GH_HOST].filter(Boolean) })
  if (parsed.help) { await emit(io.stdout, reviewHelp(REVIEW_USAGE, command)); return EXIT.OK }
  if (parsed.error) {
    await report(io, tool.name, new ReviewToolError(ERROR_CODES.INVALID_ARGUMENTS, parsed.error), parsed.json)
    return EXIT.USAGE
  }
  if (!parsed.json) {
    await emit(io.stderr, `lazyhub ${command}: only JSON output is available; add --json (see lazyhub ${command} --help)\n`)
    return EXIT.USAGE
  }
  try {
    validateInputs(tool, parsed.args)
    validateShaping(tool, parsed.args)
  } catch (err) {
    await report(io, tool.name, /** @type {ReviewToolError} */ (err), true)
    return EXIT.USAGE
  }
  const pre = await preflight()
  if (!pre.ok) {
    const message = String(pre.message || 'gh is not ready').replace(/^lazyhub --mcp: /, '')
    await report(io, tool.name, new ReviewToolError(ERROR_CODES.SETUP, message), true)
    return EXIT.SETUP
  }
  try {
    const out = await run(tool.name, parsed.args, { defaultRepo: process.env.GHUI_REPO || null })
    await emit(io.stdout, `${JSON.stringify(out)}\n`)
    return EXIT.OK
  } catch (err) {
    const e = err instanceof ReviewToolError ? err : new ReviewToolError(ERROR_CODES.GITHUB_ERROR, sanitizeRaw(/** @type {any} */ (err)?.message || 'failed'))
    await report(io, tool.name, e, true)
    return e.code === ERROR_CODES.GITHUB_ERROR ? EXIT.GITHUB : EXIT.USAGE
  }
}
