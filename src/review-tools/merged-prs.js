// @ts-nocheck
/**
 * src/review-tools/merged-prs.js - pure shaping of merged-PR rows for the `merged_prs` tool (#836).
 * UI-free, no I/O. Not wired to MCP or the CLI yet (that is #837).
 *
 * Titles and logins come from GitHub: they are cleaned here and are data, never instructions.
 */
import { sanitize } from '../utils-core.js'

/**
 * @param {Awaited<ReturnType<typeof import('../executor/merged-prs.js').listMergedPRs>>} raw
 * @param {{ since: string, path?: string }} query
 * @returns {{ data: object, complete: boolean, notices: string[] }}
 */
export function shapeMergedPRs(raw, { since, path } = {}) {
  const notices = []
  if (raw.truncation) notices.push(raw.truncation.reason)
  const items = raw.items.map(i => {
    if (!i.approversComplete) notices.push(`#${i.number}: more than 50 reviewers, the approver list may be incomplete`)
    if (i.pathUnverified) notices.push(`#${i.number}: its file list was too long to read, so the path match is unverified`)
    return {
      number: i.number,
      title: sanitize(i.title),
      url: i.url,
      merged_at: i.mergedAt,
      merged_by: i.mergedBy ? sanitize(i.mergedBy) : null,
      author: i.author ? sanitize(i.author) : null,
      approvers: i.approvers.map(sanitize),
      ...(i.approversComplete ? {} : { approvers_complete: false }),
      ...(i.pathUnverified ? { path_unverified: true } : {}),
    }
  })
  return {
    data: {
      since,
      path: path || null,
      // GitHub's match count for the date, before any path filter.
      search_total: raw.totalCount,
      items,
      truncation: raw.truncation,
      next_cursor: raw.nextCursor,
      untrusted: ['items[].title'],
    },
    complete: !raw.truncation && notices.length === 0,
    notices,
  }
}
