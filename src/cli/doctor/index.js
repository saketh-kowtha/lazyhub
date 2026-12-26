/**
 * cli/doctor/index.js — lazyhub doctor command.
 */

import { checkConfig, formatConfigReport } from './config.js'
import { checkGh } from './gh.js'
import { checkCoverage, formatCoverageReport } from './coverage.js'
import { resolveCurrentRepo } from '../../executor/activity.js'
import { sanitize } from '../../utils-core.js'

const FLAGS = new Set(['--config', '--coverage', '--ai', '--json', '--repo', '--help', '-h'])

export const DOCTOR_USAGE = `Usage: lazyhub doctor [options]

Check setup and review-coverage evidence. Read-only; nothing is changed.

Options:
  --config         check the config file, the gh CLI and your gh login (default when no report is chosen)
  --coverage       report enforcement coverage and alternate paths (queries GitHub via gh)
  --ai             report which AI providers are ready (same as \`lazyhub ai status\`; no --json)
  --repo owner/name  repository for --coverage (default: current directory's)
  --json           machine-readable output; accepts exactly one report
                   (use --config or --coverage, not both)
  -h, --help       print this help

Exit codes:
  0  checks passed
  1  a check failed or the report could not be produced
  2  invalid arguments
`

/**
 * @param argv
 * @param out
 * @param err
 */
export async function runDoctor(argv = process.argv.slice(2), out = process.stdout, err = process.stderr) {
  if (argv.includes('--help') || argv.includes('-h')) { out.write(DOCTOR_USAGE); return 0 }
  const usageError = message => { err.write(`lazyhub doctor: ${message}\n`); return 2 }
  let repoArg
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--repo' || arg.startsWith('--repo=')) {
      if (repoArg !== undefined) return usageError('--repo may be given only once')
      repoArg = arg === '--repo' ? argv[++i] : arg.slice('--repo='.length)
      if (!repoArg || repoArg.startsWith('-')) return usageError('--repo needs owner/name')
    } else if (!FLAGS.has(arg)) {
      return usageError(`unknown argument: ${sanitize(arg)} (see lazyhub doctor --help)`)
    }
  }
  const json = argv.includes('--json')
  const coverage = argv.includes('--coverage')
  const ai = argv.includes('--ai')
  const configOnly = argv.includes('--config') || (!ai && !coverage)
  if (repoArg !== undefined && !coverage) return usageError('--repo applies only to --coverage')
  if (repoArg !== undefined && !/^[\w.-]+\/[\w.-]+$/.test(repoArg)) return usageError('--repo must be owner/name')
  if (json && ai) return usageError('--ai has no --json form; use it without --json')
  if (json && configOnly && coverage) return usageError('--json accepts one report; use --config or --coverage, not both')
  let ok = true
  if (configOnly) {
    const report = checkConfig()
    const gh = await checkGh()
    report.checks.push(...gh.checks)
    report.ok = report.ok && gh.ok
    ok = ok && report.ok
    out.write(formatConfigReport(report, { json }))
    if (!json && !coverage) out.write('\nTip: run `lazyhub doctor --coverage` to check enforcement coverage and alternate paths.\n')
  }
  if (ai) {
    if (configOnly) out.write('\n')
    const { formatAiReport } = await import('./ai.js')
    out.write(await formatAiReport())
  }
  if (coverage) {
    try {
      const repo = repoArg || await resolveCurrentRepo()
      out.write(formatCoverageReport(await checkCoverage({ repo }), { json }))
    } catch (e) {
      err.write(`lazyhub doctor: ${sanitize(e.message)}\n`)
      return 1
    }
  }
  return ok ? 0 : 1
}
