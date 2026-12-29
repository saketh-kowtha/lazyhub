/**
 * update/install.js - how this lazyhub was installed, and the command that upgrades it (#892).
 *
 * Detected from the real path of the running binary. The commands are fixed argument arrays
 * chosen here, never built from GitHub data. When the method cannot be told, both are offered
 * and the result says so: a guess that runs the wrong package manager is worse than a question.
 */

import { readFileSync, realpathSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

export const BREW_UPGRADE = Object.freeze({ cmd: 'brew', args: Object.freeze(['upgrade', 'lazyhub']) })
export const NPM_UPGRADE = Object.freeze({ cmd: 'npm', args: Object.freeze(['install', '-g', 'lazyhub@latest']) })

/** @typedef {{cmd: string, args: readonly string[]}} UpgradeCommand */
/** @typedef {{method: 'brew'|'npm'|'npx'|'unknown', commands: UpgradeCommand[], note?: string}} InstallInfo */

/**
 * @param {string} path a real (symlink-resolved) path to the running lazyhub
 * @returns {InstallInfo}
 */
export function installFromPath(path) {
  const p = String(path).replace(/\\/g, '/')
  // npx first: its cache also holds a lib/node_modules/lazyhub.
  if (/\/_npx\//.test(p)) return { method: 'npx', commands: [], note: 'npx fetches the latest on next run' }
  // Homebrew installs the npm tarball under Cellar/lazyhub/<v>/libexec/lib/node_modules/lazyhub, so brew before npm.
  if (/\/Cellar\/lazyhub\//.test(p) || /^\/(?:opt\/homebrew|usr\/local\/Homebrew|home\/linuxbrew\/\.linuxbrew)\/(?:Cellar|opt\/lazyhub)\//.test(p)) {
    return { method: 'brew', commands: [BREW_UPGRADE] }
  }
  if (/\/lib\/node_modules\/lazyhub\//.test(p) || /\/AppData\/Roaming\/npm\/node_modules\/lazyhub\//i.test(p)) return { method: 'npm', commands: [NPM_UPGRADE] }
  return { method: 'unknown', commands: [BREW_UPGRADE, NPM_UPGRADE], note: 'could not tell how lazyhub was installed' }
}

/**
 * The real path of the running lazyhub entry, or '' when it cannot be resolved.
 * @param {{argv1?: string|undefined, moduleUrl?: string, realpath?: (p: string) => string}} [opts]
 */
export function runningPath({ argv1 = process.argv[1], moduleUrl = import.meta.url, realpath = realpathSync } = {}) {
  for (const candidate of [argv1, moduleUrl.startsWith('file:') ? fileURLToPath(moduleUrl) : '']) {
    if (!candidate) continue
    try { return realpath(candidate) } catch { /* try the next */ }
  }
  return ''
}

/**
 * @param {Parameters<typeof runningPath>[0]} [opts]
 * @returns {InstallInfo}
 */
export function detectInstall(opts) {
  return installFromPath(runningPath(opts))
}

/**
 * A command as the user would type it (display only; it is never executed as a string).
 * @param {UpgradeCommand} c
 */
export function commandText(c) {
  return [c.cmd, ...c.args].join(' ')
}

/**
 * The running lazyhub's version from its package.json ('unknown' when it cannot be read). Source and dist are
 * a different depth below package.json, so both are tried and the name is checked.
 * @param {{read?: (url: URL) => string}} [opts]
 */
export function currentVersion({ read = (url) => readFileSync(url, 'utf8') } = {}) {
  for (const rel of ['../package.json', '../../package.json']) {
    try {
      const pkg = JSON.parse(read(new URL(rel, import.meta.url)))
      if (pkg?.name === 'lazyhub' && typeof pkg.version === 'string') return pkg.version
    } catch { /* try the next */ }
  }
  return 'unknown'
}
