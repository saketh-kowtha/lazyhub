// The old-space cap re-executes this process in place, so it runs before anything else loads (#621).
import { applyHeapCap } from '../src/memory/heap-cap.js'
import { enableCompileCache } from '../src/cli/compile-cache.js'
// Headless exits wait for stdout/stderr to flush: a pipe is asynchronous on macOS and a bare
// process.exit() cut large MCP replies and --json documents short.
import { exitWhenFlushed } from '../src/cli/exit.js'

applyHeapCap()

{
  const { nodeVersionProblem } = await import('../src/cli/node-guard.js')
  const problem = nodeVersionProblem()
  if (problem) {
    process.stderr.write(problem)
    process.exit(1)
  }
}

// Node >= 22.1 keeps compiled code for every chunk loaded from here on (#617). A no-op on older
// Node, with LAZYHUB_NO_COMPILE_CACHE=1, or when the cache dir cannot be written.
enableCompileCache()

if (process.argv.includes('--version') || process.argv.includes('-v')) {
  const { readFileSync } = await import('fs')
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
  // Cache only, no network; a terminal only, so a script that parses the version never sees the suffix (#892).
  let suffix = ''
  if (process.stdout.isTTY) {
    const { cachedUpdate, updateCheckOff } = await import('../src/update/state.js')
    const { loadConfig: loadTomlConfig } = await import('../src/config/loader.js')
    const latest = updateCheckOff({ toml: loadTomlConfig() }) ? null : cachedUpdate(pkg.version)
    if (latest) suffix = ` (update available: ${latest})`
  }
  process.stdout.write(`${pkg.version}${suffix}\n`)
  await exitWhenFlushed(0)
}

if (process.argv.includes('--mouse')) {
  process.env.LAZYHUB_MOUSE = '1'
}

// Diagnostic for the old-space cap (#621): V8's heap limit in this process, then exit. Tests read it.
if (process.argv.includes('--print-heap-limit')) {
  const { getHeapStatistics } = await import('node:v8')
  const heapLimitMb = Math.round(getHeapStatistics().heap_size_limit / 1048576)
  process.stdout.write(`${JSON.stringify({ heapLimitMb, capped: process.env.LAZYHUB_HEAP_CAPPED === '1' })}\n`)
  await exitWhenFlushed(0)
}

if (process.argv.includes('--debug-state')) {
  const { printDebugState } = await import('../src/debug-state.js')
  const dump = printDebugState()
  process.stdout.write(`${JSON.stringify(dump, null, 2)}\n`)
  await exitWhenFlushed(0)
}

if (process.argv[2] === 'perf' && process.argv[3] === 'report') {
  const { readPerfReport } = await import('../src/perf.js')
  const rows = readPerfReport()
  if (rows.length === 0) {
    process.stdout.write('No perf data found. Run with LAZYHUB_PERF=1 first.\n')
    await exitWhenFlushed(0)
  }
  process.stdout.write('op\tcount\tp50\tp95\tmax\n')
  for (const row of rows) {
    process.stdout.write(`${row.op}\t${row.count}\t${row.p50.toFixed(1)}\t${row.p95.toFixed(1)}\t${row.max.toFixed(1)}\n`)
  }
  await exitWhenFlushed(0)
}

// MCP server mode: lazyhub --mcp
// Speaks Model Context Protocol over stdio so AI assistants can query/act on GitHub data.
if (process.argv.includes('--mcp')) {
  const { runMcpServer } = await import('../src/cli/mcp-server.js')
  await exitWhenFlushed(await runMcpServer())
}

if (process.argv[2] === 'doctor') {
  const { runDoctor } = await import('../src/cli/doctor/index.js')
  await exitWhenFlushed(await runDoctor(process.argv.slice(3)))
}

if (process.argv[2] === 'update') {
  const { runUpdate } = await import('../src/cli/update.js')
  await exitWhenFlushed(await runUpdate(process.argv.slice(3)))
}

if (process.argv[2] === 'ai') {
  const { runAi } = await import('../src/cli/ai-login.js')
  await exitWhenFlushed(await runAi(process.argv.slice(3)))
}

if (process.argv[2] === 'feedback') {
  const { runFeedback } = await import('../src/cli/feedback.js')
  const { loadConfig: loadTomlConfig } = await import('../src/config/loader.js')
  const hosts = [loadTomlConfig().defaults?.repo_host].filter(Boolean)
  await exitWhenFlushed(await runFeedback(process.argv.slice(3), { hosts }))
}

// `lazyhub help [agents]` (#828)
if (process.argv[2] === 'help') {
  const { runHelp } = await import('../src/cli/help.js')
  const { USAGE } = await import('../src/cli/usage.js')
  await exitWhenFlushed(runHelp(process.argv.slice(3), process, USAGE))
}

