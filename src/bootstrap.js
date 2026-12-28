/**
 * bootstrap.js — runs BEFORE any Ink UI is rendered.
 * Steps:
 *   1. Detect gh CLI
 *   2. Detect gh auth status
 *   3. Detect repo context
 *   4. Hand off to renderApp()
 */

import { execa } from 'execa'
import { loadSavedRepo, saveDefaultRepo, writeDefaultConfig } from './config.js'
import { accountFingerprint, setCacheIdentity } from './cache.js'
import { runGh } from './executor/core.js'
import { classifyHostMismatch, classifyGhFailure } from './executor/classify.js'
import readline from 'readline'

// ─── Step 1: detect gh ────────────────────────────────────────────────────────

/**
 *
 */
export async function detectGh() {
  return (await probeGh()).ok
}

/** Startup probes must not block a launch for the 30 s default: a hung gh (keychain prompt, slow credential helper) is reported instead (B12). */
export const BOOT_PROBE_TIMEOUT_MS = 10_000

const isTimeout = err => /timed out after/i.test(String(err?.message || ''))

/**
 * Like detectGh(), but says why it failed: `timedOut` means gh exists but did not answer.
 *
 * @returns {Promise<{ok: boolean, timedOut?: boolean, version?: string}>}
 */
export async function probeGh() {
  try {
    const out = await runGh(['--version'], { json: false, timeout: BOOT_PROBE_TIMEOUT_MS })
    return { ok: true, version: String(out || '').match(/gh version (\S+)/)?.[1] }
  } catch (err) {
    return { ok: false, timedOut: isTimeout(err) }
  }
}

/**
 * Plain-language lines for a classified failure: cause, command, notes.
 *
 * @param {Record<string, any>} f classified failure (cause, fix, fixHint, notes)
 * @returns {string}
 */
export function formatFailureLines(f) {
  const lines = [`  ✗ ${f.cause}`]
  if (f.fix) lines.push(`    Run: ${f.fix}`)
  else if (f.fixHint) lines.push(`    ${f.fixHint}`)
  for (const n of f.notes || []) lines.push(`    ${n}`)
  return lines.join('\n')
}

/** A gh that never answered is not "not installed", and not offline. */
const HUNG_GH = `  ✗ gh did not respond within ${BOOT_PROBE_TIMEOUT_MS / 1000}s.
    A keychain prompt or a slow credential helper may be waiting. Run \`gh auth status\` in this terminal, answer any prompt, then restart lazyhub.`

/**
 *
 * @param platform
 */
export function printInstallInstructions(platform) {
  console.error('\n  ✗ gh (GitHub CLI) is not installed.\n')

  if (platform === 'darwin') {
    console.error('  Install it with Homebrew:')
    console.error('    brew install gh\n')
  } else if (platform === 'linux') {
    console.error('  Install on Ubuntu/Debian:')
    console.error('    curl -fsSL https://cli.github.com/packages/githubcli-archive-keyring.gpg \\')
    console.error('      | sudo dd of=/usr/share/keyrings/githubcli-archive-keyring.gpg')
    console.error('    echo "deb [arch=$(dpkg --print-architecture) signed-by=/usr/share/keyrings/githubcli-archive-keyring.gpg] https://cli.github.com/packages stable main" \\')
    console.error('      | sudo tee /etc/apt/sources.list.d/github-cli.list > /dev/null')
    console.error('    sudo apt update && sudo apt install gh')
    console.error('')
    console.error('  Install on Fedora/RHEL:')
    console.error('    sudo dnf install gh\n')
  } else if (platform === 'win32') {
    console.error('  Install on Windows (choose one):')
    console.error('    winget install --id GitHub.cli')
    console.error('    scoop install gh\n')
  } else {
    console.error('  Install instructions: https://cli.github.com\n')
  }
}

// ─── Step 2: detect auth ──────────────────────────────────────────────────────

