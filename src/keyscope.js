/**
 * keyscope.js — keyboard scope isolation for Ink TUI.
 *
 * Prevents key handlers in lower-priority components from firing when a
 * higher-priority scope (e.g. text input dialog) is active.
 *
 * Since #483 this is a thin layer over src/focus: one root useInput, a stack of
 * entries, claims made synchronously in a layout effect.
 *
 * Scope priority: global(0) < pane(1) < view(2) < overlay(3) < dialog(4) < input(5)
 *
 * Usage:
 *   const { isActive } = useKeyScope with scope 'pane'
 *   useInput(handler, { isActive })
 *
 *   // Or the convenience hook that combines claim + handler:
 *   useScopedInput('view', (input, key) => { … })
 *
 * Legacy aliases kept for backward compat: list=pane, detail=view
 */

import React from 'react'
import { FocusProvider, useBadgeScope as useFocusBadgeScope, useFocusEntry, useFocusScope } from './focus/FocusProvider.js'
import { focusRouter } from './focus/router.js'
import { SCOPE_LEVEL, isModalScope } from './focus/scopes.js'

export { SCOPE_LEVEL, isModalScope }

/**
 * True when `scope` is a full-screen view (detail, diff, comments, ...).
 * @param {string} scope scope name
 * @returns {boolean} whether it is the view scope
 */
export function isViewScope(scope) {
  return SCOPE_LEVEL[scope] === SCOPE_LEVEL.view
}

/**
 * The scope on top of the stack right now (synchronous; the React copy from
 * useActiveScope trails by a microtask). For key handlers, which must not read stale state.
 * @returns {string} scope name
 */
export function liveScope() {
  return focusRouter.activeScope()
}

/**
 * True while a focused text box holds its own `input` claim (`useTextFieldScope`), also when the
 * dialog or overlay around it claimed later. Readline keys the field handles (Ctrl+A start of
 * line) must then not also fire a global action (#485).
 * @returns {boolean} whether a text field has focus
 */
export function textFieldFocused() {
  return focusRouter.hasTextField()
}

/**
 * KeyScopeProvider — kept under its old name; it is the focus manager's provider.
 *
 * @param {{ children: import('react').ReactNode }} props - React children
 * @returns {import('react').ReactElement} Provider element wrapping children
 */
export function KeyScopeProvider({ children }) {
  return React.createElement(FocusProvider, null, children)
}

/**
 * Claim a keyboard scope for this component.
 * Pass active=false to not claim (useful for conditional input modes).
 * Returns { isActive } — true iff this component's scope is the top of stack.
 *
 * @param {string} scope - Scope name from SCOPE_LEVEL (global/pane/view/overlay/dialog/input)
 * @param {boolean} [active=true] - When false, scope is not claimed and isActive is always false
 * @returns {{ isActive: boolean, activeScope: string }} current scope activation state
 */
export const useKeyScope = (scope, active = true) => useFocusEntry(null, null, { scope, active })

/**
 * The claim a focused text box makes for itself (#484, #689): `input`, so typed letters never
 * reach a global prefix (`g`) or pane key even where the parent forgot to claim a modal scope.
 * The status bar chip looks through it to the dialog or overlay that holds the field.
 * @param {boolean} [active=true] - claim only while the field has focus
 * @returns {{ isActive: boolean, activeScope: string }} current scope activation state
 */
export const useTextFieldScope = (active = true) => useFocusEntry(null, null, { scope: 'input', active, field: true })

/** Read the current scope without claiming one. */
export function useActiveScope() {
  return useFocusScope()
}

/** The scope the status bar chip names: the active scope, looking through a text field's own claim. */
export function useBadgeScope() {
  return useFocusBadgeScope()
}

/**
 * Convenience: claim a keyboard scope AND wire up a key handler in one call.
 * The handler only fires when this component's scope is the top of the stack.
 *
 * @param {string} scope - Scope name (global/pane/view/overlay/dialog/input)
 * @param {(input:string, key:object) => void} handler - key handler
 * @param {object} [opts]
 * @param {boolean} [opts.active=true] - When false, neither claims scope nor wires handler
 */
export function useScopedInput(scope, handler, opts = {}) {
  const active = opts.active !== false
  return useFocusEntry(null, handler, { scope, active })
}
