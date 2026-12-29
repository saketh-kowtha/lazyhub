/**
 * update/state.js - the on/off gate and the on-disk cache of the update check (#892).
 *
 * No network and no gh here, so `lazyhub --version` and `lazyhub doctor` can read the cache cheaply.
 * The cache lives in the state dir (private 0700 dir, 0600 file) and holds only public data:
 * when we last looked, the latest release version, and the version we already told the user about.
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { ensurePrivateDir, stateDir, writePrivateFile } from '../secure-fs.js'
import { cleanVersion, isNewerRelease, parseVersion } from './version.js'

export const CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000
export const REPO = 'saketh-kowtha/lazyhub'

/** Arguments that mean a machine, not a person, is reading: never check, never print a notice. */
const MACHINE_ARGS = new Set(['--json', '--mcp', 'mcp-server', 'serve', 'status', 'watch-only', '--print-heap-limit', '--debug-state'])

/** @param {string|undefined} v */
const truthy = (v) => v !== undefined && !['', '0', 'false', 'no', 'off'].includes(v.trim().toLowerCase())

/**
 * @typedef {{checkedAt: number, latest: string|null, url: string|null, notifiedVersion: string|null}} UpdateCache
 */

/**
 * Release page for a validated version; built here, never taken from the API response.
 * @param {string} version
 */
export function releaseUrl(version) {
  return `https://github.com/${REPO}/releases/tag/v${version}`
}

/**
 * Why the update check is off, or null when it may run. The order is the order a user would debug in.
 * @param {{env?: NodeJS.ProcessEnv, toml?: any, stdin?: {isTTY?: boolean}, stdout?: {isTTY?: boolean}, argv?: string[]}} [opts]
 * @returns {string|null}
 */
export function updateCheckOff({ env = process.env, toml, stdin = process.stdin, stdout = process.stdout, argv = process.argv.slice(2) } = {}) {
  if (truthy(env.LAZYHUB_NO_UPDATE_CHECK)) return 'LAZYHUB_NO_UPDATE_CHECK is set'
  if (toml?.updates?.check === false) return '[updates].check = false'
  if (truthy(env.CI)) return 'CI is set'
  if (!stdin?.isTTY || !stdout?.isTTY) return 'not a terminal'
  if (argv.some(a => MACHINE_ARGS.has(a) || a === 'json' || a.startsWith('--format=json'))) return 'machine-readable mode'
  return null
}

/** @returns {string} */
export const cachePath = () => join(stateDir(), 'update-check.json')

/**
 * The cached check, or null when absent or not a valid cache (anything off is ignored, never trusted).
 * @returns {UpdateCache|null}
 */
export function readCache() {
  try {
    const raw = JSON.parse(readFileSync(cachePath(), 'utf8'))
    if (!raw || typeof raw !== 'object' || !Number.isFinite(raw.checkedAt)) return null
    const latest = raw.latest == null ? null : cleanVersion(raw.latest)
    const notified = raw.notifiedVersion == null ? null : cleanVersion(raw.notifiedVersion)
    if (raw.latest != null && (!latest || parseVersion(latest)?.pre)) return null
    return { checkedAt: raw.checkedAt, latest, url: latest ? releaseUrl(latest) : null, notifiedVersion: notified }
  } catch {
    return null
  }
}

/**
 * Persist the cache. Best effort: an unwritable state dir only means the next start checks again.
 * @param {UpdateCache} cache
 * @returns {boolean}
 */
export function writeCache(cache) {
  try {
    ensurePrivateDir(stateDir())
    writePrivateFile(cachePath(), `${JSON.stringify({ schemaVersion: 1, ...cache })}\n`)
    return true
  } catch {
    return false
  }
}

/**
 * True while a cached check is under 24 hours old (a timestamp from the far future is stale, not trusted).
 * @param {{checkedAt: number}|null} cache
 * @param {number} now
 */
export function isFresh(cache, now) {
  return !!cache && cache.checkedAt <= now + CHECK_INTERVAL_MS && now - cache.checkedAt < CHECK_INTERVAL_MS
}

/**
 * The newer version the cache knows about, or null. No network.
 * @param {string} current
 * @returns {string|null}
 */
export function cachedUpdate(current) {
  const cache = readCache()
  return cache?.latest && isNewerRelease(cache.latest, current) ? cache.latest : null
}

/**
 * Remember that the user has been told about `version`, so it is shown once.
 * @param {string} version
 */
export function markNotified(version) {
  const cache = readCache() ?? { checkedAt: 0, latest: null, url: null, notifiedVersion: null }
  writeCache({ ...cache, notifiedVersion: version })
}