/**
 * Split a git remote URL into { host, path, ssh }. Handles https (optional
 * user and port), `ssh://[user@]host[:port]/path`, and scp-like
 * `[user@]host:path`. Ports are dropped: they belong to the git transport, not
 * to the API host gh authenticates against. Returns null for other forms.
 *
 * @param {string} url
 * @returns {{host: string, path: string, ssh: boolean}|null}
 */
export function parseRemoteUrl(url) {
  let m = url.match(/^https?:\/\/(?:[^@/]+@)?([^/:]+)(?::\d+)?\/(.+)$/i)
  if (m) return { host: m[1], path: m[2], ssh: false }
  m = url.match(/^ssh:\/\/(?:[^@/]+@)?([^/:]+)(?::\d+)?\/(.+)$/i)
  if (m) return { host: m[1], path: m[2], ssh: true }
  m = url.match(/^(?:[^@/\s]+@)?([^/:\s]+):(?!\/\/)(.+)$/)
  if (m) return { host: m[1], path: m[2], ssh: true }
  return null
}

// The remote URL is attacker-controlled in a cloned repo: only plain hostnames
// (no leading '-', no shell/terminal metacharacters) reach ssh, env or output.
const isValidHost = (h) => /^[A-Za-z0-9][A-Za-z0-9._-]{0,252}$/.test(h)

// Forges that are not GitHub: a remote there says nothing about the GitHub host to
// query and must never become an owner/name (a GitLab clone is not a lazyhub repo).
const FOREIGN_FORGE = /(^|\.)(gitlab\.com|bitbucket\.org|codeberg\.org|sr\.ht|dev\.azure\.com|visualstudio\.com|sourceforge\.net)$|^(gitlab|bitbucket)\./i

/**
 * @param {string} host
 */
export const isForeignForge = (host) => FOREIGN_FORGE.test(host)

/**
 * The remote that names this checkout's GitHub repository: `origin`, else the
 * first other remote, skipping remotes on other forges (a GitLab origin with a
 * GitHub mirror remote, or a clone whose only remote is `upstream`).
 *
 * @returns {Promise<{name: string, parsed: {host: string, path: string, ssh: boolean}}|null>}
 */
async function pickRemote() {
  const usable = (url) => {
    const parsed = parseRemoteUrl(url.trim())
    return parsed && !isForeignForge(parsed.host) ? parsed : null
  }
  const origin = await execa('git', ['remote', 'get-url', 'origin'], { reject: false })
  if (origin.exitCode === 0) {
    const parsed = usable(origin.stdout)
    if (parsed) return { name: 'origin', parsed }
  }
  // 128 is "not a git repository": nothing to scan. Anything else (no origin, or an
  // origin on another forge) falls through to the other remotes.
  if (origin.exitCode === 128) return null
  const all = await execa('git', ['remote', '-v'], { reject: false })
  if (all.exitCode !== 0) return null
  const seen = new Set()
  for (const line of (all.stdout || '').split('\n')) {
    const m = line.match(/^(\S+)\t(.+) \(fetch\)$/)
    if (!m || m[1] === 'origin' || seen.has(m[1])) continue
    seen.add(m[1])
    const parsed = usable(m[2])
    if (parsed) return { name: m[1], parsed }
  }
  return null
}

/**
 * Resolve an SSH host (possibly a ~/.ssh/config alias) to the real hostname
 * with `ssh -G`. Returns null when ssh is missing or yields no hostname.
 *
 * @param {string} alias
 */
async function resolveSshHostname(alias) {
  try {
    // `--` ends option parsing; the alias is also charset-checked by the caller.
    const result = await execa('ssh', ['-G', '--', alias], { reject: false, timeout: 3000 })
    const m = (result.stdout || '').match(/^hostname\s+(\S+)/m)
    return m && isValidHost(m[1]) ? m[1] : null
  } catch {
    return null
  }
}

/**
 * The host named by `origin`, with SSH aliases resolved. `resolved` is false
 * when an SSH host could not be resolved and may be an alias, not a real host.
 *
 * @returns {Promise<{host: string, resolved: boolean}|null>}
 */