if (process.argv[2] === 'skill') {
  const { runSkill } = await import('../src/cli/skill.js')
  await exitWhenFlushed(await runSkill(process.argv.slice(3)))
}

if (process.argv[2] === 'watch-only') {
  const { runWatchOnly } = await import('../src/cli/watch-only.js')
  await exitWhenFlushed(await runWatchOnly(process.argv.slice(3)))
}

if (process.argv[2] === 'serve') {
  const { runServe } = await import('../src/cli/serve.js')
  await exitWhenFlushed(await runServe(process.argv.slice(3)))
}

if (process.argv[2] === 'status') {
  const { runStatus } = await import('../src/cli/status.js')
  await exitWhenFlushed(await runStatus(process.argv.slice(3)))
}

// Read-only review commands for shell agents (#627): `lazyhub evidence 123 --json`, ...
if (['queue', 'evidence', 'why-red', 'claims', 'collisions', 'story', 'merge-readiness', 'file-history', 'merged'].includes(process.argv[2])) {
  const { runReviewCli } = await import('../src/cli/review.js')
  const { loadConfig: loadTomlConfig } = await import('../src/config/loader.js')
  const hosts = [loadTomlConfig().defaults?.repo_host].filter(Boolean)
  await exitWhenFlushed(await runReviewCli(process.argv[2], process.argv.slice(3), { hosts }))
}

if (process.argv[2] === 'mcp-server') {
  const { runMcpServer } = await import('../src/cli/mcp-server.js')
  await exitWhenFlushed(await runMcpServer())
}

// TUI mode: --help, unknown flags and an optional PR/issue reference (#315).
// Validated before anything is loaded or created on disk.
const { USAGE, parseCliArgs, nonInteractiveMessage } = await import('../src/cli/usage.js')
const { loadConfig: loadTomlConfig } = await import('../src/config/loader.js')
const parsedArgs = parseCliArgs(process.argv.slice(2), {
  hosts: [loadTomlConfig().defaults?.repo_host, process.env.GH_HOST].filter(Boolean),
})
if (parsedArgs.help) {
  process.stdout.write(USAGE)
  await exitWhenFlushed(0)
}
if (parsedArgs.error) {
  process.stderr.write(`lazyhub: ${parsedArgs.error}\n\n${USAGE}`)
  await exitWhenFlushed(2)
}

// No terminal on stdin or stdout (pipe, redirect, CI, cron): never start the TUI.
const noTerminal = nonInteractiveMessage()
if (noTerminal) {
  process.stderr.write(noTerminal)
  await exitWhenFlushed(1)
}

// Ink reads CI once, when it is first imported, and under CI it draws only the final frame, which
// leaves a real terminal blank. Both streams are terminals here, so this run is interactive:
// say so while the TUI stack loads, then give the child processes (gh, git) their environment back.
const ciBefore = process.env.CI
if (ciBefore !== undefined && ciBefore !== 'false') process.env.CI = 'false'

const { bootstrap } = await import('../src/bootstrap.js')
const { installCrashHandlers } = await import('../src/crash.js')
const { renderApp } = await import('../src/app.jsx')
if (ciBefore === undefined) delete process.env.CI
else process.env.CI = ciBefore
const { loadConfig } = await import('../src/config.js')
const { startIPC } = await import('../src/ipc.js')
const { scheduleDaemon } = await import('../src/daemon/lifecycle.js')

// First run: read-only watch-only onboarding, before anything is created on
// disk (config, daemon files). Quitting exits here and leaves nothing behind.
let onboardedRepo
const { shouldOnboard } = await import('../src/features/onboarding/flow.js')
if (!parsedArgs.ref && !parsedArgs.repo && shouldOnboard()) { // an explicit reference or --repo skips onboarding
  const { runOnboarding } = await import('../src/features/onboarding/Onboarding.jsx')
  const onboarding = await runOnboarding()
  if (onboarding.status !== 'completed') process.exit(0)
  onboardedRepo = onboarding.repo
}

const cfg = loadConfig()
installCrashHandlers()


// Start IPC server for IDE integrations (unless disabled in config)
if (cfg.ipc?.enabled !== false) {
  const socketPath = startIPC({ allowWrites: cfg.toml?.ipc?.allow_writes === true, writeMethods: cfg.toml?.ipc?.write_methods })
  if (socketPath) process.env.LAZYHUB_SOCKET = socketPath
}

// The daemon starts after the first frame is drawn, never before it (#491).
const renderThenStartDaemon = () => {
  const unmount = renderApp({
    onExit: (error) => {
      if (error) process.stderr.write(`lazyhub: ${error.message}\n`)
      process.exit(error ? 1 : 0)
    },
  })
  scheduleDaemon(cfg, new URL('./lazyhub.js', import.meta.url).pathname)
  return unmount
}

await bootstrap(renderThenStartDaemon, { repo: onboardedRepo, repoOverride: parsedArgs.repo, open: parsedArgs.ref })
