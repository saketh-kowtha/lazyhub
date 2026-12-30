/**
 * src/features/settings/locate.js — find a setting's line in lazyhub.toml (epic #900, T5).
 *
 * A line scanner, not a TOML parser: it only has to say which line a key, table or array-of-tables
 * starts on, so `e` can open the editor there. It reads headers (`[a.b]`, `[[tabs]]`, quoted parts such
 * as `[actions."app.help"]`) and `key = value` lines, and skips comments, multi-line strings and
 * multi-line arrays. No I/O, no React.
 */

/**
 * @typedef {Object} TomlEntry
 * @property {number} line 1-based line number
 * @property {'table'|'array'|'key'} kind a `[table]`, a `[[array of tables]]` or a `key = value`
 * @property {string} name full dotted name, quoted parts without their quotes
 * @property {string} [value] the raw value text of a key, without its trailing comment
 */

/**
 * Read a TOML key (`a`, `"a.b"`, `a . "b"`) from the start of `s`.
 * @param {string} s text starting at the key
 * @returns {{ segs: string[], rest: string } | null} the key's parts and the text after it, or null when it is not a key
 */
function readKey(s) {
  /** @type {string[]} */ const segs = []
  let i = 0
  const skip = () => { while (i < s.length && (s[i] === ' ' || s[i] === '\t')) i++ }
  for (;;) {
    skip()
    const q = s[i]
    if (q === '"' || q === "'") {
      let j = i + 1
      let part = ''
      while (j < s.length && s[j] !== q) {
        if (q === '"' && s[j] === '\\' && j + 1 < s.length) j++
        part += s[j]
        j++
      }
      if (j >= s.length) return null
      segs.push(part)
      i = j + 1
    } else {
      const m = /^[A-Za-z0-9_-]+/.exec(s.slice(i))
      if (!m) return null
      segs.push(m[0])
      i += m[0].length
    }
    skip()
    if (s[i] === '.') { i++; continue }
    return { segs, rest: s.slice(i) }
  }
}

/**
 * Change in bracket depth over one line of a value, ignoring brackets in strings and comments.
 * @param {string} s value text
 * @returns {number} opened minus closed brackets and braces
 */
function depthChange(s) {
  let depth = 0
  let quote = ''
  for (let i = 0; i < s.length; i++) {
    const c = s[i]
    if (quote) {
      if (quote === '"' && c === '\\') i++
      else if (c === quote) quote = ''
    } else if (c === '"' || c === "'") quote = c
    else if (c === '#') break
    else if (c === '[' || c === '{') depth++
    else if (c === ']' || c === '}') depth--
  }
  return depth
}

/**
 * Strip a trailing comment from a value.
 * @param {string} s raw value text
 * @returns {string} the value, trimmed
 */
function stripComment(s) {
  let quote = ''
  for (let i = 0; i < s.length; i++) {
    const c = s[i]
    if (quote) {
      if (quote === '"' && c === '\\') i++
      else if (c === quote) quote = ''
    } else if (c === '"' || c === "'") quote = c
    else if (c === '#') return s.slice(0, i).trim()
  }
  return s.trim()
}

/**
 * Every table header and key in the file, in order.
 * @param {string} text the TOML text
 * @returns {TomlEntry[]} entries with their line numbers
 */
export function scanToml(text) {
  /** @type {TomlEntry[]} */ const out = []
  let section = /** @type {string[]} */ ([])
  let multi = ''   // the delimiter of a multi-line string we are inside
  let depth = 0    // open brackets of a multi-line array or inline table
  const lines = text.split('\n')
  for (let n = 0; n < lines.length; n++) {
    const line = lines[n].replace(/\r$/, '')
    if (multi) { if (line.includes(multi)) multi = ''; continue }
    if (depth > 0) { depth += depthChange(line); continue }
    const t = line.trim()
    if (!t || t.startsWith('#')) continue
    if (t.startsWith('[')) {
      const isArray = t.startsWith('[[')
      const key = readKey(t.slice(isArray ? 2 : 1))
      if (!key) continue
      section = key.segs
      out.push({ line: n + 1, kind: isArray ? 'array' : 'table', name: section.join('.') })
      continue
    }
    const key = readKey(t)
    if (!key || !key.rest.startsWith('=')) continue
    const value = key.rest.slice(1).trim()
    const open = value.startsWith('"""') ? '"""' : value.startsWith("'''") ? "'''" : ''
    if (open) {
      if (!value.slice(3).includes(open)) multi = open
    } else depth = Math.max(0, depthChange(value))
    out.push({ line: n + 1, kind: 'key', name: [...section, ...key.segs].join('.'), value: open ? value : stripComment(value) })
  }
  return out
}

/**
 * @typedef {Object} Location
 * @property {number} line 1-based line to open the editor on
 * @property {'key'|'section'|'eof'} found `key`: the setting is in the file; `section`: only its table is; `eof`: neither
 * @property {string} message one plain line for the user when the setting is not in the file yet, else ''
 */

/**
 * Where to open lazyhub.toml for a setting.
 * @param {string} text the file's text ('' when it does not exist)
 * @param {string} path dotted setting path, e.g. "layout.sidebar_width" or "tabs.prs"
 * @returns {Location} the line to open on, and what to tell the user when the key is missing
 */
export function locateSetting(text, path) {
  const entries = scanToml(text)
  const exact = entries.find(e => e.name === path)
  if (exact) return { line: exact.line, found: 'key', message: '' }

  // A tab has no key of its own: it is the `[[tabs]]` block whose `id` is the row's name.
  if (path.startsWith('tabs.')) {
    const id = path.slice(5)
    let header = 0
    for (const e of entries) {
      if (e.kind === 'array' && e.name === 'tabs') header = e.line
      else if (header && e.kind === 'key' && e.name === 'tabs.id' && e.value?.replace(/^["']|["']$/g, '') === id) {
        return { line: header, found: 'key', message: '' }
      }
    }
  }

  // A table row (keymaps, a theme override table): its first key or sub-table.
  const child = entries.find(e => e.name.startsWith(`${path}.`))
  if (child) return { line: child.line, found: 'key', message: '' }

  const segs = path.split('.')
  const leaf = segs[segs.length - 1]
  for (let n = segs.length - 1; n >= 1; n--) {
    const parent = segs.slice(0, n).join('.')
    const header = entries.find(e => e.kind !== 'key' && e.name === parent)
    if (header) {
      return { line: header.line, found: 'section', message: `[${parent}] has no ${leaf} yet; add \`${segs.slice(n).join('.')} = …\`` }
    }
  }
  const parent = segs.slice(0, -1).join('.')
  return {
    line: text.split('\n').length,
    found: 'eof',
    message: parent ? `[${parent}] not in your file yet; add \`${leaf} = …\`` : `[${path}] not in your file yet; add it at the end`,
  }
}