async function resolveRemoteHost() {
  try {
    const picked = await pickRemote()
    if (!picked) return null
    const { parsed } = picked
    if (!isValidHost(parsed.host)) return null
    if (!parsed.ssh) return { host: parsed.host, resolved: true }
    const real = await resolveSshHostname(parsed.host)
    // GitHub's SSH-over-443 endpoint is not an API host.
    const host = (real || parsed.host).replace(/^ssh\.github\.com$/i, 'github.com')
    return { host, resolved: !!real }
  } catch {
    return null
  }
}

/**
 * The hostname of the `origin` remote (SSH aliases resolved), or null when not
 * in a git repo, no origin is set, or the URL can't be parsed.
 */
export async function detectHostFromRemote() {
  return (await resolveRemoteHost())?.host ?? null
}

/**
 * Check that the user is authenticated with `gh` for the target hostname
 * (GH_HOST if set, otherwise github.com).
 *
 * Uses `gh auth token` rather than `gh auth status`: the former exits 0 iff
 * there is a valid token for the host, while `gh auth status` can exit
 * non-zero when a secondary host has issues — falsely marking GHE users as
 * unauthenticated when they're perfectly logged in.
 */
export async function checkAuth() {
  return (await checkAuthDetailed()).ok
}

/**
 * checkAuth() plus the reason it failed, so callers can tell "not logged in"
 * from "gh is too old for `auth token`" or "gh did not answer".
 *
 * @param {string} [explicitHost] host to check; default is GH_HOST, else github.com
 * @returns {Promise<{ok: boolean, timedOut?: boolean, failure?: ReturnType<typeof classifyGhFailure>}>}
 */
export async function checkAuthDetailed(explicitHost) {
  const host = explicitHost ?? process.env.GH_HOST
  const args = host
    ? ['auth', 'token', '--hostname', host]
    : ['auth', 'token']
  try {
    // runGh throws on non-zero exit and returns null on empty output.
    const token = await runGh(args, { json: false, timeout: BOOT_PROBE_TIMEOUT_MS })
    // Scope shared caches to this account (#520) without another lookup: only a
    // one-way fingerprint is kept, never the credential itself. A probe of a named
    // host (doctor, #751) is not the session's account and leaves the scope alone.
    if (explicitHost === undefined) setCacheIdentity({ account: accountFingerprint(typeof token === 'string' ? token.trim() : '') })
    return { ok: !!token }
  } catch (err) {
    if (isTimeout(err)) return { ok: false, timedOut: true }
    return { ok: false, failure: classifyGhFailure(err, host ? { host } : {}) }
  }
}

/**
 * Parse `gh auth status` output to find any host the user is logged into.
 * Prefers a host marked as the active account; otherwise returns the first
 * logged-in host found. Returns null if nothing is logged in.
 *
 * Why: `gh auth token` without `--hostname` only checks github.com. When a
 * user is GHE-only logged in and runs lazyhub outside a git repo (so the
 * remote-based GH_HOST auto-detect can't fire), the default check misses
 * their existing login and prompts a bogus re-login.
 */
export async function listAuthenticatedHosts() {
  try {
    // gh reports on stderr (and exits non-zero when any host has issues); combine
    // keeps both, and a GhError still carries the output in .stderr.
    let text
    try {
      text = await runGh(['auth', 'status'], { json: false, combine: true })
    } catch (err) {
      text = err.stderr
    }
    const hosts = []
    let active = null
    for (const block of (text || '').split(/\n\s*\n/)) {
      const loginMatch = block.match(/Logged in to (\S+)/)
      if (!loginMatch) continue
      hosts.push(loginMatch[1])
      if (!active && /Active account:\s*true/.test(block)) active = loginMatch[1]
    }
    return { hosts, active: active || hosts[0] || null }
  } catch {
    return { hosts: [], active: null }
  }
}

/**
 * The active (else first) logged-in host, or null.
 */
export async function detectAuthenticatedHost() {
  return (await listAuthenticatedHosts()).active
}

