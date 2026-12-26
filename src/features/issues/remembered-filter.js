// @ts-check
/**
 * src/features/issues/remembered-filter.js -- the issue list state filter, remembered per repository (#314).
 * Stored in [state] issueFilters (owner/name -> "open" | "closed" | "all"); read once when the list mounts.
 * The PR list keeps its own set in [state] prFilters (src/features/prs/remembered-filter.js).
 */

import { loadState, saveState } from '../../config.js'

const STATES = new Set(['open', 'closed', 'all'])

/**
 * @param {string} [repo]  owner/name
 * @returns {string | null}  the state last shown in this repository, or null
 */
export function rememberedIssueFilter(repo) {
  const saved = repo ? loadState().issueFilters?.[repo] : undefined
  return typeof saved === 'string' && STATES.has(saved) ? saved : null
}

/**
 * @param {string | undefined} repo  owner/name
 * @param {string} state
 */
export function rememberIssueFilter(repo, state) {
  if (!repo || !STATES.has(state)) return
  const previous = loadState().issueFilters
  if (previous?.[repo] === state) return
  saveState({ issueFilters: { ...(previous && typeof previous === 'object' ? previous : {}), [repo]: state } })
}
