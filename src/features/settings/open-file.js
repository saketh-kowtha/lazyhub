/**
 * src/features/settings/open-file.js — open lazyhub.toml at a setting and check it afterwards (epic #900, T5).
 *
 * `editorCommand` builds the argument array for the user's editor (no shell, ever). `ensureConfigFile`
 * creates the file from the commented defaults only when it is absent. `checkConfigText` reads the file
 * again after the editor closed and lists each problem with its line. lazyhub writes nothing else here:
 * the user's editor is the only writer, so authority and read-only settings can use it too.
 */

import { existsSync, readFileSync } from 'fs'
import { basename, dirname } from 'path'
import { parse, TomlError } from 'smol-toml'
import { DEFAULT_CONFIG_TOML_PATH, USER_CONFIG_PATH } from '../../config/loader.js'
import { validateConfig } from '../../config/schema.js'
import { ensurePrivateDir, writePrivateFile } from '../../secure-fs.js'
import { logSwallowed } from '../../contain.js'
import { locateSetting } from './locate.js'

/** Editors that take `+LINE file` before the file. */
const PLUS_LINE = new Set(['vi', 'vim', 'nvim', 'view', 'nano', 'pico', 'emacs', 'emacsclient', 'micro', 'hx', 'helix', 'kak', 'joe', 'ne'])
/** Editors that take `--goto file:line`; `--wait` keeps the call open until the tab closes, so the reload comes after the edit. */
const GOTO = new Set(['code', 'code-insiders', 'cursor', 'windsurf', 'codium', 'vscodium'])

/**
 * Build the editor command for a file and line from `$VISUAL`, else `$EDITOR`, else `vi`.
 * An editor this does not know opens the file with no line.
 * @param {string} file absolute path of the file to open
 * @param {number} line 1-based line
 * @param {NodeJS.ProcessEnv} [env] environment to read the editor from
 * @returns {{ cmd: string, args: string[] } | null} the program and its arguments, or null when the editor setting is unusable
 */
export function editorCommand(file, line, env = process.env) {
  const raw = (env.VISUAL || env.EDITOR || 'vi').trim()
  if (!raw || /[\0\n\r]/.test(raw)) return null
  const [cmd, ...extra] = raw.split(/\s+/)
  const family = basename(cmd).replace(/\.(exe|cmd)$/i, '').toLowerCase()
  const n = Math.max(1, Math.floor(line) || 1)
  if (PLUS_LINE.has(family)) return { cmd, args: [...extra, `+${n}`, file] }
  if (GOTO.has(family)) return { cmd, args: [...extra, '--wait', '--goto', `${file}:${n}`] }
  if (family === 'zed') return { cmd, args: [...extra, '--wait', `${file}:${n}`] }
  return { cmd, args: [...extra, file] }
}

/**
 * Create lazyhub.toml when it does not exist: a short note, then the bundled defaults with every
 * setting line commented out, so the file shows what can be set and changes nothing.
 * @param {string} [configPath] where the file lives
 * @param {string} [defaultsPath] the bundled defaults to comment out
 * @returns {boolean} true when the file was created, false when it already existed
 */
export function ensureConfigFile(configPath = USER_CONFIG_PATH, defaultsPath = DEFAULT_CONFIG_TOML_PATH) {
  if (existsSync(configPath)) return false
  let defaults = ''
  try { defaults = readFileSync(defaultsPath, 'utf8') } catch (err) { logSwallowed('settings.open-file.defaults', err) } // an empty file is still a valid start
  const body = defaults.split('\n').map(l => (l.trim() && !l.trimStart().startsWith('#') ? `# ${l}` : l)).join('\n')
  const header = '# lazyhub.toml\n# Every setting below is commented out and shows its default. Remove the leading "# " to change one.\n\n'
  ensurePrivateDir(dirname(configPath))
  writePrivateFile(configPath, header + body)
  return true
}

/**
 * @typedef {Object} ConfigProblem
 * @property {number|null} line 1-based line in lazyhub.toml, or null when it cannot be told
 * @property {string} message what is wrong
 */

/**
 * The line a validation warning is about: the `[section].key` or `unknown key "k" in [section]` it names.
 * @param {string} text file text
 * @param {string} warning one warning from `validateConfig`
 * @returns {number|null} the line, or null when the warning names no setting found in the file
 */
function warningLine(text, warning) {
  const unknown = /^unknown key "(.+?)" in \[(.+?)\]/.exec(warning)
  const section = /^unknown config section \[(.+?)\]/.exec(warning)
  const dotted = /^\[([^\]]+)\]\.(?:"([^"]+)"|([A-Za-z0-9_-]+))/.exec(warning)
  const table = /^\[([^\]]+)\]/.exec(warning)
  const path = unknown ? `${unknown[2]}.${unknown[1]}`
    : section ? section[1]
      : dotted ? `${dotted[1]}.${dotted[2] ?? dotted[3]}`
        : table ? table[1] : null
  if (!path) return null
  const where = locateSetting(text, path)
  return where.found === 'eof' ? null : where.line
}

/**
 * Check the file after the editor closed.
 * @param {string} text the file's text
 * @returns {{ valid: boolean, problems: ConfigProblem[] }} `valid` false when the file is not TOML at all (nothing may be loaded); otherwise the settings that will be ignored
 */
export function checkConfigText(text) {
  /** @type {any} */ let raw
  try {
    raw = parse(text)
  } catch (err) {
    const e = /** @type {any} */ (err)
    const line = err instanceof TomlError && typeof e.line === 'number' ? e.line : null
    return { valid: false, problems: [{ line, message: String(e.message).split('\n')[0].replace(/^Invalid TOML document: /, '') }] }
  }
  const { warnings } = validateConfig(raw)
  return { valid: true, problems: warnings.map(w => ({ line: warningLine(text, w), message: w.replace(/ — ignored$/, '') })) }
}
