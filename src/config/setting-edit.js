/**
 * src/config/setting-edit.js — which settings the app may edit, and how (epic #900, T4).
 *
 * One answer for the settings page and the writer: `settingEdit(path)` says whether a key is edited
 * with a toggle, a picker or a text box, or why it is read-only; `validateSetting` runs the schema's
 * own field spec on a value, so the page and the loader never disagree.
 *
 * Read-only on purpose (THREAT_MODEL T8, governance erosion): authority settings ([agent], [scopes],
 * [daemon], [ipc]), consent ([ai.login]), the trust anchor ([meta]) and secrets. The page that an
 * agent-driven session may be steering must not be a place to grant write authority.
 */

import { BUILTIN_THEME_NAMES } from '../themes/names.js'
import { FIELD_SPECS, fieldError } from './schema.js'

const SECRET_KEY = /(_key|token|secret|password)$/

/**
 * Whether the setting holds a credential: shown as "set" or "not set", never as a value.
 * @param {string} path dotted setting path
 * @returns {boolean} true for a secret
 */
export function isSecretPath(path) {
  return SECRET_KEY.test(path.split('.').pop() || '')
}

const EDIT_IN_FILE = 'Lists and tables: edit lazyhub.toml for now.'

/** Sections that grant or limit authority: file-only. */
const AUTHORITY = ['agent', 'daemon', 'ipc', 'scopes']

/** Fields the page edits that have no entry in a flat field spec (theme and queue have bespoke validators). */
/** @type {Record<string, Record<string, any>>} */
const SPECIAL = {
  'theme.name': { type: 'string', enum: ['auto', ...BUILTIN_THEME_NAMES] },
  'queue.stale_days': { type: 'integer', validate: (/** @type {number} */ v) => (v >= 1 && v <= 365 ? null : 'must be between 1 and 365') },
}

/**
 * @typedef {Object} SettingEdit
 * @property {'bool'|'enum'|'text'|'panes'|'editor'|'readonly'} kind how the setting is edited
 * @property {Record<string, any>} [spec] the field spec (bool, enum, text)
 * @property {string} [reason] why it cannot be edited here (readonly, editor)
 */

/**
 * How a setting is edited.
 * @param {string} path dotted path, e.g. "layout.sidebar_width"
 * @returns {SettingEdit} the edit kind, with the spec or the reason
 */
export function settingEdit(path) {
  const segs = path.split('.')
  const top = segs[0]
  if (isSecretPath(path)) return { kind: 'readonly', reason: 'Read-only: set it in env or lazyhub.toml.' }
  if (AUTHORITY.includes(top)) return { kind: 'readonly', reason: 'Read-only: grants authority; edit lazyhub.toml.' }
  if (top === 'meta') {
    return { kind: 'readonly', reason: segs[1] === 'config_url' ? 'Read-only: trust anchor; edit lazyhub.toml.' : 'Read-only: written by lazyhub.' }
  }
  if (top === 'state') return { kind: 'readonly', reason: 'Read-only: lazyhub runtime state.' }
  if (path === 'defaults.repo' || path === 'defaults.repo_host') return { kind: 'readonly', reason: 'Read-only: chosen at first run.' }
  if (top === 'ai' && segs[1] === 'login') return { kind: 'readonly', reason: 'Read-only: consent via `lazyhub ai login`.' }
  if (path === 'editor.command' || path === 'editor.custom_command') return { kind: 'readonly', reason: 'Read-only: runs a command; edit lazyhub.toml.' }
  if (path === 'ai.openai_base_url' || path === 'ai.openai_compatible.base_url') return { kind: 'readonly', reason: 'Read-only: where your key goes; edit lazyhub.toml.' }
  if (path === 'app.active_panes') return { kind: 'panes' }

  const key = segs[segs.length - 1]
  const spec = SPECIAL[path] ?? FIELD_SPECS[segs.slice(0, -1).join('.')]?.[key]
  if (!spec || !spec.type) return { kind: 'editor', reason: EDIT_IN_FILE }
  if (spec.type === 'boolean') return { kind: 'bool', spec }
  if (spec.enum) return { kind: 'enum', spec }
  if (['string', 'integer', 'number'].includes(spec.type)) return { kind: 'text', spec }
  return { kind: 'editor', reason: EDIT_IN_FILE }
}

/**
 * Turn what was typed into a value and check it with the schema's field spec.
 * @param {string} path dotted setting path
 * @param {unknown} input typed text, or the value itself for a toggle or picker
 * @returns {{ ok: true, value: any } | { ok: false, error: string }} the value to write, or why not
 */
export function validateSetting(path, input) {
  const edit = settingEdit(path)
  if (!edit.spec) return { ok: false, error: edit.reason || 'This setting is not editable here.' }
  let value = input
  if (typeof input === 'string' && (edit.spec.type === 'integer' || edit.spec.type === 'number')) {
    const text = input.trim()
    if (text === '') return { ok: false, error: 'enter a number' }
    if (!/^-?\d+(\.\d+)?$/.test(text)) return { ok: false, error: 'must be a number' }
    value = Number(text)
    if (edit.spec.type === 'integer' && Number.isInteger(value) && !Number.isSafeInteger(value)) return { ok: false, error: 'number is too large' }
  } else if (typeof input === 'string' && edit.spec.type === 'string') {
    value = input.trim()
  }
  const error = fieldError(edit.spec, value)
  return error ? { ok: false, error } : { ok: true, value }
}
