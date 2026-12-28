/**
 * config/tab-filter.js — the one list of filter keys a `[[tabs]]` pane accepts, and what each means (#749).
 *
 * Pure. Config validation drops a key this refuses (with a warning), and the pane translator
 * (features/tabs/filter-to-gh.js) uses the same rules, so a key is never accepted and then ignored:
 * every accepted key reaches the GitHub query (src/executor/prs.js, src/executor/issues.js).
 */

/** Keys both pane kinds honour. */
const SHARED_KEYS = ['author', 'assignee', 'state', 'label', 'repo', 'search']
/** Keys only PR panes honour: `reviewer` is review-requested; the rest are search qualifiers on PRs. */
const PR_ONLY_KEYS = ['reviewer', 'is_draft', 'has_changes_requested', 'merged_after', 'merged_before']

const STATES = { prs: ['open', 'closed', 'merged', 'all'], issues: ['open', 'closed', 'all'] }
const BOOLEAN_KEYS = new Set(['is_draft', 'has_changes_requested'])
const DATE_KEYS = new Set(['merged_after', 'merged_before'])
const SEARCH_MAX = 256
// Qualifiers that would leave the repository or change the kind of item the pane lists.
const FORBIDDEN_SEARCH = /(?:^|\s)-?(?:repo|org|user|owner|type|sort):|(?:^|\s)-?(?:is|type):(?:issue|pr|pull-request|discussion)\b/i
const REPO_NAME = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/
const LOGIN = /^(?:@me|[A-Za-z0-9][A-Za-z0-9_.-]*(?:\[bot\])?)$/

/**
 * True for a real calendar date written YYYY-MM-DD.
 * @param {unknown} value
 * @returns {boolean}
 */
export function isIsoDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const d = new Date(`${value}T00:00:00Z`)
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value
}

/** @param {string} text */
function hasControlChar(text) {
  return [...text].some(ch => ch.charCodeAt(0) < 0x20 || ch.charCodeAt(0) === 0x7f)
}

/**
 * Why a pane filter value cannot be used, or null when it can.
 * @param {string} key
 * @param {unknown} value
 * @param {'prs'|'issues'} kind
 * @returns {string|null}
 */
function problem(key, value, kind) {
  if (BOOLEAN_KEYS.has(key)) return typeof value === 'boolean' ? null : 'must be true or false'
  if (typeof value !== 'string') return 'must be a string'
  const text = value.trim()
  if (text === '') return 'must not be empty'
  if (key === 'state') return STATES[kind].includes(text) ? null : `must be one of ${STATES[kind].join(', ')}`
  if (DATE_KEYS.has(key)) return isIsoDate(text) ? null : 'must be a date written YYYY-MM-DD'
  if (key === 'repo') return REPO_NAME.test(text) ? null : 'must be owner/name'
  if (key === 'author' || key === 'assignee' || key === 'reviewer') return LOGIN.test(text) ? null : 'must be a login or @me'
  if (key === 'search') {
    if (hasControlChar(text)) return 'must not contain control characters or line breaks'
    if (text.length > SEARCH_MAX) return `is limited to ${SEARCH_MAX} characters`
    if (FORBIDDEN_SEARCH.test(text)) return 'may not use repo:, org:, user:, type:, sort: or is:issue/is:pr (the pane already fixes them)'
  }
  return null
}

/**
 * Check a pane's filter table. Each key is either kept (it reaches the query) or dropped with a reason.
 * @param {unknown} filter the `filter = { ... }` table of a pane
 * @param {'prs'|'issues'} [kind]
 * @returns {{filter: Record<string, string|boolean>, warnings: string[]}} warnings read "filter.<key> <why>"
 */
export function checkPaneFilter(filter, kind = 'prs') {
  /** @type {string[]} */
  const warnings = []
  /** @type {Record<string, string|boolean>} */
  const out = {}
  if (filter == null) return { filter: out, warnings }
  if (typeof filter !== 'object' || Array.isArray(filter)) return { filter: out, warnings: ['filter must be a table'] }
  const allowed = new Set(kind === 'issues' ? SHARED_KEYS : [...SHARED_KEYS, ...PR_ONLY_KEYS])
  for (const [key, value] of Object.entries(filter)) {
    if (!allowed.has(key)) {
      warnings.push(PR_ONLY_KEYS.includes(key) ? `filter.${key} only applies to PR panes — ignored` : `unsupported filter key "${key}"`)
      continue
    }
    const why = problem(key, value, kind)
    if (why) warnings.push(`filter.${key} ${why} — ignored`)
    else out[key] = typeof value === 'string' ? value.trim() : value
  }
  return { filter: out, warnings }
}
