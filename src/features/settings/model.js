/**
 * src/features/settings/model.js — pure view model for the settings list (epic #900, T3).
 *
 * Turns the config layers into one row per setting: its value, its default and where the value
 * comes from (default, file, env or remote). No I/O and no React; `layers.js` reads the files and
 * `list.jsx` draws the result.
 *
 * Secrets (API keys) never leave this module as a value: a secret row carries only "set" or "not set".
 */

import { isPlainObject } from '../../config/schema.js'
import { isSecretPath, settingEdit } from '../../config/setting-edit.js'

export { isSecretPath }

/** Environment variables that can supply a setting. `fileWins`: the env var is used only while the file value is empty. */
export const ENV_OVERRIDES = {
  'ai.anthropic_api_key': { name: 'ANTHROPIC_API_KEY', fileWins: true },
  'ai.openai_api_key':    { name: 'OPENAI_API_KEY', fileWins: true },
  'ai.openai_base_url':   { name: 'OPENAI_BASE_URL', fileWins: true },
  'ui.no_color':          { name: 'NO_COLOR', fileWins: false },
  'ai.review.provider':   { name: 'LAZYHUB_AI_PROVIDER', fileWins: false },
}

const GROUP_TITLES = {
  meta: 'About this file',
  theme: 'Theme',
  'theme.overrides': 'Theme overrides',
  defaults: 'Repository and defaults',
  app: 'App',
  panes: 'Panes',
  'features.prs': 'Pull requests',
  'features.issues': 'Issues',
  'features.actions': 'Actions',
  layout: 'Layout',
  diff: 'Diff',
  editor: 'Editor',
  ipc: 'IDE socket',
  updates: 'Updates',
  ui: 'Interface',
  queue: 'Review queue',
  'queue.sets': 'Review queue sets',
  tabs: 'Tabs',
  agent: 'Agents',
  daemon: 'Daemon',
  ai: 'AI assistant',
  'ai.openai_compatible': 'OpenAI-compatible endpoint',
  'ai.login': 'Coding CLI logins',
  'ai.review': 'AI review',
  'ai.second_opinion': 'Second opinion',
  'ai.second_opinion.map': 'Second opinion map',
  'ai.budget': 'AI budget',
  keymaps: 'Keymaps',
  actions: 'Keys',
}

/** Groups drawn last: they are long, and the settings people change come first. */
const LAST_GROUPS = ['meta', 'keymaps', 'actions']

/**
 * @param {any} obj tree to read
 * @param {string[]} segs path segments
 * @returns {any} the value at the path, or undefined
 */
function getAt(obj, segs) {
  let cur = obj
  for (const s of segs) {
    if (!isPlainObject(cur) && !Array.isArray(cur)) return undefined
    cur = cur[s]
  }
  return cur
}

/**
 * @param {any} a first value
 * @param {any} b second value
 * @returns {boolean} deep equality for plain config values
 */
function same(a, b) {
  return JSON.stringify(a) === JSON.stringify(b)
}

/**
 * Show one config value as plain text. Callers sanitize before drawing.
 * @param {any} v config value
 * @returns {string} display text
 */
export function formatValue(v) {
  if (v === undefined || v === null) return '(none)'
  if (typeof v === 'boolean') return v ? 'on' : 'off'
  if (typeof v === 'string') return v === '' ? '(empty)' : v
  if (Array.isArray(v)) return v.length === 0 ? '(none)' : v.map(x => (isPlainObject(x) ? '{…}' : String(x))).join(', ')
  if (isPlainObject(v)) return Object.keys(v).length === 0 ? '(none)' : `${Object.keys(v).length} entries`
  return String(v)
}

const ACRONYMS = { ai: 'AI', api: 'API', url: 'URL', ipc: 'IPC', ui: 'UI', pr: 'PR', prs: 'PRs', cli: 'CLI', usd: 'USD', ms: 'ms', id: 'ID', openai: 'OpenAI' }

/**
 * "sidebar_width" to "Sidebar width".
 * @param {string} key last path segment
 * @returns {string} label
 */
function humanize(key) {
  const words = key.split(/[_-]+/).map((w, i) => {
    if (ACRONYMS[w]) return ACRONYMS[w]
    return i === 0 ? w.charAt(0).toUpperCase() + w.slice(1) : w
  })
  return words.join(' ')
}

/**
 * @param {string} group group id (a dotted TOML section path)
 * @returns {string} display title
 */
export function groupTitle(group) {
  if (GROUP_TITLES[group]) return GROUP_TITLES[group]
  const scope = /^scopes\.(.+)$/.exec(group)
  if (scope) return `Scope: ${scope[1]}`
  return group
}

/**
 * Value and default text for tables shown as one row.
 * @param {string} kind actions | keymaps | panes | tabs
 * @param {any} v the table
 * @returns {string} summary
 */
