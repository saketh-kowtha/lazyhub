/**
 * cli/doctor/gh.js — is the GitHub CLI installed, answering and logged in?
 * Read-only: runs `gh --version` and `gh auth token` per host (the token is never
 * printed or kept), and turns a failure into the cause plus the next step.
 * The login that matters is the one on the host lazyhub will use (#751).
 */

import { probeGh, checkAuthDetailed, formatFailureLines, BOOT_PROBE_TIMEOUT_MS } from '../../bootstrap.js'

const DEFAULT_HOST = 'github.com'
// Same shape the config schema accepts for [defaults].repo_host.
const HOST_RE = /^[A-Za-z0-9]([A-Za-z0-9.-]{0,251}[A-Za-z0-9])?(:\d{1,5})?$/

/**
 * Which hosts doctor checks. `used` is the host lazyhub talks to: GH_HOST, else the host saved
 * with the repository, else github.com. The others are listed for information only.
 * @param {{env?: Record<string, string|undefined>, savedHost?: string}} [input] environment and saved [defaults].repo_host
 * @returns {{used: string, source: string, others: string[]}} hosts
 */
export function resolveHosts({ env = process.env, savedHost = '' } = {}) {
  const used = env.GH_HOST || savedHost || DEFAULT_HOST
  const source = env.GH_HOST ? 'GH_HOST' : savedHost ? 'saved repo_host' : 'default'
  const others = []
  for (const host of [savedHost, DEFAULT_HOST]) {
    if (host && host.toLowerCase() !== used.toLowerCase() && !others.some(o => o.toLowerCase() === host.toLowerCase())) others.push(host)
  }
  return { used, source, others }
}

/**
 * @param {{ok: boolean, timedOut?: boolean, failure?: any}} a auth result for `host`
 * @param {string} host host that was checked
 * @returns {string} what went wrong and the command that fixes it
 */
function failureLabel(a, host) {
  if (a.timedOut) return `gh auth token did not respond for ${host}; run gh auth status`
  const failure = a.failure || { cause: `Not logged in to ${host}`, fix: host === DEFAULT_HOST ? 'gh auth login' : `gh auth login --hostname ${host}` }
  return `${host}: ${formatFailureLines(failure).replace(/^ {2}✗ /, '').replace(/\n {4}/g, '; ')}`
}

/**
 * @param {{probe?: typeof probeGh, auth?: (host: string) => ReturnType<typeof checkAuthDetailed>, env?: Record<string, string|undefined>, savedHost?: string}} [deps]
 * @returns {Promise<{ok: boolean, checks: {ok: boolean, label: string}[]}>}
 */
export async function checkGh({ probe = probeGh, auth = checkAuthDetailed, env = process.env, savedHost = '' } = {}) {
  const found = await probe()
  if (!found.ok) {
    const label = found.timedOut
      ? `gh did not respond within ${BOOT_PROBE_TIMEOUT_MS / 1000}s (keychain prompt or slow credential helper?); run gh auth status`
      : 'gh (GitHub CLI) is not installed; install it from https://cli.github.com, then run gh auth login'
    return { ok: false, checks: [{ ok: false, label }] }
  }
  const checks = [{ ok: true, label: `gh installed${found.version ? ` (${found.version})` : ''}` }]
  const { used, source, others } = resolveHosts({ env, savedHost })
  if (!HOST_RE.test(used)) {
    checks.push({ ok: false, label: `${source === 'GH_HOST' ? 'GH_HOST' : 'The saved repo_host'} is not a valid host name; fix it or run gh auth login --hostname <host>` })
    return { ok: false, checks }
  }
  // The host lazyhub uses decides pass or fail; the other hosts only inform.
  const a = await auth(used)
  const from = source === 'default' ? '' : ` (the host lazyhub uses, from ${source})`
  if (a.ok) checks.push({ ok: true, label: `Logged in to ${used}${from}` })
  else checks.push({ ok: false, label: `${failureLabel(a, used)}${from}` })
  for (const host of others) {
    if (!HOST_RE.test(host)) continue
    const other = await auth(host)
    checks.push({ ok: true, label: other.ok ? `Logged in to ${host} (not the host lazyhub uses)` : `Not logged in to ${host} (not the host lazyhub uses; only matters if you use it: gh auth login --hostname ${host})` })
  }
  return { ok: checks.every(c => c.ok), checks }
}
