/**
 * heap-cap.js — cap V8's old space for the TUI process by re-executing it in place (#621).
 *
 * The target machine is 4 GB RAM / 2 cores (docs/PERF_BUDGETS.md). With no cap V8 sizes its heap
 * limit from system memory (about 4 GB here) and grows the heap lazily, so the resident set of
 * 220 MB on the standard fixture falls to about 160 MB once the limit is 256 MB: the collector
 * works earlier instead of reserving headroom. The cap is a backstop against runaway growth;
 * the budget is the RSS gate in test/perf/run.js.
 *
 * Mechanism: `process.execve` (Node >= 22.15 / 23.11, POSIX) replaces this process image with
 * `node --max-old-space-size=N ...` keeping the pid, the TTY and every fd, so there is no second
 * resident process. Where execve is missing (Node 20, older 22, Windows) nothing is re-executed:
 * the process runs uncapped and the pressure monitor (src/memory/pressure.js) judges against V8's
 * own limit. NODE_OPTIONS is never touched (the daemon refuses to start with it).
 *
 * A pure planner plus one imperative shell; bin/lazyhub.js calls the shell before anything loads.
 */

/** Cap (MB): clamp(2 x the huge-fixture old-space peak of about 75 MB, 256, 512), rounded to 64. */
export const DEFAULT_HEAP_CAP_MB = 256
export const MIN_HEAP_CAP_MB = 128
export const MAX_HEAP_CAP_MB = 4096

/** One-shot subcommands that never start the TUI. */
const ONE_SHOT = new Set([
  'perf', 'doctor', 'ai', 'feedback', 'watch-only', 'serve', 'status',
  'queue', 'evidence', 'why-red', 'claims', 'collisions', 'story', 'mcp-server',
])
const ONE_SHOT_FLAGS = new Set(['--version', '-v', '--help', '-h', '--mcp'])

/**
 * @param {string} version process.version, e.g. "v22.20.0"
 * @returns {boolean} true when this Node has process.execve
 */
export function nodeHasExecve(version) {
  const m = /^v?(\d+)\.(\d+)/.exec(version || '')
  if (!m) return false
  const major = Number(m[1])
  const minor = Number(m[2])
  return (major === 22 && minor >= 15) || (major === 23 && minor >= 11) || major >= 24
}

/**
 * Is a user-supplied --max-old-space-size already in force?
 * @param {string[]} execArgv
 * @param {NodeJS.ProcessEnv} env
 */
export function hasUserHeapFlag(execArgv, env) {
  const re = /--max[-_]old[-_]space[-_]size/
  return execArgv.some(a => re.test(a)) || re.test(env.NODE_OPTIONS || '')
}

/**
 * Parse LAZYHUB_HEAP_CAP: "0" or "off" turns the cap off, a whole number of MB overrides the value.
 * @param {string|undefined} raw
 * @returns {{ off: boolean, mb: number }}
 */
export function parseCapSetting(raw) {
  const text = String(raw ?? '').trim().toLowerCase()
  if (text === '0' || text === 'off') return { off: true, mb: DEFAULT_HEAP_CAP_MB }
  const n = Number(text)
  if (text && Number.isInteger(n) && n >= MIN_HEAP_CAP_MB && n <= MAX_HEAP_CAP_MB) return { off: false, mb: n }
  return { off: false, mb: DEFAULT_HEAP_CAP_MB }
}

/**
 * Decide whether to re-exec. Pure.
 * @param {object} input
 * @param {string[]} input.argv process.argv
 * @param {string[]} input.execArgv process.execArgv
 * @param {NodeJS.ProcessEnv} input.env
 * @param {string} input.platform
 * @param {string} input.nodeVersion
 * @param {boolean} [input.hasExecve] defaults to a version check
 * @returns {{ action: 'exec', capMb: number } | { action: 'skip', reason: string }}
 */
export function planHeapCap({ argv, execArgv, env, platform, nodeVersion, hasExecve }) {
  if (env.LAZYHUB_HEAP_CAPPED === '1') return { action: 'skip', reason: 'already-capped' }
  const setting = parseCapSetting(env.LAZYHUB_HEAP_CAP)
  if (setting.off) return { action: 'skip', reason: 'disabled' }
  if (hasUserHeapFlag(execArgv, env)) return { action: 'skip', reason: 'user-flag' }
  const args = argv.slice(2)
  if (args.some(a => ONE_SHOT_FLAGS.has(a)) || ONE_SHOT.has(args[0])) return { action: 'skip', reason: 'one-shot' }
  if (platform === 'win32') return { action: 'skip', reason: 'unsupported' }
  if (!(hasExecve ?? nodeHasExecve(nodeVersion))) return { action: 'skip', reason: 'unsupported' }
  return { action: 'exec', capMb: setting.mb }
}

/**
 * The execve arguments for a plan: the same script and arguments with the cap flag in front.
 * @param {number} capMb
 * @param {{ execPath: string, argv: string[], execArgv: string[], env: NodeJS.ProcessEnv }} proc
 * @returns {{ file: string, args: string[], env: NodeJS.ProcessEnv }}
 */
export function buildExecve(capMb, { execPath, argv, execArgv, env }) {
  return {
    file: execPath,
    args: [execPath, `--max-old-space-size=${capMb}`, ...execArgv, ...argv.slice(1)],
    env: { ...env, LAZYHUB_HEAP_CAPPED: '1' },
  }
}

/**
 * Shell: re-exec with the cap when the plan says so. It only returns when nothing was executed
 * (skipped, or execve threw, in which case the run continues uncapped).
 * @param {NodeJS.Process} [proc]
 * @returns {{ action: string, reason?: string, capMb?: number }}
 */
export function applyHeapCap(proc = process) {
  const anyProc = /** @type {any} */ (proc)
  const plan = planHeapCap({
    argv: proc.argv, execArgv: proc.execArgv, env: proc.env, platform: proc.platform, nodeVersion: proc.version,
    hasExecve: typeof anyProc.execve === 'function',
  })
  if (plan.action !== 'exec') return plan
  try {
    const { file, args, env } = buildExecve(plan.capMb, proc)
    anyProc.execve(file, args, env)
  } catch {
    return { action: 'skip', reason: 'exec-failed' }
  }
  return plan
}
