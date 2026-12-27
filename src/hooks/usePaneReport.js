/**
 * src/hooks/usePaneReport.js — what a list pane tells the shell, written once (R8, #486).
 *
 * Every list pane used to carry the same two effects, each with an `exhaustive-deps`
 * suppression: one reporting `{ loading, error, count, isStale }` to the status bar, and one
 * reporting which dialog is open (`dialogHint`) and claiming the dialog scope.
 *
 *   usePaneReport(onPaneState, { loading, error, count: items.length, isStale })
 *   const [dialog, setDialog] = usePaneDialog(onPaneState)
 *
 * `onPaneState` is read through a ref: the report is sent when a reported value changes, never
 * because the parent handed down a new callback. This is the one seam the shell's pane store
 * (R10 #488) replaces.
 */

import { useEffect, useRef, useState } from 'react'
import { useKeyScope } from '../keyscope.js'

/**
 * @param {((state: Record<string, any>) => void) | undefined} onPaneState
 * @param {{ loading?: boolean, error?: any, count?: number, isStale?: boolean }} report
 */
export function usePaneReport(onPaneState, { loading, error, count, isStale }) {
  const sink = useRef(onPaneState)
  sink.current = onPaneState
  useEffect(() => {
    sink.current?.(isStale === undefined ? { loading, error, count } : { loading, error, count, isStale })
  }, [loading, error, count, isStale])
}

/**
 * The pane's open dialog: claims the `dialog` scope while one is open (so the pane's own handler,
 * registered with `yieldToModal`, and the globals stand down) and reports it as `dialogHint`.
 * @template {string} D
 * @param {((state: Record<string, any>) => void) | undefined} onPaneState
 * @returns {[D | null, (next: D | null) => void]}
 */
export function usePaneDialog(onPaneState) {
  const [dialog, setDialog] = useState(/** @type {D | null} */ (null))
  const sink = useRef(onPaneState)
  sink.current = onPaneState
  useKeyScope('dialog', !!dialog)
  useEffect(() => {
    sink.current?.({ dialogHint: dialog || null })
    return () => { sink.current?.({ dialogHint: null }) }
  }, [dialog])
  return [dialog, setDialog]
}
