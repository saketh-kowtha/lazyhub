/**
 * config/actions.js — action/key metadata from lazyhub.toml.
 */

import { loadConfig } from './loader.js'
import { buildEffectiveActionKeys, eventToTokens } from './keymap.js'

/** @type {any} */
let cachedConfig = null

/**
 *
 */
export function getActionConfig() {
  if (!cachedConfig) cachedConfig = loadConfig()
  return cachedConfig
}

/**
 *
 */
export function resetActionConfigCache() {
  cachedConfig = null
}

/**
 *
 * @param id
 * @param config
 */
export function getAction(/** @type {any} */ id, config = getActionConfig()) {
  return config?.actions?.[id] || null
}

/**
 * One help/footer row for an action, keyed by its effective binding (after `[keymaps.*]`
 * rebinds), so a rebind changes what the row shows. Null for an unknown or unbound action.
 * @param {string} id registry action id
 * @param {Record<string, any>} [config] effective config
 * @returns {{ id: string, key: string, label: string, description: string, group: string } | null} hint row
 */
export function actionHint(/** @type {any} */ id, config = getActionConfig()) {
  const action = getAction(id, config)
  if (!action) return null
  const key = effectiveHintKey(id, config)
  if (!key) return null
  return {
    id,
    key,
    label: action.label || id,
    description: action.description || '',
    group: action.group || '',
  }
}

/**
 *
 * @param ids
 * @param config
 */
export function actionHints(/** @type {any} */ ids, config = getActionConfig()) {
  const seen = new Set()
  const hints = []
  for (const id of ids) {
    const hint = actionHint(id, config)
    if (!hint) continue
    const sig = `${hint.key}:${hint.label}`
    if (seen.has(sig)) continue
    seen.add(sig)
    hints.push(hint)
  }
  return hints
}

const effectiveKeyCache = new WeakMap()

/**
 * Effective keys per action id for a config, built once per config object (handlers call this on every keypress).
 * @param {Record<string, any>} config effective config
 * @returns {Record<string, string[]>} action id to bound keys
 */
function effectiveKeys(config) {
  let keys = effectiveKeyCache.get(config)
  if (!keys) {
    keys = buildEffectiveActionKeys(config)
    effectiveKeyCache.set(config, keys)
  }
  return keys
}

/**
 * The key to show for an action: its effective binding after `[keymaps.*]`
 * rebinds, or null when the action is unbound. This is what every hint line
 * renders, so a hint can never name a key the keymap does not bind (#511).
 * @param {string} id registry action id
 * @param {Record<string, any>} [config] effective config
 * @returns {string|null} key label, e.g. 'Ctrl+R'
 */
export function effectiveHintKey(id, config = getActionConfig()) {
  const keys = effectiveKeys(config)
  const bound = keys[id] || []
  if (bound.length === 0) return null
  const action = getAction(id, config)
  return action?.hint && bound.length > 1 ? action.hint : bound[0]
}

/**
 * One hint line (`[j/k] nav  [Esc] exit`) generated from the registry.
 * Unbound actions are left out. An entry is an action id, or `[id, label]` to
 * override the registry label with a shorter one.
 * @param {(string|[string, string])[]} entries action ids
 * @param {Record<string, any>} [config] effective config
 * @returns {string} hint line
 */
export function hintLine(entries, config = getActionConfig()) {
  return hintItems(entries, config).map(({ key, label }) => `[${key}] ${label}`).join('  ')
}

/**
 * Footer items (`{ id, key, label }`, what `<Shell footer>` takes) generated from the registry,
 * like hintLine. Unbound actions are left out; `[id, label]` overrides the registry label.
 * @param {(string|[string, string])[]} entries action ids
 * @param {Record<string, any>} [config] effective config
 * @returns {{ id: string, key: string, label: string }[]} footer items
 */
export function hintItems(entries, config = getActionConfig()) {
  const items = []
  for (const entry of entries) {
    const [id, label] = Array.isArray(entry) ? entry : [entry, null]
    const key = effectiveHintKey(id, config)
    if (!key) continue
    items.push({ id, key, label: label ?? getAction(id, config)?.label ?? id })
  }
  return items
}

function matchesKeyToken(/** @type {any} */ token, /** @type {any} */ input, /** @type {any} */ key) {
  switch (token) {
    case 'Enter': return key.return
    case 'Esc': return key.escape
    case 'Tab': return key.tab && !key.shift
    case 'Shift+Tab': return key.tab && key.shift
    case 'Up': return key.upArrow
    case 'Down': return key.downArrow
    case 'Left': return key.leftArrow
    case 'Right': return key.rightArrow
    case 'Space': return input === ' '
    case 'Ctrl+A': return key.ctrl && input === 'a'
    case 'Ctrl+E': return key.ctrl && input === 'e'
    case 'Ctrl+G': return key.ctrl && (input === 'g' || input === '\x07')
    case 'Ctrl+Shift+G': return key.ctrl && input === 'G'
    case 'Ctrl+J': return key.ctrl && input === 'j'
    case 'Ctrl+K': return key.ctrl && input === 'k'
    case 'Ctrl+N': return key.ctrl && input === 'n'
    case 'Ctrl+P': return key.ctrl && input === 'p'
    case 'PageDown': return key.pageDown
    case 'PageUp': return key.pageUp
    case '<space><space>': return false
    default: return input === token && !key.ctrl && !key.meta
  }
}

/**
 *
 * @param id
 * @param input
 * @param key
 * @param config
 */
export function matchesAction(/** @type {any} */ id, /** @type {any} */ input, /** @type {any} */ key, config = getActionConfig()) {
  const action = getAction(id, config)
  const effective = effectiveKeys(config)[id] || action?.keys || []
  const event = eventToTokens(input, key)
  return Boolean(effective.some((/** @type {any} */ token) => event.has(token) || matchesKeyToken(token, input, key)))
}

/**
 *
 * @param id
 * @param fallback
 * @param config
 */
export function firstActionKey(/** @type {any} */ id, /** @type {any} */ fallback, config = getActionConfig()) {
  const action = getAction(id, config)
  return buildEffectiveActionKeys(config)[id]?.[0] || action?.keys?.[0] || fallback
}

/**
 *
 * @param scope
 * @param config
 */
export function actionsByScope(/** @type {any} */ scope, config = getActionConfig()) {
  return Object.entries(config?.actions || {})
    .filter(([, action]) => action.scope === scope)
    .map(([id, action]) => ({ id, ...action }))
}