/**
 * Choose the GH_HOST for this run from the git remote and gh's logins. The
 * remote's host is only used when gh is logged in to it; an SSH alias or a
 * separate SSH hostname must never become GH_HOST on its own.
 *
 * @returns {Promise<{host: string|null, note?: string, error?: string, mismatch?: {needed: string, signedIn: string[]}}>}
 */
export async function selectGhHost() {
  const remote = await resolveRemoteHost()
  if (!remote || remote.host.toLowerCase() === 'github.com') return { host: null }
  const { hosts } = await listAuthenticatedHosts()
  if (hosts.some(h => h.toLowerCase() === remote.host.toLowerCase())) return { host: remote.host }
  const others = hosts.filter(h => h.toLowerCase() !== 'github.com')
  if (others.length === 1) {
    return { host: others[0], note: `Remote host ${remote.host} is not a gh login; using ${others[0]}.` }
  }
  // Nothing logged in and the host is a real one: let the login flow offer it.
  if (hosts.length === 0 && remote.resolved) return { host: remote.host }
  const mismatch = { needed: remote.host, signedIn: hosts }
  const f = classifyHostMismatch(mismatch)
  return {
    host: null,
    mismatch,
    error: [`  ✗ ${f.cause}`, ...f.notes.map(n => `    ${n}`)].join('\n'),
  }
}

/**
 *
 */
export function hasBrowser() {
  if (process.platform === 'darwin') return true
  if (process.platform === 'win32') return true
  if (process.env.DISPLAY || process.env.WAYLAND_DISPLAY) return true
  return false
}

/**
 * Ask whether to run `gh auth login` now. Opt-in: only `y` or `yes` accepts; Enter, anything else,
 * Ctrl+C and end of input all decline. Resolves once the prompt is closed, so stdin is free for gh.
 *
 * @param {{input?: any, output?: any, command?: string}} [io]
 * @returns {Promise<boolean>}
 */
export function confirmLogin({ input = process.stdin, output = process.stdout, command = 'gh auth login' } = {}) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input, output, terminal: Boolean(input.isTTY && output.isTTY) })
    let settled = false
    const done = (answer) => {
      if (settled) return
      settled = true
      rl.close()
      resolve(answer)
    }
    rl.on('SIGINT', () => done(false))
    rl.on('close', () => done(false))
    rl.question(`  Sign in now? lazyhub will run \`${command}\` and hand the terminal to gh. [y/N] `, (answer) => {
      done(/^\s*y(es)?\s*$/i.test(answer))
    })
  })
}

/**
 *
 */
export async function getLoggedInUser() {
  try {
    return await runGh(['api', 'user', '--jq', '.login'], { json: false })
  } catch {
    return null
  }
}

/**
 *
 */
async function runLoginFlow() {
  const ghHost = process.env.GH_HOST
  if (process.env.GITHUB_TOKEN) {
    process.stdout.write('  lazyhub needs GitHub access. Signing in with GITHUB_TOKEN...\n')
    try {
      const loginArgs = ghHost
        ? ['auth', 'login', '--hostname', ghHost, '--with-token']
        : ['auth', 'login', '--with-token']
      // The token travels on stdin only: never argv, env, or the gh call history.
      await runGh(loginArgs, { json: false, stdin: process.env.GITHUB_TOKEN })
      return
    } catch {
      // fall through
    }
  }

  // No terminal (CI, pipe): an interactive prompt would hang forever. Print
  // guidance and return; bootstrap()'s checkAuth() then exits non-zero.
  if (!process.stdin.isTTY) {
    console.error('\n  ✗ Not authenticated and no interactive terminal is available.')
    console.error('    Run `gh auth login` first, or set GH_TOKEN to a valid token.')
    return
  }

  const loginArgs = ['auth', 'login']
  if (ghHost) loginArgs.push('--hostname', ghHost)
  const command = `gh ${loginArgs.join(' ')}`
  // Never sign in unasked: the user confirms, or gets the exact command to run themselves.
  if (!(await confirmLogin({ command }))) {
    process.stdout.write('\n')
    console.error(`  Not signed in. Sign in when you are ready with:\n    ${command}\n  then run lazyhub again.\n`)
    process.exit(1)
  }
  process.stdout.write('  Starting login...\n')
  // gh owns the terminal and waits on the user, so no timeout; lazyhub never sees a token.
  // checkAuth() after the flow reports the outcome.
  await runGh(loginArgs, { interactive: true, timeout: 0 }).catch(() => {})
}

