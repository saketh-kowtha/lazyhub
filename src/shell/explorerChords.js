/**
 * src/shell/explorerChords.js — the seam between the Ctrl+W chords (#788) and the explorer pane (#790).
 * The shell resolves `Ctrl+W h/l/</>` from the registry; the explorer registers one handler here
 * while it is on screen. With no explorer, the chords are hidden from help and the palette and do nothing.
 */

/** Registry ids of the explorer chords. */
export const EXPLORER_ACTIONS = Object.freeze(['go.explorer-left', 'go.explorer-right', 'go.explorer-shrink', 'go.explorer-grow'])

let handler = null

/**
 * Register the explorer's chord handler.
 * @param {(actionId: string) => void} fn called with the registry id
 * @returns {() => void} unregister
 */
export function registerExplorerHandler(fn) {
  handler = fn
  return () => { if (handler === fn) handler = null }
}

/** @returns {boolean} whether an explorer is listening */
export function explorerAvailable() {
  return handler !== null
}

/**
 * Deliver an explorer chord.
 * @param {string} actionId one of EXPLORER_ACTIONS
 * @returns {boolean} true when the explorer took it
 */
export function dispatchExplorerAction(actionId) {
  if (!handler || !EXPLORER_ACTIONS.includes(actionId)) return false
  handler(actionId)
  return true
}

/**
 * Keep only the continuations that can do something right now: the explorer chords need a registered explorer.
 * An empty result means the prefix should not arm at all (Ctrl+W elsewhere is a no-op).
 * @param {Array<{actionId?: string}>} items continuations of a prefix
 * @returns {Array<{actionId?: string}>}
 */
export function liveContinuations(items) {
  return explorerAvailable() ? items : items.filter(c => !EXPLORER_ACTIONS.includes(c.actionId))
}
