/**
 * compile-cache.js — turn on Node's on-disk compile cache at startup (#617).
 *
 * Node >= 22.1 can keep V8's compiled code for each module on disk, so a later start skips most of
 * the parse and compile work for the bundled chunks. Older Node has no module.enableCompileCache:
 * nothing happens there. Any failure (read-only dir, odd Node) is swallowed; startup never fails or
 * prints because of it. LAZYHUB_NO_COMPILE_CACHE=1 turns it off.
 *
 * The cache lives under the OS cache dir, never in the repo and never in ~/.config/lazyhub.
 * bin/lazyhub.js imports this statically (it is bundled into the entry, no extra chunk), so it uses
 * only Node builtins and syntax that the node-guard's oldest Node can still parse.
 */
import nodeModule from 'node:module'
import { homedir } from 'node:os'
import { join } from 'node:path'

/**
 * The compile-cache directory: XDG_CACHE_HOME, else ~/Library/Caches (macOS), %LOCALAPPDATA%
 * (Windows) or ~/.cache, then lazyhub/compile.
 * @param {NodeJS.ProcessEnv} [env]
 * @param {string} [platform]
 * @param {string} [home]
 * @returns {string}
 */
export function compileCacheDir(env = process.env, platform = process.platform, home = homedir()) {
  let base = env.XDG_CACHE_HOME
  if (!base && platform === 'win32') base = env.LOCALAPPDATA || join(home, 'AppData', 'Local')
  if (!base && platform === 'darwin') base = join(home, 'Library', 'Caches')
  if (!base) base = join(home, '.cache')
  return join(base, 'lazyhub', 'compile')
}

/**
 * Enable the compile cache when this Node has it and the user has not opted out.
 * @param {object} [opts]
 * @param {{ enableCompileCache?: (dir: string) => unknown }} [opts.module] node:module (tests inject a stub)
 * @param {NodeJS.ProcessEnv} [opts.env]
 * @param {string} [opts.platform]
 * @param {() => string} [opts.home]
 * @returns {string|null} the directory handed to Node, or null when nothing was called
 */
export function enableCompileCache(opts = {}) {
  try {
    const mod = opts.module || nodeModule
    const env = opts.env || process.env
    if (typeof mod.enableCompileCache !== 'function') return null
    if (env.LAZYHUB_NO_COMPILE_CACHE && env.LAZYHUB_NO_COMPILE_CACHE !== '0') return null
    const dir = compileCacheDir(env, opts.platform || process.platform, (opts.home || homedir)())
    // Node creates the directory; an unwritable one comes back as status FAILED, not a throw.
    mod.enableCompileCache(dir)
    return dir
  } catch {
    return null
  }
}