// ─── Step 3: detect repo context ─────────────────────────────────────────────

/**
 *
 */
export async function detectRepo() {
  // 1. Parse git remote origin URL — fast, no network needed. Host-agnostic:
  // an SSH alias or separate SSH hostname never matches GH_HOST literally.
  try {
    const parsed = (await pickRemote())?.parsed
    const match = parsed?.path.match(/^([^/\s]+\/[^/\s]+?)(?:\.git)?\/?$/)
    if (match) return match[1]
  } catch { /* not in a git repo */ }

  // 2. Let gh resolve it from the git context
  const viewArgs = ['repo', 'view', '--json', 'name,owner']
  try {
    const data = await runGh(viewArgs)
    if (data?.owner?.login && data.name) return `${data.owner.login}/${data.name}`
  } catch { /* gh can't figure it out */ }

  return null
}

/**
 *
 */
export async function listRepos() {
  return (await listReposDetailed()).repos
}

/**
 * listRepos() plus the classified failure, so "gh said no" is never shown as
 * "you have no repositories" (B3, B9, B10, B11).
 *
 * @returns {Promise<{repos: any[], failure?: ReturnType<typeof classifyGhFailure>}>}
 */
export async function listReposDetailed() {
  try {
    const repos = await runGh([
      'repo', 'list',
      '--limit', '20',
      '--json', 'name,nameWithOwner',
    ])
    return { repos: Array.isArray(repos) ? repos : [] }
  } catch (err) {
    return { repos: [], failure: classifyGhFailure(err) }
  }
}

/**
 *
 * @param repos
 */
async function pickRepoInteractive(repos) {
  return new Promise((resolve) => {
    if (repos.length === 0) {
      console.error('  No repositories found for this account.')
      console.error('  Run lazyhub inside a clone, or name one: lazyhub --repo owner/name')
      resolve(null)
      return
    }

    let selected = 0

    if (process.stdin.isTTY) {
      process.stdin.setRawMode(true)
    }
    process.stdin.resume()
    process.stdin.setEncoding('utf8')

    const render = () => {
      process.stdout.write('\x1b[2J\x1b[H')
      process.stdout.write('  Select a repository (j/k or ↑↓ to move, Enter to select):\n\n')
      repos.forEach((repo, i) => {
        const prefix = i === selected ? '  ▶ ' : '    '
        process.stdout.write(`${prefix}${repo.nameWithOwner}\n`)
      })
    }

    render()

    const onKeypress = (key) => {
      if (key === '\x1b[A' || key === 'k') {
        selected = Math.max(0, selected - 1)
        render()
      } else if (key === '\x1b[B' || key === 'j') {
        selected = Math.min(repos.length - 1, selected + 1)
        render()
      } else if (key === '\r' || key === '\n') {
        process.stdin.removeListener('data', onKeypress)
        if (process.stdin.isTTY) {
          process.stdin.setRawMode(false)
        }
        process.stdin.pause()
        process.stdout.write('\x1b[2J\x1b[H')
        resolve(repos[selected].nameWithOwner)
      } else if (key === '\x03') {
        process.exit(0)
      }
    }

    process.stdin.on('data', onKeypress)
  })
}

// ─── Open a PR/issue by reference (#315) ─────────────────────────────────────

/**
 * Decide whether `repo#number` is a PR or an issue with one read-only API call.
 * Any failure defaults to 'pr'; the detail view then shows its normal error UI
 * for not-found / no-access.
 * @param {string} repo "owner/name"
 * @param {number} number
 * @returns {Promise<'pr'|'issue'>}
 */
export async function resolveItemKind(repo, number) {
  try {
    const out = await runGh(['api', `repos/${repo}/issues/${number}`, '--jq', 'has("pull_request")'], { json: false })
    return String(out).trim() === 'false' ? 'issue' : 'pr'
  } catch {
    return 'pr'
  }
}

