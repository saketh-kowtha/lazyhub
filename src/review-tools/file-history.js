/**
 * src/review-tools/file-history.js - pure answers over fetchFileHistory() output (#835):
 * "who last changed this file" and "who changed it most". No I/O.
 *
 * An author is counted by GitHub login; a commit with no linked account falls back to the
 * git author name (keyed apart from logins so a name never merges into a login).
 */

const who = c => (c.authorLogin ? { key: `login:${c.authorLogin}`, login: c.authorLogin } : { key: `name:${c.authorName}`, login: null })

/**
 * @param {{ commits: object[], truncation?: { capped?: boolean, reason?: string, nextCursor?: string } }} history
 * @returns {{ lastChanged: object|null, mostChanged: { login: string|null, name: string, count: number, lastDate: string }[], total: number, complete: boolean, truncation: object }}
 *   mostChanged is sorted by count, then most recent change, then name. When `complete` is false
 *   the counts cover only the commits read: say so wherever they are shown.
 */
export function summarizeFileHistory(history) {
  const commits = history?.commits || []
  const truncation = history?.truncation || { capped: false }
  let lastChanged = null
  for (const c of commits) {
    if (!lastChanged || c.committedDate > lastChanged.committedDate) lastChanged = c
  }
  const byAuthor = new Map()
  for (const c of commits) {
    const { key, login } = who(c)
    const row = byAuthor.get(key) || { login, name: c.authorName, count: 0, lastDate: '' }
    row.count += 1
    if (c.committedDate > row.lastDate) row.lastDate = c.committedDate
    byAuthor.set(key, row)
  }
  const mostChanged = [...byAuthor.values()].sort((a, b) =>
    b.count - a.count || (a.lastDate < b.lastDate ? 1 : a.lastDate > b.lastDate ? -1 : 0) || (a.login || a.name).localeCompare(b.login || b.name))
  return {
    lastChanged: lastChanged
      ? { oid: lastChanged.oid, committedDate: lastChanged.committedDate, messageHeadline: lastChanged.messageHeadline, authorLogin: lastChanged.authorLogin, authorName: lastChanged.authorName, pr: lastChanged.pr }
      : null,
    mostChanged,
    total: commits.length,
    complete: !truncation.capped,
    truncation,
  }
}
