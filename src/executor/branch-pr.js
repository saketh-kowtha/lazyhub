/**
 * Which PR belongs to a local branch (#757).
 *
 * `gh pr list --head <branch>` matches the head ref name in every fork, so a clone of cli/cli on
 * `trunk` would be handed a stranger's fork PR whose base is trunk. A PR belongs to the branch when
 * its head is this repository, or when its head repository is owned by whoever the branch pushes to
 * (a contributor's own fork PR). The matching is pure; the git lookup is `branchPushOwner`.
 */
import { runGit } from './git.js'

/** The fields `gh pr list` must return for `pickBranchPR`. */
export const BRANCH_PR_FIELDS = 'isCrossRepository,headRepositoryOwner'

/**
 * The owner in a git remote URL (https, ssh://, scp-like git@host:owner/repo), or null.
 * @param {unknown} url
 * @returns {string|null}
 */
export function ownerFromRemoteUrl(url) {
  if (typeof url !== 'string') return null
  const m = url.trim().match(/^(?:[a-z][a-z0-9+.-]*:\/\/(?:[^/@]+@)?[^/]+\/|[^/@\s]+@[^:/\s]+:)([^/\s]+)\/[^/\s]+?(?:\.git)?\/?$/i)
  return m ? m[1] : null
}

/**
 * First PR whose head is this repository or is owned by `pushOwner`.
 * @param {any} prs decoded `gh pr list` rows
 * @param {string|null} [pushOwner] owner of the remote the branch pushes to
 * @returns {any|null}
 */
export function pickBranchPR(prs, pushOwner = null) {
  if (!Array.isArray(prs)) return null
  const want = typeof pushOwner === 'string' && pushOwner ? pushOwner.toLowerCase() : null
  return prs.find(pr => {
    if (!pr || typeof pr !== 'object') return false
    if (pr.isCrossRepository === false) return true
    const login = pr.headRepositoryOwner?.login
    return Boolean(want && typeof login === 'string' && login.toLowerCase() === want)
  }) || null
}

/**
 * Owner of the remote a branch pushes to, from `rev-parse --abbrev-ref <branch>@{push}` output
 * ("fork/feat") and `git remote -v` output. null when either does not say.
 * @param {string} pushRef
 * @param {string} remotes
 * @returns {string|null}
 */
export function pushOwnerFrom(pushRef, remotes) {
  const ref = String(pushRef || '').trim()
  const rows = String(remotes || '').split('\n').map(l => l.split(/\s+/)).filter(r => r[0] && r[1])
  const names = [...new Set(rows.map(r => r[0]))].sort((a, b) => b.length - a.length)
  const name = names.find(n => ref.startsWith(`${n}/`))
  const row = rows.find(r => r[0] === name)
  return row ? ownerFromRemoteUrl(row[1]) : null
}

/**
 * The owner the branch pushes to, in the launch directory's checkout. Never throws.
 * @param {string} branch
 * @param {string} [cwd]
 * @returns {Promise<string|null>}
 */
export async function branchPushOwner(branch, cwd = process.cwd()) {
  if (typeof branch !== 'string' || !branch || branch.startsWith('-')) return null
  try {
    const ref = await runGit(['rev-parse', '--abbrev-ref', `${branch}@{push}`], { cwd, reject: false })
    if (ref.exitCode) return null
    const remotes = await runGit(['remote', '-v'], { cwd, reject: false })
    if (remotes.exitCode) return null
    return pushOwnerFrom(ref.stdout, remotes.stdout)
  } catch {
    return null
  }
}