// ─── Main bootstrap() ─────────────────────────────────────────────────────────

/**
 *
 * @param renderApp
 * @param {object} [root0]
 * @param {string} [root0.repo] repository chosen in the first-run flow
 * @param {string} [root0.repoOverride] repository named by `--repo` (this launch only, never saved)
 * @param {{repo: string|null, number: number, kind: 'pr'|'issue'|null, host: string|null}|null} [root0.open]
 *   validated PR/issue reference from the command line (see parseItemReference)
 */
export async function bootstrap(renderApp, { repo: chosenRepo, repoOverride, open = null } = /** @type {{repo?: string, repoOverride?: string, open?: any}} */ ({})) {
  // Write default config on first run
  writeDefaultConfig()
  // Reached with a chosenRepo only when first-run onboarding completed (cancel exits earlier).
  if (chosenRepo) saveDefaultRepo(chosenRepo)

  // Step 1 — detect gh
  const probe = await probeGh()
  if (!probe.ok) {
    if (probe.timedOut) console.error(`\n${HUNG_GH}\n`)
    else printInstallInstructions(process.platform)
    process.exit(1)
  }

  // A reference URL names its host (already checked against the allowlist).
  if (open?.host) process.env.GH_HOST = open.host

  // Pick the GHE host from the git remote, but only if gh is logged in to it
  // (SSH aliases and ssh-only hostnames are not API hosts). An explicit
  // GH_HOST always wins.
  if (!process.env.GH_HOST) {
    const sel = await selectGhHost()
    if (sel.error && (repoOverride || open?.repo)) {
      // An explicit repository outranks the clone's remote: stay on the default host.
      console.error(`  note: the git remote's host is not a gh login; opening ${repoOverride || open.repo} on github.com instead. For an enterprise host: GH_HOST=<host> lazyhub --repo ${repoOverride || open.repo}`)
    } else if (sel.error) {
      console.error(`\n${sel.error}\n`)
      process.exit(1)
    } else if (sel.host) {
      process.env.GH_HOST = sel.host
      if (sel.note) process.stdout.write(`  ${sel.note}\n`)
    }
  }

  // Step 2 — detect auth
  let auth = await checkAuthDetailed()
  if (auth.timedOut) { console.error(`\n${HUNG_GH}\n`); process.exit(1) }
  // An old gh without `auth token` is not "logged out": tell the user to update it (B5).
  if (auth.failure?.kind === 'gh_too_old') { console.error(`\n${formatFailureLines(auth.failure)}\n`); process.exit(1) }
  let isLoggedIn = auth.ok
  if (!isLoggedIn && !process.env.GH_HOST) {
    // Covers the GHE-only-login-outside-a-git-repo case where checkAuth
    // defaulted to github.com and missed the user's actual login.
    const authedHost = await detectAuthenticatedHost()
    if (authedHost) {
      process.env.GH_HOST = authedHost
      isLoggedIn = await checkAuth()
    }
  }
  if (!isLoggedIn) {
    const host = process.env.GH_HOST || 'github.com'
    process.stdout.write(`  Not authenticated with ${host}.\n`)
    await runLoginFlow()

    const stillLoggedIn = await checkAuth()
    if (!stillLoggedIn) {
      console.error(`\n  ✗ GitHub authentication failed for ${host}.`)
      console.error(`    Please run: gh auth login${process.env.GH_HOST ? ` --hostname ${process.env.GH_HOST}` : ''}\n`)
      process.exit(1)
    }

    const username = await getLoggedInUser()
    if (username) {
      process.stdout.write(`  ✓ Logged in as ${username}\n`)
    }
  }

  // Step 3 — detect repo context
  // Precedence: repo picked this launch in onboarding > repo detected from the
  // current directory > repo saved by onboarding ([defaults].repo) > interactive picker.
  // A reference names its repo; a bare #N / N needs the current directory's repo.
  // `--repo` (repoOverride) names the repository for this launch only: it wins over everything and is never saved.
  // `repoSource` records where the repository came from; the review queue (#177) starts filtered
  // to it only when it is the clone the user launched in or named with --repo.
  /** @type {'reference'|'flag'|'cwd'|'onboarding'|'saved'|'picker'} */
  let repoSource = 'cwd'
  let repo
  if (open) {
    if (open.repo) { repo = open.repo; repoSource = 'reference' } else if (repoOverride) { repo = repoOverride; repoSource = 'flag' } else repo = await detectRepo()
  } else if (repoOverride) { repo = repoOverride; repoSource = 'flag' } else if (chosenRepo) { repo = chosenRepo; repoSource = 'onboarding' } else {
    repo = await detectRepo()
    if (!repo) { repo = loadSavedRepo(); repoSource = 'saved' }
  }
  if (open && !repo) {
    console.error(`\n  ✗ #${open.number} needs a repository: run inside a clone, or use owner/repo#${open.number}.\n`)
    process.exit(2)
  }
  if (!repo) {
    const { repos, failure } = await listReposDetailed()
    if (failure) {
      console.error(`\n${formatFailureLines(failure)}\n`)
      process.exit(1)
    }
    repo = await pickRepoInteractive(repos)
    if (!repo) {
      console.error('\n  ✗ No repository selected. Exiting.\n')
      process.exit(1)
    }
    repoSource = 'picker'
  }
  process.env.GHUI_REPO = repo
  process.env.GHUI_REPO_SOURCE = repoSource

  if (open) {
    const kind = open.kind || await resolveItemKind(repo, open.number)
    if (kind === 'issue') process.env.GHUI_ISSUE = String(open.number)
    else { process.env.GHUI_PR = String(open.number); process.env.GHUI_VIEW = 'detail' }
  }

  // Step 4 — hand off to Ink
  if (typeof renderApp === 'function') {
    renderApp()
  }
}

