// @ts-check
/**
 * src/hooks/useRowMarks.js -- rows marked in a list for one read action (#314).
 *
 * Marks are ids (PR or issue numbers) held for one list key: a new filter, scope, search or sort
 * is a new key, and the marks it held are gone. Marks never feed a write: write keys keep acting
 * on the cursor row only (docs/mockups/list-multi-mark.md, variant B).
 */

import { useCallback, useState } from 'react'
import { getAction, getActionConfig, matchesAction } from '../config/actions.js'

/** @type {ReadonlySet<number>} */
const NONE = new Set()

/**
 * @param {string} listKey  identity of the current filter/scope/search/sort
 * @returns {{ marked: ReadonlySet<number>, toggle: (id: number) => void, clear: () => void }}
 */
export function useRowMarks(listKey) {
  const [state, setState] = useState(() => ({ key: listKey, ids: NONE }))
  const marked = state.key === listKey ? state.ids : NONE
  const toggle = useCallback((/** @type {number} */ id) => {
    setState(prev => {
      const ids = new Set(prev.key === listKey ? prev.ids : NONE)
      if (ids.has(id)) ids.delete(id)
      else ids.add(id)
      return { key: listKey, ids }
    })
  }, [listKey])
  const clear = useCallback(() => setState({ key: listKey, ids: NONE }), [listKey])
  return { marked, toggle, clear }
}

/**
 * Esc clears the marks: while rows are marked, leaving the marking is "back one level"
 * (`app.back`, whose Esc never quits). `q` is not taken: it keeps its meaning. A config that
 * unbinds Esc from `app.back` has no clear key (v still unmarks, and a filter change clears).
 * @param {string} input
 * @param {{escape?: boolean}} key
 * @param {object} [config]
 */
export function isClearMarksKey(input, key, config = getActionConfig()) {
  return Boolean(key?.escape) && matchesAction('app.back', input, key, config)
}

/**
 * The hint for the clear key, from the registry: "Esc" while `app.back` has it, else null.
 * @param {object} [config]
 * @returns {string | null}
 */
export function clearMarksHint(config = getActionConfig()) {
  return getAction('app.back', config)?.keys?.includes('Esc') ? 'Esc' : null
}

/**
 * The links of the marked rows, in list order.
 * @param {Array<{number: number, url?: string}>} items
 * @param {ReadonlySet<number>} marked
 * @returns {string[]}
 */
export function markedLinks(items, marked) {
  return items.filter(item => marked.has(item.number) && item.url).map(item => String(item.url))
}
