/**
 * features/tabs/filter-to-gh.js — translate TOML pane filters to executor args.
 *
 * The accepted keys and their checks live in config/tab-filter.js (the same ones config validation
 * applies), so every key kept here reaches the GitHub query.
 */

import { checkPaneFilter } from '../../config/tab-filter.js'

const ARG_NAMES = {
  is_draft: 'isDraft',
  has_changes_requested: 'hasChangesRequested',
  merged_after: 'mergedAfter',
  merged_before: 'mergedBefore',
}

/**
 * @param {object} filter
 * @param {object} [options]
 * @param {number} [options.limit]
 * @param {'prs'|'issues'} [options.kind] the pane kind; issue panes refuse PR-only keys
 */
export function filterToGh(filter = {}, { limit = 25, kind = 'prs' } = {}) {
  const checked = checkPaneFilter(filter, kind)
  const out = { limit }
  for (const [key, value] of Object.entries(checked.filter)) out[ARG_NAMES[key] || key] = value
  return { filter: out, warnings: checked.warnings }
}