// ─── Headless preflight for `lazyhub --mcp` (#518) ───────────────────────────

/**
 * Check gh and auth for a headless caller (MCP stdio) without prompting,
 * printing or spawning a login. stdout stays reserved for JSON-RPC; the caller
 * writes `message` to stderr. Sets GH_HOST / GHUI_REPO when they can be
 * resolved; an unresolved repo is not an error (tools return MCP_INVALID_REPO).
 *
 * @returns {Promise<{ok: boolean, message?: string}>}
 */
export async function headlessPreflight() {
  const probe = await probeGh()
  if (probe.timedOut) return { ok: false, message: `lazyhub --mcp: gh did not respond within ${BOOT_PROBE_TIMEOUT_MS / 1000}s (keychain prompt or slow credential helper?); run \`gh auth status\`, then restart` }
  if (!probe.ok) {
    return { ok: false, message: 'lazyhub --mcp: gh (GitHub CLI) is not installed; install it from https://cli.github.com, run `gh auth login`, then restart' }
  }
  if (!process.env.GH_HOST) {
    const sel = await selectGhHost()
    if (sel.error) {
      const needed = sel.mismatch?.needed
      return { ok: false, message: `lazyhub --mcp: repository host ${needed ?? '(unknown)'} is not a gh login; run \`gh auth login${needed ? ` --hostname ${needed}` : ''}\`, then restart` }
    }
    if (sel.host) process.env.GH_HOST = sel.host
  }
  let loggedIn = await checkAuth()
  if (!loggedIn && !process.env.GH_HOST) {
    const authedHost = await detectAuthenticatedHost()
    if (authedHost) {
      process.env.GH_HOST = authedHost
      loggedIn = await checkAuth()
    }
  }
  if (!loggedIn) {
    const host = process.env.GH_HOST
    return { ok: false, message: `lazyhub --mcp: not authenticated with ${host || 'github.com'}; run \`gh auth login${host ? ` --hostname ${host}` : ''}\`, then restart` }
  }
  const repo = (await detectRepo()) || loadSavedRepo()
  if (repo) process.env.GHUI_REPO = repo
  return { ok: true }
}
