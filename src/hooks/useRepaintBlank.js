/**
 * useRepaintBlank: forces a real repaint after a resize clears the screen (#871).
 *
 * Ink skips a frame identical to the last one it drew. After the clear that `useTerminalSize`
 * writes, that would leave a width-only resize with a blank screen, so the app root is hidden for
 * one short frame (`useRepaintBlank`) and then shown again: the real frame is always written.
 */

import { useSyncExternalStore } from 'react'

const REPAINT_BLANK_MS = 60
let repaintBlank = false
/** @type {ReturnType<typeof setTimeout> | undefined} */
let repaintTimer
/** @type {Set<() => void>} */
const listeners = new Set()

/** @param {boolean} value */
function setRepaintBlank(value) {
  repaintBlank = value
  for (const l of listeners) l()
}

/**
 * @param {() => void} listener
 * @returns {() => void} unsubscribe
 */
function subscribe(listener) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

/** Hide the app for one short frame, then show it again. Called by `useTerminalSize` after it clears the screen. */
export function startRepaint() {
  setRepaintBlank(true)
  clearTimeout(repaintTimer)
  repaintTimer = setTimeout(() => setRepaintBlank(false), REPAINT_BLANK_MS)
}

/**
 * True for one short moment after a resize clears the screen: the app root draws nothing, then everything again.
 * @returns {boolean} whether the root should be hidden
 */
export function useRepaintBlank() {
  return useSyncExternalStore(subscribe, () => repaintBlank, () => false)
}
