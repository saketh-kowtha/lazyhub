/**
 * src/hooks/usePaletteBridge.js — what the active list offers the command palette (#709).
 *
 * The highlighted row, the pane's refresh and the PR scope cycle live in the list, not in the
 * App, so the palette cannot reach them through `selectedItem`. A list publishes one stable
 * bridge through `onPaneState({ palette })`; its members read the latest values through a ref
 * and call the same functions the list's own keys call:
 *
 *   usePaletteBridge(onPaneState, 'prs', { item, open, refresh, cycleScope, scope })
 *
 * `item` and `scope` are values; `open(view)`, `refresh()` and `cycleScope()` are optional
 * capabilities. A capability the list does not pass is absent from the bridge, so the palette
 * hides the action that needs it instead of listing a no-op.
 */

import { useEffect, useRef } from 'react'

/**
 * @param {((state: Record<string, any>) => void) | undefined} onPaneState
 * @param {string} id which list this is ('prs' | 'issues' | 'queue'); the App only uses a bridge whose id matches the view
 * @param {{ item?: object|null, scope?: string, open?: (view: string) => void, refresh?: () => void, cycleScope?: () => void }} api
 */
export function usePaletteBridge(onPaneState, id, api) {
  const latest = useRef(api)
  latest.current = api
  const sink = useRef(onPaneState)
  sink.current = onPaneState
  // Which capabilities exist is fixed by the kind of list, so the bridge is built once per mount.
  const has = useRef(null)
  if (!has.current) has.current = new Set(Object.keys(api).filter(name => typeof api[name] === 'function'))
  useEffect(() => {
    const call = name => (has.current.has(name) ? (...args) => latest.current[name]?.(...args) : undefined)
    const bridge = {
      id,
      get item() { return latest.current.item ?? null },
      get scope() { return latest.current.scope },
      open: call('open'),
      refresh: call('refresh'),
      cycleScope: call('cycleScope'),
    }
    sink.current?.({ palette: bridge })
    return () => { sink.current?.({ palette: null }) }
  }, [id])
}
