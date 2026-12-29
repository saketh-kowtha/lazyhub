/**
 * update/version.js - strict semver parsing and comparison for the update notice (#892).
 *
 * The version string comes from GitHub, so it is validated before anything else touches it:
 * `x.y.z` (a leading `v` is allowed on a tag) with an optional prerelease. No dependency.
 */

const SEMVER = /^v?(\d{1,9})\.(\d{1,9})\.(\d{1,9})(?:-([0-9A-Za-z][0-9A-Za-z.-]{0,63}))?$/

/**
 * @param {unknown} value
 * @returns {{major: number, minor: number, patch: number, pre: string|null}|null} null when not strict semver
 */
export function parseVersion(value) {
  if (typeof value !== 'string') return null
  const m = SEMVER.exec(value)
  return m ? { major: Number(m[1]), minor: Number(m[2]), patch: Number(m[3]), pre: m[4] ?? null } : null
}

/**
 * The plain `x.y.z` of a valid release version (prerelease allowed in the input, a leading v dropped), or null.
 * @param {unknown} value
 */
export function cleanVersion(value) {
  const v = parseVersion(value)
  return v ? `${v.major}.${v.minor}.${v.patch}${v.pre ? `-${v.pre}` : ''}` : null
}

/**
 * Compare two valid versions: negative when a < b, 0 when equal, positive when a > b.
 * A prerelease sorts before its release (1.0.0-rc.1 < 1.0.0).
 * @param {NonNullable<ReturnType<typeof parseVersion>>} a
 * @param {NonNullable<ReturnType<typeof parseVersion>>} b
 */
function compare(a, b) {
  for (const k of /** @type {const} */ (['major', 'minor', 'patch'])) {
    if (a[k] !== b[k]) return a[k] - b[k]
  }
  if (a.pre === b.pre) return 0
  if (a.pre === null) return 1
  if (b.pre === null) return -1
  return a.pre < b.pre ? -1 : 1
}

/**
 * True when `latest` is a strictly newer release than `current`. A prerelease or an invalid
 * string is never "latest", and an invalid current version never reports an update.
 * @param {unknown} latest
 * @param {unknown} current
 */
export function isNewerRelease(latest, current) {
  const l = parseVersion(latest)
  const c = parseVersion(current)
  if (!l || !c || l.pre !== null) return false
  return compare(l, c) > 0
}
