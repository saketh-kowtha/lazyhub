/**
 * config/writer.js — conservative TOML writes for settings-owned fields.
 *
 * smol-toml stringifies values, but it does not round-trip comments. To preserve
 * user-authored config, this module updates only the sections lazyhub owns:
 *   - [state] and [state.*] tables
 *   - [theme].name
 *   - [defaults].*
 *   - selected [app], [ai], [ai.openai_compatible], and [features.*] scalars
 *   - any one setting the settings page may edit (`writeSetting`, `removeSetting`, T4 of #900)
 *
 * Other sections, comments, ordering, keymaps, tabs, and unknown user keys are
 * left byte-for-byte intact. The [state] table is normalized to the end of the
 * file when saved because lazyhub owns that whole table tree.
 */

import { existsSync, readFileSync } from 'fs'
import { isDeepStrictEqual } from 'util'
import { dirname } from 'path'
import { ensurePrivateDir, writePrivateFile } from '../secure-fs.js'
import { parse, stringify } from 'smol-toml'
import { USER_CONFIG_PATH } from './loader.js'
import { logger } from '../utils-core.js'
import { isPlainObject } from './schema.js'
import { settingEdit, validateSetting } from './setting-edit.js'

const SECTION_RE = /^\s*(\[\[?)([^\]]+)(\]\]?)\s*(?:#.*)?$/
const WRITABLE_DEFAULTS = new Set(['pr_scope', 'ai_provider', 'repo', 'repo_host'])
const WRITABLE_APP = new Set(['active_panes', 'default_pane', 'mouse', 'ai_review_enabled'])
// API keys are never written by the app (#900, Q3): they live in the environment, or are typed into the file by hand.
const WRITABLE_AI = new Set(['provider', 'model', 'openai_base_url'])
const WRITABLE_AI_LOGIN = new Set(['codex', 'gemini_cli', 'agy'])
const WRITABLE_OPENAI_COMPATIBLE = new Set(['base_url', 'model', 'timeout_ms'])
/** @type {Record<string, any>} */ const WRITABLE_FEATURES = {
  'features.prs': new Set(['default_filter', 'default_scope', 'page_size']),
  'features.issues': new Set(['default_filter', 'page_size', 'refresh_seconds']),
  'features.actions': new Set(['page_size']),
}

// ─── Write-failure notices (#435) ─────────────────────────────────────────────
// Saving runs inside key handlers, so a failed save must never throw there. It is
// logged and handed to whoever registered a notifier (the app shows a toast); until
// one is registered, messages queue so a failure before the UI mounts is not lost.
const MAX_PENDING_NOTICES = 5
/** @type {any} */
let writeNotifier = null
/** @type {any[]} */
const pendingWriteNotices = []

/**
 * Register the function that surfaces config-write failures to the user.
 * Drains any failures queued before it was registered. Pass null to unregister.
 * @param {((message: string) => void)|null} fn notifier
 */
export function setConfigWriteNotifier(fn) {
  writeNotifier = fn
  if (fn) for (const m of pendingWriteNotices.splice(0)) fn(m)
}

/**
 * Log a failed config save and surface it once through the notifier.
 * @param {Error} err what went wrong
 * @param {string} configPath file that was not written
 */
export function reportConfigWriteFailure(err, configPath = USER_CONFIG_PATH) {
  logger.error(`config: could not save ${configPath}`, err)
  const message = `Could not save settings: ${err.message}`
  if (writeNotifier) writeNotifier(message)
  else if (!pendingWriteNotices.includes(message)) {
    // Bounded: identical messages collapse, and only the newest few are kept.
    pendingWriteNotices.push(message)
    if (pendingWriteNotices.length > MAX_PENDING_NOTICES) pendingWriteNotices.shift()
  }
}

function readToml(/** @type {any} */ configPath) {
  return existsSync(configPath) ? readFileSync(configPath, 'utf8') : ''
}

/**
 * @param {any} value
 * @returns {any}
 */
function ensureTomlSafe(value) {
  if (value === null || value === undefined) return undefined
  if (['string', 'number', 'boolean', 'bigint'].includes(typeof value)) return value
  if (Array.isArray(value)) return value.map(ensureTomlSafe).filter(v => v !== undefined)
  if (!isPlainObject(value)) return undefined
  /** @type {Record<string, any>} */ const out = {}
  for (const [key, val] of Object.entries(value)) {
    const safe = ensureTomlSafe(val)
    if (safe !== undefined) out[key] = safe
  }
  return out
}

function splitLines(/** @type {any} */ text) {
  if (!text) return []
  return text.match(/[^\n]*\n|[^\n]+/g) || []
}

function sectionName(/** @type {any} */ line) {
  const match = line.match(SECTION_RE)
  return match ? match[2].trim() : null
}

function isSectionTree(/** @type {any} */ name, /** @type {any} */ root) {
  return name === root || name.startsWith(`${root}.`)
}

/**
 * Drop a [root] table and all [root.*] sub-tables, including their body lines.
 * @param {string} text TOML source
 * @param {string} root section name
 * @returns {string} text without that section tree
 */
export function removeSectionTree(text, root) {
  const lines = splitLines(text)
  const kept = []
  let dropping = false

  for (const line of lines) {
    const name = sectionName(line)
    if (name) {
      dropping = isSectionTree(name, root)
    }
    if (!dropping) kept.push(line)
  }

  return kept.join('')
}

function appendBlock(/** @type {any} */ text, /** @type {any} */ block) {
  const trimmedBlock = block.trimEnd()
  if (!trimmedBlock) return text
  const prefix = text.trim().length === 0 ? '' : (text.endsWith('\n') ? '\n' : '\n\n')
  return `${text}${prefix}${trimmedBlock}\n`
}

function serializeState(/** @type {any} */ state) {
  const safe = ensureTomlSafe(state) || {}
  return stringify({ state: safe })
}

function scalarAssignment(/** @type {any} */ key, /** @type {any} */ value) {
  return stringify({ [key]: value }).trim()
}

function bracketDelta(/** @type {any} */ line, /** @type {any} */ state, startIndex = 0) {
  for (let i = startIndex; i < line.length; i += 1) {
    const ch = line[i]
    if (state.quote) {
      if (state.quote === '"' && ch === '\\') { i += 1; continue }
      if (ch === state.quote) state.quote = null
      continue
    }
    if (ch === '#') break
    if (ch === '"' || ch === "'") { state.quote = ch; continue }
    if (ch === '[') { state.seen = true; state.square += 1 }
    else if (ch === ']') state.square = Math.max(0, state.square - 1)
    else if (ch === '{') { state.seen = true; state.curly += 1 }
    else if (ch === '}') state.curly = Math.max(0, state.curly - 1)
  }
}

function assignmentEnd(/** @type {any} */ lines, /** @type {any} */ start, /** @type {any} */ sectionEnd) {
  const eq = lines[start].indexOf('=')
  if (eq === -1) return start
  const state = { square: 0, curly: 0, quote: /** @type {string | null} */ (null), seen: false }
  for (let i = start; i < sectionEnd; i += 1) {
    bracketDelta(lines[i], state, i === start ? eq + 1 : 0)
    if (state.seen && state.square === 0 && state.curly === 0 && !state.quote) return i
    if (!state.seen) return start
  }
  return start
}

const ASSIGNMENT_RE = /^\s*[A-Za-z0-9_"'.-]+\s*=/

function sectionBounds(/** @type {string[]} */ lines, /** @type {string} */ section) {
  let start = -1
  let end = lines.length
  for (let i = 0; i < lines.length; i += 1) {
    const name = sectionName(lines[i])
    if (!name) continue
    if (start === -1) {
      if (name === section) start = i
    } else {
      end = i
      break
    }
  }
  return { start, end }
}

/**
 * End of a section's own lines: comments that sit above the next header, set off from this section by
 * a blank line, belong to that next section.
 * @param {string[]} lines file lines
 * @param {number} start header line of the section
 * @param {number} end line of the next header (or the end of the file)
 * @returns {number} line index where the section's own lines end
 */
function bodyEnd(/** @type {string[]} */ lines, /** @type {number} */ start, /** @type {number} */ end) {
  let j = end
  while (j > start + 1 && /^\s*#/.test(lines[j - 1])) j -= 1
  return j < end && j - 1 > start && lines[j - 1].trim() === '' ? j : end
}

/**
 * The `  # note` at the end of an assignment's last line, so an edit keeps it.
 * @param {string} line the last line of the assignment
 * @returns {string} the comment with the spaces before it, or ''
 */
function trailingComment(line) {
  const text = line.replace(/\r?\n$/, '')
  // A value line has its `=` before the comment; a closing-bracket line of a multi-line value has none.
  const from = text.indexOf('=') === -1 ? 0 : text.indexOf('=') + 1
  let quote = null
  for (let i = from; i < text.length; i += 1) {
    const ch = text[i]
    if (quote) {
      if (quote === '"' && ch === '\\') i += 1
      else if (ch === quote) quote = null
    } else if (ch === '"' || ch === "'") quote = ch
    else if (ch === '#') return text.slice(text.slice(0, i).trimEnd().length)
  }
  return ''
}

function keyPattern(/** @type {string} */ key) {
  return new RegExp(`^\\s*${key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*=`)
}

/**
 * Line index of the last line of the last assignment in [from, to), or -1 when there is none.
 * @param {string[]} lines file lines
 * @param {number} from first line to look at
 * @param {number} to line to stop before
 * @returns {number} line index, or -1
 */
function lastAssignmentEnd(/** @type {string[]} */ lines, /** @type {number} */ from, /** @type {number} */ to) {
  let last = -1
  for (let i = from; i < to; i += 1) {
    if (!ASSIGNMENT_RE.test(lines[i])) continue
    i = assignmentEnd(lines, i, to)
    last = i
  }
  return last
}

function endWithNewline(/** @type {string[]} */ lines, /** @type {number} */ i) {
  if (i >= 0 && !lines[i].endsWith('\n')) lines[i] += '\n'
}

/**
 * Put a new [section] where a reader expects it: after the last section of the same family
 * ([ai.review] after [ai]), otherwise before the lazyhub-owned [state] tables, otherwise at the end.
 * @param {string} text TOML source
 * @param {string} section section name to add
 * @param {string} assignment the `key = value` line to put in it
 * @returns {string} the new text
 */
function insertSection(/** @type {string} */ text, /** @type {string} */ section, /** @type {string} */ assignment) {
  const lines = splitLines(text)
  const root = section.split('.')[0]
  let familyStart = -1
  let stateAt = -1
  for (let i = 0; i < lines.length; i += 1) {
    const name = sectionName(lines[i])
    if (!name) continue
    if (isSectionTree(name, 'state') && stateAt === -1) stateAt = i
    if (root !== 'state' && isSectionTree(name, root)) familyStart = i
  }
  if (familyStart !== -1) {
    const { end } = sectionBounds(lines, sectionName(lines[familyStart]) || '')
    const afterLast = lastAssignmentEnd(lines, familyStart + 1, end)
    const at = (afterLast === -1 ? familyStart : afterLast) + 1
    endWithNewline(lines, at - 1)
    lines.splice(at, 0, `\n[${section}]\n${assignment}\n`)
    return lines.join('')
  }
  if (stateAt !== -1) {
    let at = stateAt
    while (at > 0 && /^\s*#/.test(lines[at - 1])) at -= 1 // comments above [state] belong to it
    endWithNewline(lines, at - 1)
    const needsGap = at > 0 && lines[at - 1].trim() !== ''
    lines.splice(at, 0, `${needsGap ? '\n' : ''}[${section}]\n${assignment}\n\n`)
    return lines.join('')
  }
  return appendBlock(text, `[${section}]\n${assignment}\n`)
}

function upsertScalar(/** @type {any} */ text, /** @type {any} */ section, /** @type {any} */ key, /** @type {any} */ value) {
  const assignment = scalarAssignment(key, value)
  const lines = splitLines(text)
  const { start: sectionStart, end: sectionEnd } = sectionBounds(lines, section)

  if (sectionStart === -1) return insertSection(text, section, assignment)

  const keyRe = keyPattern(key)
  for (let i = sectionStart + 1; i < sectionEnd; i += 1) {
    if (keyRe.test(lines[i])) {
      const end = assignmentEnd(lines, i, sectionEnd)
      const newline = lines[end].endsWith('\n') ? '\n' : ''
      lines.splice(i, end - i + 1, `${assignment}${trailingComment(lines[end])}${newline}`)
      return lines.join('')
    }
  }

  // A new key goes right after the section's last assignment, not at the end of the section, where
  // comments and blank lines that introduce the next section would end up above it.
  const last = lastAssignmentEnd(lines, sectionStart + 1, sectionEnd)
  const at = last === -1 ? bodyEnd(lines, sectionStart, sectionEnd) : last + 1
  endWithNewline(lines, at - 1)
  lines.splice(at, 0, `${assignment}\n`)
  return lines.join('')
}

/**
 * Remove one key from a section, leaving every comment and other key as it was. A section left with
 * nothing but blank lines goes with it; one that still has a comment or a key stays.
 * @param {string} text TOML source
 * @param {string} section section name, e.g. "ai.review"
 * @param {string} key key to remove
 * @returns {string} text without the key (unchanged when the key is not there)
 */
export function removeScalar(text, section, key) {
  const lines = splitLines(text)
  const { start, end } = sectionBounds(lines, section)
  if (start === -1) return text
  const keyRe = keyPattern(key)
  for (let i = start + 1; i < end; i += 1) {
    if (!keyRe.test(lines[i])) continue
    const last = assignmentEnd(lines, i, end)
    lines.splice(i, last - i + 1)
    const own = bodyEnd(lines, start, end - (last - i + 1))
    if (lines.slice(start + 1, own).every((/** @type {string} */ l) => l.trim() === '')) lines.splice(start, own - start)
    return lines.join('')
  }
  return text
}

function upsertAllowedScalars(/** @type {any} */ text, /** @type {any} */ section, /** @type {any} */ patch, /** @type {any} */ allowed) {
  if (!isPlainObject(patch)) return text
  let next = text
  for (const [key, value] of Object.entries(patch)) {
    if (!allowed.has(key)) continue
    if (['string', 'number', 'boolean'].includes(typeof value) || Array.isArray(value)) {
      next = upsertScalar(next, section, key, value)
    }
  }
  return next
}

function parseUserConfig(/** @type {any} */ text, /** @type {any} */ _configPath) {
  if (!text.trim()) return {}
  return parse(text)
}

/**
 * Read the raw persisted runtime state from lazyhub.toml.
 * @param {Object} [opts]
 * @param {string} [opts.configPath]
 * @returns {Record<string, any>} state table, or {}
 */
export function readState(opts = {}) {
  const { configPath = USER_CONFIG_PATH } = opts
  try {
    const raw = parseUserConfig(readToml(configPath), configPath)
    return isPlainObject(raw.state) ? /** @type {any} */ (raw.state) : {}
  } catch {
    return {}
  }
}

/**
 * Persist a partial patch into [state] in lazyhub.toml.
 * @param {Record<string, any>} patch partial state values
 * @param {Object} [opts]
 * @param {string} [opts.configPath]
 * @returns {Record<string, any>} full state after the write
 */
export function writeState(patch, opts = {}) {
  const { configPath = USER_CONFIG_PATH } = opts
  const current = readState({ configPath })
  const next = { ...current, ...(ensureTomlSafe(patch) || {}) }
  try {
    writeConfig({ state: next }, { configPath })
  } catch (err) {
    // Callers run inside key handlers: never throw. The file is left untouched.
    reportConfigWriteFailure(err, configPath)
    return current
  }
  return next
}

/**
 * Write settings-owned TOML fields while preserving unrelated user content.
 * @param {Record<string, any>} patch settings-owned config/state patch
 * @param {Object} [opts]
 * @param {string} [opts.configPath]
 * @returns {Record<string, any>} parsed user TOML after the write
 */
export function writeConfig(patch, opts = {}) {
  const { configPath = USER_CONFIG_PATH } = opts
  let text = readToml(configPath)

  // Never rewrite a file we cannot read back: state would be rebuilt from {} and every
  // other key lost. The user fixes the syntax error; nothing is written meanwhile.
  try {
    parseUserConfig(text, configPath)
  } catch (err) {
    throw new Error(`${configPath} is not valid TOML (${err.message.split('\n')[0]}); fix it and try again. Nothing was written.`)
  }

  if (isPlainObject(patch.state)) {
    text = removeSectionTree(text, 'state')
    text = appendBlock(text, serializeState(patch.state))
  }

  if (isPlainObject(patch.theme) && typeof patch.theme.name === 'string') {
    text = upsertScalar(text, 'theme', 'name', patch.theme.name)
  }

  if (isPlainObject(patch.defaults)) {
    text = upsertAllowedScalars(text, 'defaults', patch.defaults, WRITABLE_DEFAULTS)
  }

  if (isPlainObject(patch.app)) {
    text = upsertAllowedScalars(text, 'app', patch.app, WRITABLE_APP)
  }

  if (isPlainObject(patch.ai)) {
    text = upsertAllowedScalars(text, 'ai', patch.ai, WRITABLE_AI)
    if (isPlainObject(patch.ai.login)) {
      text = upsertAllowedScalars(text, 'ai.login', patch.ai.login, WRITABLE_AI_LOGIN)
    }
    if (isPlainObject(patch.ai.openai_compatible)) {
      text = upsertAllowedScalars(text, 'ai.openai_compatible', patch.ai.openai_compatible, WRITABLE_OPENAI_COMPATIBLE)
    }
  }

  if (isPlainObject(patch.features)) {
    for (const [name, sectionPatch] of Object.entries(patch.features)) {
      const section = `features.${name}`
      if (WRITABLE_FEATURES[section]) {
        text = upsertAllowedScalars(text, section, sectionPatch, WRITABLE_FEATURES[section])
      }
    }
  }

  // Validate the result before it reaches disk, so a bad edit cannot corrupt the file.
  const parsed = parseUserConfig(text, configPath)
  ensurePrivateDir(dirname(configPath))
  writePrivateFile(configPath, text)
  return parsed
}

function splitSettingPath(/** @type {string} */ path) {
  const segs = path.split('.')
  return { section: segs.slice(0, -1).join('.'), key: segs[segs.length - 1] }
}

function readUserText(/** @type {string} */ configPath) {
  const text = readToml(configPath)
  try {
    parseUserConfig(text, configPath)
  } catch (err) {
    // The reason comes first: the settings screen cuts long messages at the screen edge.
    throw new Error(`lazyhub.toml is not valid TOML (${err.message.split('\n')[0]}). Fix it first; nothing was written.`)
  }
  return text
}

function valueAt(/** @type {any} */ obj, /** @type {string} */ path) {
  return path.split('.').reduce((cur, seg) => (isPlainObject(cur) ? cur[seg] : undefined), obj)
}

/**
 * Drop empty tables, so a section the edit left empty (or removed) compares equal.
 * @param {any} node parsed value
 * @returns {any} the value without empty tables
 */
function pruneEmpty(/** @type {any} */ node) {
  if (!isPlainObject(node)) return node
  /** @type {Record<string, any>} */ const out = {}
  for (const [k, v] of Object.entries(node)) {
    const kept = pruneEmpty(v)
    if (!(isPlainObject(kept) && Object.keys(kept).length === 0)) out[k] = kept
  }
  return out
}

/**
 * The parsed file with exactly one path set (or, when `remove`, deleted).
 * @param {any} parsed the parsed file
 * @param {string} path dotted path
 * @param {any} value value to set
 * @param {boolean} remove delete instead of set
 * @returns {any} a changed copy
 */
function withPath(/** @type {any} */ parsed, /** @type {string} */ path, /** @type {any} */ value, /** @type {boolean} */ remove) {
  const copy = structuredClone(parsed)
  const segs = path.split('.')
  let cur = copy
  for (const seg of segs.slice(0, -1)) {
    if (!isPlainObject(cur[seg])) {
      if (remove) return copy
      cur[seg] = {}
    }
    cur = cur[seg]
  }
  if (remove) delete cur[segs[segs.length - 1]]
  else cur[segs[segs.length - 1]] = value
  return copy
}

/**
 * The one guard for every page write: the new text must parse, and parse to exactly the old file with
 * only this path set or removed. A line-based edit that strayed (a header-like line inside a multi-line
 * string, a dotted key) fails here, and the file is left untouched.
 * @param {string} before current file text
 * @param {string} after proposed file text
 * @param {string} path dotted setting path
 * @param {any} value the value expected at the path (ignored when `remove`)
 * @param {boolean} remove whether the path is expected to be gone
 * @param {string} configPath file the text is for
 * @returns {void}
 * @throws {Error} when the edit would change anything else in the file
 */
function assertOnlyPathChanged(before, after, path, value, remove, configPath) {
  const refuse = () => new Error(`${path}: this file's layout cannot be edited safely from here. Edit lazyhub.toml; nothing was written.`)
  let parsedAfter
  try {
    parsedAfter = parseUserConfig(after, configPath)
  } catch {
    throw refuse()
  }
  const expected = withPath(parseUserConfig(before, configPath), path, value, remove)
  if (!isDeepStrictEqual(pruneEmpty(parsedAfter), pruneEmpty(expected))) throw refuse()
}

/**
 * Set one setting from the settings page. The value is checked with the schema's own field spec
 * (`validateSetting`), only keys the page may edit are accepted (never an authority setting, a
 * secret, or a setting that runs a command or decides where a key is sent), and the result is
 * parsed back and compared with the old file before it is written. Every comment, blank line and key
 * order outside the edited line stays as it was.
 * @param {string} path dotted setting path, e.g. "layout.sidebar_width"
 * @param {unknown} input typed text or the value (a list of pane ids for app.active_panes)
 * @param {Object} [opts]
 * @param {string} [opts.configPath]
 * @returns {any} the value that was written
 * @throws {Error} when the setting is not editable, the value is invalid, or the file is not valid TOML
 */
export function writeSetting(path, input, opts = {}) {
  const { configPath = USER_CONFIG_PATH } = opts
  const edit = settingEdit(path)
  /** @type {any} */ let value
  if (edit.kind === 'panes') {
    if (!Array.isArray(input) || !input.every(x => typeof x === 'string')) throw new Error(`${path}: must be a list of pane ids`)
    value = input
  } else {
    const checked = validateSetting(path, input)
    if (checked.ok === false) throw new Error(`${path}: ${checked.error}`)
    value = checked.value
  }
  const { section, key } = splitSettingPath(path)
  const before = readUserText(configPath)
  const text = upsertScalar(before, section, key, value)
  assertOnlyPathChanged(before, text, path, value, false, configPath)
  ensurePrivateDir(dirname(configPath))
  writePrivateFile(configPath, text)
  return value
}

/**
 * Reset one setting to its default by removing the key from the file. The default is never written
 * into the file, so later default changes still reach the user. Comments stay.
 * @param {string} path dotted setting path
 * @param {Object} [opts]
 * @param {string} [opts.configPath]
 * @returns {boolean} true when a key was removed
 * @throws {Error} when the setting is not editable, the key is written in a form the page cannot edit, or the file is not valid TOML
 */
export function removeSetting(path, opts = {}) {
  const { configPath = USER_CONFIG_PATH } = opts
  const edit = settingEdit(path)
  if (edit.kind === 'readonly' || edit.kind === 'editor') throw new Error(`${path}: ${edit.reason}`)
  const before = readUserText(configPath)
  const { section, key } = splitSettingPath(path)
  const text = removeScalar(before, section, key)
  if (text === before) {
    // Set, but not as a `key = value` line under its own [section] (a dotted key, an inline table): not ours to rewrite.
    if (valueAt(parseUserConfig(before, configPath), path) !== undefined) throw new Error(`${path}: is written in a form that cannot be reset from here. Edit lazyhub.toml.`)
    return false
  }
  assertOnlyPathChanged(before, text, path, undefined, true, configPath)
  ensurePrivateDir(dirname(configPath))
  writePrivateFile(configPath, text)
  return true
}
