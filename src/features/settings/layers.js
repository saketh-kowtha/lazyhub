/**
 * src/features/settings/layers.js — read the config layers the settings list needs (epic #900, T3).
 *
 * The loader merges layers and forgets where each value came from, so this reads them again:
 * the bundled defaults, the user file after validation, and the local merge. Read-only; it never
 * writes and never throws.
 */

import { existsSync, readFileSync } from 'fs'
import { parse } from 'smol-toml'
import { DEFAULT_CONFIG_TOML_PATH, USER_CONFIG_PATH, loadConfig } from '../../config/loader.js'
import { DEFAULT_CONFIG, mergeConfig, validateConfig } from '../../config/schema.js'
import { stripFrozenDefaults } from '../../config/migrate-frozen.js'
import { logSwallowed } from '../../contain.js'

/**
 * One-line help per setting, taken from the trailing comments in the bundled defaultConfig.toml.
 * @param {string} text the TOML text
 * @returns {Record<string, string>} help by dotted path
 */
export function parseHelp(text) {
  /** @type {Record<string, string>} */ const help = {}
  let section = ''
  for (const line of text.split('\n')) {
    const head = /^\s*\[\[?\s*([^\]]+?)\s*\]\]?\s*(#.*)?$/.exec(line)
    if (head) { section = head[1].replace(/"/g, ''); continue }
    const kv = /^\s*([A-Za-z0-9_-]+)\s*=\s*[^#]*?#\s*(.+?)\s*$/.exec(line)
    if (kv && section) help[`${section}.${kv[1]}`] = kv[2]
  }
  return help
}

/**
 * @typedef {Object} SettingsLayers
 * @property {Record<string, any>} defaults schema defaults
 * @property {Record<string, any>} user the user file after validation
 * @property {Record<string, any>} local defaults plus the user file
 * @property {Record<string, string>} help help text by path
 * @property {string[]} warnings why the file lost keys
 */

/**
 * Read the layers from disk.
 * @param {string} [configPath] user config path (default: the real one)
 * @returns {SettingsLayers} the layers
 */
export function readSettingsLayers(configPath = USER_CONFIG_PATH) {
  /** @type {Record<string, any>} */ let defaultsToml = {}
  /** @type {Record<string, string>} */ let help = {}
  try {
    const text = readFileSync(DEFAULT_CONFIG_TOML_PATH, 'utf8')
    defaultsToml = parse(text)
    help = parseHelp(text)
  } catch (err) { logSwallowed('settings.layers.defaults', err) } // the in-code defaults still cover every key
  const defaults = mergeConfig(DEFAULT_CONFIG, defaultsToml)

  /** @type {Record<string, any>} */ let user = {}
  let warnings = /** @type {string[]} */ ([])
  if (existsSync(configPath)) {
    try {
      const raw = parse(readFileSync(configPath, 'utf8'))
      const validated = validateConfig(stripFrozenDefaults(raw, defaultsToml).config)
      user = validated.config
      warnings = validated.warnings
    } catch (err) { logSwallowed('settings.layers.user', err) } // an unreadable file reads as empty
  }
  const local = mergeConfig(DEFAULT_CONFIG, loadConfig({ configPath }))
  return { defaults, user, local, help, warnings }
}