function summarize(kind, v) {
  if (!isPlainObject(v)) return formatValue(v)
  if (kind === 'actions') return Array.isArray(v.keys) && v.keys.length ? v.keys.join(' ') : 'unbound'
  if (kind === 'keymaps') return `${Object.keys(v).length} bindings`
  if (kind === 'panes') return String(v.label || 'pane')
  if (kind === 'tabs') {
    const panes = Array.isArray(v.panes) ? v.panes.length : 0
    return `${v.label || v.id} · ${panes} pane${panes === 1 ? '' : 's'}${v.key ? ` · ${v.key}` : ''}`
  }
  return formatValue(v)
}

/**
 * @typedef {Object} SettingRow
 * @property {string} path dotted path, e.g. "layout.sidebar_width"
 * @property {string} group section the row belongs to
 * @property {string} label short name
 * @property {string} value display value ("set" or "not set" for a secret)
 * @property {string|undefined} def display default (never set for a secret)
 * @property {'default'|'file'|'env'|'remote'} source where the value comes from
 * @property {string} [envVar] environment variable behind an `env` source
 * @property {boolean} secret value is a credential
 * @property {string} help one-line help from the default file's comments
 * @property {any} [raw] the effective value, as the config holds it (never set for a secret)
 * @property {any} [rawDef] the default value, as the config holds it (never set for a secret)
 */

/**
 * One row per setting.
 *
 * Every key of `effective` becomes a row (it already holds every default). Tables that are lists of
 * things (actions, keymap contexts, panes, tabs) become one row each so the list stays readable.
 * `[state]` is lazyhub's own runtime data and is never listed.
 *
 * @param {Object} layers
 * @param {Record<string, any>} layers.defaults the schema defaults (defaultConfig.toml over DEFAULT_CONFIG)
 * @param {Record<string, any>} layers.user the user file after validation (only keys the user set)
 * @param {Record<string, any>} layers.local defaults plus the user file
 * @param {Record<string, any>} layers.effective what the app uses (local plus remote presentation keys)
 * @param {Record<string, string|undefined>} [layers.env] process environment
 * @param {Record<string, string>} [layers.help] help text by dotted path
 * @returns {SettingRow[]} rows grouped by section, in schema order
 */
export function buildRows({ defaults, user, local, effective, env = {}, help = {} }) {
  /** @type {SettingRow[]} */ const rows = []

  /**
   * @param {string[]} segs path segments
   * @param {string} group section id
   * @param {string} label row label
   * @param {string} kind summary kind ('' for a plain value)
   * @returns {void}
   */
  function add(segs, group, label, kind) {
    const path = segs.join('.')
    const secret = !kind && isSecretPath(path)
    const eff = getAt(effective, segs)
    const userVal = getAt(user, segs)
    const defVal = getAt(defaults, segs)
    const envSpec = /** @type {Record<string, {name: string, fileWins: boolean}>} */ (ENV_OVERRIDES)[path]
    const envSet = !!(envSpec && env[envSpec.name])
    const fileEmpty = userVal === undefined || userVal === ''
    /** @type {SettingRow['source']} */ let source = 'default'
    if (envSet && (!envSpec.fileWins || fileEmpty)) source = 'env'
    else if (!same(eff, getAt(local, segs))) source = 'remote'
    else if (userVal !== undefined) source = 'file'

    let value
    if (secret) value = (typeof eff === 'string' && eff !== '') || envSet ? 'set' : 'not set'
    else if (source === 'env') value = path === 'ui.no_color' ? 'on' : formatValue(envSpec.fileWins ? (eff || env[envSpec.name]) : env[envSpec.name])
    else value = kind ? summarize(kind, eff) : formatValue(eff)

    /** @type {SettingRow} */
    const row = {
      path, group, label, value, secret, source,
      def: secret ? undefined : (defVal === undefined ? undefined : (kind ? summarize(kind, defVal) : formatValue(defVal))),
      help: help[path] || '',
    }
    if (!secret && !kind) { row.raw = eff; row.rawDef = defVal }
    if (source === 'env') row.envVar = envSpec.name
    rows.push(row)
  }

  /**
   * @param {any} node subtree of `effective`
   * @param {string[]} segs path so far
   * @returns {void}
   */
  function walk(node, segs) {
    for (const [key, val] of Object.entries(node)) {
      const next = [...segs, key]
      if (segs.length === 0 && key === 'state') continue
      const top = next[0]
      if (top === 'actions' && next.length === 2) { add(next, 'actions', key, 'actions'); continue }
      if (top === 'keymaps' && next.length === 2) { add(next, 'keymaps', key, 'keymaps'); continue }
      if (top === 'panes' && next.length === 2) { add(next, 'panes', key, 'panes'); continue }
      if (top === 'tabs' && segs.length === 0 && Array.isArray(val)) {
        val.forEach((tab, i) => {
          const id = isPlainObject(tab) && tab.id ? String(tab.id) : String(i)
          const tabPath = ['tabs', id]
          // Tabs have no path in the loaded config (an array), so the row is built by hand.
          const fromUser = Array.isArray(user.tabs) && user.tabs.some(t => isPlainObject(t) && String(t.id) === id)
          rows.push({
            path: tabPath.join('.'), group: 'tabs', label: id, secret: false,
            value: summarize('tabs', tab),
            def: summarize('tabs', (defaults.tabs || []).find((/** @type {any} */ t) => String(t.id) === id)) ,
            source: same(effective.tabs, local.tabs) ? (fromUser ? 'file' : 'default') : 'remote',
            help: '',
          })
        })
        continue
      }
      if (isPlainObject(val) && Object.keys(val).length > 0) { walk(val, next); continue }
      // A leaf: a scalar, an array, or an empty table such as [theme.overrides].
      add(next, segs.join('.') || key, humanize(key), '')
    }
  }
  walk(effective, [])

  /** @type {Map<string, SettingRow[]>} */ const byGroup = new Map()
  for (const row of rows) {
    const bucket = byGroup.get(row.group) ?? []
    bucket.push(row)
    byGroup.set(row.group, bucket)
  }
  const ids = [...byGroup.keys()]
  const ordered = [...ids.filter(g => !LAST_GROUPS.includes(g)), ...LAST_GROUPS.filter(g => byGroup.has(g))]
  return ordered.flatMap(g => byGroup.get(g) ?? [])
}

