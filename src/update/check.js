/**
 * update/check.js - read GitHub's latest lazyhub release through the user's own github.com gh login, and only with one (#892).
 *
 * One fixed object read (`gh api repos/<repo>/releases/latest`), at most once per 24 hours, always
 * against github.com whatever GH_HOST says. It sends nothing about the user. A failed read (no
 * github.com login, offline, rate limited) is recorded with its timestamp too, so there is no
 * retry storm, and is otherwise silent. Nothing here ever installs anything.
 */

import { runGh } from '../executor.js'
import { isNewerRelease, parseVersion } from './version.js'
import { REPO, isFresh, readCache, releaseUrl, writeCache } from './state.js'

const READ_TIMEOUT_MS = 8000

/**
 * @typedef {{latest: string|null, url: string|null, checkedAt: number, notifiedVersion: string|null}} Checked
 */

/**
 * Check for a newer release, using the cache while it is under 24 hours old.
 * @param {{now?: number, run?: typeof runGh, force?: boolean}} [opts] force: ignore the interval (the user asked)
 * @returns {Promise<{cache: Checked, fetched: boolean, failed: boolean}>}
 */
export async function checkForUpdate({ now = Date.now(), run = runGh, force = false } = {}) {
  const previous = readCache()
  if (!force && previous && isFresh(previous, now)) return { cache: previous, fetched: false, failed: false }
  let latest = previous?.latest ?? null
  let failed = false
  try {
    // `gh api --hostname github.com` also succeeds anonymously with no github.com login, which would be a
    // network call outside the user's own session: require the login first, else skip quietly.
    await run(['auth', 'status', '--hostname', 'github.com'], { timeout: READ_TIMEOUT_MS, json: false, skipDaemon: true, priority: 'low' })
    const release = await run(
      ['api', '--hostname', 'github.com', `repos/${REPO}/releases/latest`, '--jq', '{tag_name, prerelease, draft}'],
      { timeout: READ_TIMEOUT_MS, skipDaemon: true, priority: 'low' },
    )
    const v = parseVersion(release?.tag_name)
    // A prerelease, a draft or a tag that is not strict semver is not "latest": ignore it, keep what we knew.
    if (v && v.pre === null && release?.prerelease !== true && release?.draft !== true) latest = `${v.major}.${v.minor}.${v.patch}`
  } catch {
    failed = true
  }
  const cache = { checkedAt: now, latest, url: latest ? releaseUrl(latest) : null, notifiedVersion: previous?.notifiedVersion ?? null }
  writeCache(cache)
  return { cache, fetched: true, failed }
}

/**
 * The version to announce, or null: newer than `current`, and not already announced.
 * @param {Checked} cache
 * @param {string} current
 * @returns {string|null}
 */
export function versionToAnnounce(cache, current) {
  return cache.latest && isNewerRelease(cache.latest, current) && cache.notifiedVersion !== cache.latest ? cache.latest : null
}
