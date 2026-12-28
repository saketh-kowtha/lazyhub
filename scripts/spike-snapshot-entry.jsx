// #623 spike prototype, not shipped: the TUI path of bin/lazyhub.js as a snapshot entry.
// Everything is imported statically so the whole module graph is evaluated while the snapshot is built;
// the deserialize-main function then does what bin/lazyhub.js does after its imports. Skips what the
// vitals fixture never reaches (flag parsing, onboarding, non-TUI commands).
import { appendFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import v8 from 'node:v8'
import initYoga from '../node_modules/yoga-wasm-web/dist/index.js'
import { fillYoga } from 'yoga-deferred'
import { bootstrap } from '../src/bootstrap.js'
import { installCrashHandlers } from '../src/crash.js'
import { renderApp } from '../src/app.jsx'
import { loadConfig } from '../src/config.js'
import { startIPC } from '../src/ipc.js'
import { scheduleDaemon } from '../src/daemon/lifecycle.js'

const trace = msg => { if (process.env.LAZYHUB_SPIKE_TRACE) appendFileSync(process.env.LAZYHUB_SPIKE_TRACE, `${msg}\n`) }
process.on('uncaughtException', e => { trace(`uncaught ${e?.stack}`); process.exit(1) })
process.on('unhandledRejection', e => { trace(`unhandled ${e?.stack ?? e}`); process.exit(1) })

const main = async () => {
  // WebAssembly does not exist while the snapshot is built, so yoga is instantiated here, every start.
  trace('main start')
  fillYoga(await initYoga(await readFile(process.env.LAZYHUB_SPIKE_WASM)))
  trace('yoga ready')
  const cfg = loadConfig()
  installCrashHandlers()
  if (cfg.ipc?.enabled !== false) {
    const socketPath = startIPC({ allowWrites: false })
    if (socketPath) process.env.LAZYHUB_SOCKET = socketPath
  }
  const renderThenStartDaemon = () => {
    trace('render')
    const unmount = renderApp({ onExit: error => process.exit(error ? 1 : 0) })
    scheduleDaemon(cfg, process.env.LAZYHUB_SPIKE_BIN)
    return unmount
  }
  await bootstrap(renderThenStartDaemon, {})
}

// Building a snapshot (node --build-snapshot, or SEA with useSnapshot): defer main to start time.
// Otherwise (plain SEA, or this file run as an ordinary script): run it now.
if (v8.startupSnapshot.isBuildingSnapshot()) v8.startupSnapshot.setDeserializeMainFunction(main)
else main()