/**
 * Keep the rows that match a search. Matches label, path, help and the shown value, ignoring case.
 * Secret rows match on "set"/"not set" only, never on the credential.
 * @param {SettingRow[]} rows all rows
 * @param {string} query search text
 * @returns {SettingRow[]} matching rows, in order
 */
export function filterRows(rows, query) {
  const q = query.trim().toLowerCase()
  if (!q) return rows
  const words = q.split(/\s+/)
  return rows.filter(r => {
    const hay = `${r.label} ${r.path} ${r.help} ${r.value} ${groupTitle(r.group)}`.toLowerCase()
    return words.every(w => hay.includes(w))
  })
}

/**
 * @typedef {{ type: 'header', group: string, title: string, count: number } | { type: 'row', index: number }} SettingLine
 */

/**
 * Lay the rows out as drawn lines: a header before each group. `index` points into `entries`.
 * @param {{ group: string }[]} entries selectable entries in order (rows, optionally quick settings first)
 * @param {(group: string) => string} [titleOf] group id to header text
 * @returns {{ lines: SettingLine[], lineOf: number[], groupStarts: number[], groups: Map<string, {title: string, count: number}> }} lines, the line of each entry, the entry index each group starts at, and each group's title and size
 */
export function layoutLines(entries, titleOf = groupTitle) {
  /** @type {SettingLine[]} */ const lines = []
  /** @type {number[]} */ const lineOf = []
  /** @type {number[]} */ const groupStarts = []
  /** @type {Map<string, {title: string, count: number}>} */ const groups = new Map()
  let prev = null
  let headerAt = -1
  entries.forEach((e, i) => {
    if (e.group !== prev) {
      headerAt = lines.length
      lines.push({ type: 'header', group: e.group, title: titleOf(e.group), count: 0 })
      groupStarts.push(i)
      prev = e.group
    }
    const header = /** @type {{ title: string, count: number }} */ (lines[headerAt])
    header.count += 1
    groups.set(e.group, header)
    lineOf.push(lines.length)
    lines.push({ type: 'row', index: i })
  })
  return { lines, lineOf, groupStarts, groups }
}

/**
 * Cut a string to a width, ending in an ellipsis. Counts code points, which is exact for config text.
 * @param {string} s text
 * @param {number} width columns available
 * @returns {string} text no wider than `width`
 */
export function fit(s, width) {
  const chars = [...s]
  if (width <= 0) return ''
  if (chars.length <= width) return s
  return width === 1 ? '…' : `${chars.slice(0, width - 1).join('')}…`
}

/**
 * Pad (or cut) to an exact width, so columns line up without relying on Ink's text width.
 * @param {string} s text
 * @param {number} width columns
 * @returns {string} text exactly `width` code points wide
 */
export function pad(s, width) {
  const cut = fit(s, width)
  return cut + ' '.repeat(Math.max(0, width - [...cut].length))
}

/**
 * How a row can be edited here: the setting's own kind (toggle, picker, text, read-only), unless the
 * value comes from somewhere editing the file would not change.
 * @param {SettingRow} row the row
 * @returns {import('../../config/setting-edit.js').SettingEdit} edit kind, with the reason when it cannot be edited
 */
export function editability(row) {
  const edit = settingEdit(row.path)
  if (edit.kind === 'readonly' || edit.kind === 'editor') return edit
  const envWins = row.source === 'env' && !(/** @type {Record<string, {fileWins: boolean}>} */ (ENV_OVERRIDES)[row.path]?.fileWins)
  if (envWins) return { kind: 'readonly', reason: `Set by $${row.envVar}: unset it to edit.` }
  if (row.source === 'remote') return { kind: 'readonly', reason: 'Set by the remote config; it wins.' }
  return edit
}
