/**
 * cli/review-examples.js - the worked example in each `lazyhub <command> --help` (#828).
 *
 * `EXAMPLES` names the command line to show. The sample output beside it is not written by hand:
 * review-examples.generated.js holds what the real tool printed against the test fixtures
 * (src/test/review-gh-fixture.js), and review-examples.test.js re-runs every example and fails
 * when the committed text differs. Refresh with `UPDATE_EXAMPLES=1 npx vitest run src/cli/review-examples.test.js`.
 * Pure text: no network and no GitHub call.
 */

import { REVIEW_EXAMPLE_OUTPUT } from './review-examples.generated.js'

/** Envelope keys the sample keeps; the rest (generated_at, notices, selection, untrusted) is left out. */
export const SAMPLE_ENVELOPE = ['schema_version', 'tool', 'repo', 'complete']

/** The widest a sample line may be inside the help text (the help is indented two more). */
const SAMPLE_WIDTH = 92

/**
 * One example per command: the arguments after the command (before `--json`), and what they
 * must run against: a PR number the fixture serves, a path or a date.
 * @type {Record<string, string[]>}
 */
export const EXAMPLES = {
  queue: ['--fields', 'groups.id,groups.count'],
  evidence: ['7', '--fields', 'head.state,required_checks.value.required'],
  'why-red': ['7', '--fields', 'state,total_failing,checks.name,checks.failing_step'],
  claims: ['7', '--fields', 'summary.line,claims.type,claims.status'],
  collisions: ['7', '--fields', 'number,open,scanned'],
  story: ['7', '--fields', 'total_files,steps.kind,steps.title'],
  'merge-readiness': ['7', '--fields', 'ready,blockers.kind,blockers.summary'],
  'file-history': ['src/app.js', '--fields', 'path,total,commits.headline'],
  merged: ['2026-11-01', '--fields', 'since,items.number,items.merged_by'],
}

/** @param {string} command @returns {string} the command line the example runs */
export function exampleCommandLine(command) {
  const args = [...EXAMPLES[command], '--json']
  const at = args.indexOf('--fields')
  const head = ['lazyhub', command, ...args.slice(0, at < 0 ? args.length : at)].join(' ')
  const flat = [head, ...(at < 0 ? [] : [args.slice(at).join(' ')])].join(' ')
  // A long line breaks before --fields so the help stays inside 100 columns.
  return flat.length <= 80 || at < 0 ? flat : `${head} \\\n      ${args.slice(at).join(' ')}`
}

/**
 * JSON, two-space indented, where any object or list that fits on one line stays on one line.
 * Deterministic, so the committed sample compares byte for byte.
 * @param {any} value
 * @param {string} [indent]
 * @returns {string}
 */
export function formatSample(value, indent = '') {
  const flat = JSON.stringify(value)
  if (flat === undefined || flat.length + indent.length <= SAMPLE_WIDTH - 12 || typeof value !== 'object' || value === null) return flat
  const inner = `${indent}  `
  if (Array.isArray(value)) return `[\n${value.map(v => `${inner}${formatSample(v, inner)}`).join(',\n')}\n${indent}]`
  const rows = Object.entries(value).map(([k, v]) => `${inner}${JSON.stringify(k)}: ${formatSample(v, inner)}`)
  return `{\n${rows.join(',\n')}\n${indent}}`
}

/**
 * The sample text of a tool result: the kept envelope keys and `data`.
 * @param {Record<string, any>} result what the review tool returned
 * @returns {string}
 */
export function sampleOutput(result) {
  /** @type {Record<string, any>} */
  const kept = {}
  for (const key of [...SAMPLE_ENVELOPE, 'data']) if (key in result) kept[key] = result[key]
  return formatSample(kept)
}

/**
 * The help text of one review command: the shared usage plus its worked example.
 * @param {string} usage
 * @param {string} command
 * @returns {string}
 */
export function reviewHelp(usage, command) {
  const lines = /** @type {Record<string, string[]>} */ (REVIEW_EXAMPLE_OUTPUT)[command]
  if (!EXAMPLES[command] || !lines) return usage
  const output = lines.join('\n')
  const indent = text => text.split('\n').map(l => `  ${l}`).join('\n')
  return `${usage}
Example, sample output (envelope keys generated_at, notices, selection, untrusted left out):
  $ ${exampleCommandLine(command)}
${indent(output)}
`
}
