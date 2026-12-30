// @ts-nocheck
// TODO(#197): legacy Ink markdown/chalk utilities need dedicated JS typedef cleanup.
/**
 * src/utils.js — shared utility functions
 */

/* eslint-disable no-unused-vars */
import React, { useState, useEffect } from 'react'
import { Box, Text } from 'ink'
import { useInput } from './hooks/useSafeInput.js'
import { useTextFieldScope } from './keyscope.js'
/* eslint-enable no-unused-vars */
import chalk from 'chalk'
import { getHljs, hasOverlongLine } from './highlight.js'
import stringWidth from 'string-width'
import { useTheme } from './theme.js'
import { sanitizeBlock, sanitizeLog, sanitizeRaw, sanitizePath } from './utils-core.js'
import { logSwallowed } from './contain.js'
import { hasMarkup, htmlBlockStart } from './html/detect.js'
import { renderHtmlSegment, linesToRows } from './html/rows.jsx'
import { LIMITS, newBudget } from './html/types.js'

export { logger, getLogs, resolvePath, stripAnsi, decodeHtmlEntities, sanitize, sanitizeBlock, sanitizeRaw, sanitizeLog, sanitizeCode, sanitizePath, safeHex, inkSafe } from './utils-core.js'

/**
 * Safely applies a color (hex or keyword) to a chalk instance.
 * @param {string} color - Hex code or chalk color name.
 * @returns {import('chalk').Chalk} A chalk style function.
 */
export function colorChalk(color) {
  if (typeof color !== 'string' || !color) return chalk.reset
  if (color.startsWith('#')) return chalk.hex(color)
  if (typeof chalk[color] === 'function') return chalk[color]
  try { return chalk.keyword(color) } catch { return chalk.reset }
}

/**
 * Safely applies a background color (hex or keyword) to a chalk instance.
 * @param {string} color - Hex code or chalk color name.
 * @returns {import('chalk').Chalk} A chalk style function.
 */
export function bgColorChalk(color) {
  if (typeof color !== 'string' || !color) return chalk.reset
  if (color.startsWith('#')) return chalk.bgHex(color)
  const bgName = 'bg' + color.charAt(0).toUpperCase() + color.slice(1).replace('grey', 'Gray')
  if (typeof chalk[bgName] === 'function') return chalk[bgName]
  try { return chalk.bgKeyword(color) } catch { return chalk.reset }
}

/**
 * Safely applies foreground and background colors to a string using chalk.
 * @param {string} text - The text to style.
 * @param {string} [fg] - Foreground color (hex or name).
 * @param {string} [bg] - Background color (hex or name).
 * @returns {string} The styled string.
 */
export function applyThemeStyle(text, fg, bg) {
  const safeText = String(text ?? '')
  let s = chalk
  if (typeof fg === 'string' && fg) {
    if (fg.startsWith('#')) s = s.hex(fg)
    else if (typeof s[fg] === 'function') s = s[fg]
    else s = s.keyword(fg)
  }
  if (typeof bg === 'string' && bg) {
    if (bg.startsWith('#')) s = s.bgHex(bg)
    else {
      const bgName = 'bg' + bg.charAt(0).toUpperCase() + bg.slice(1).replace('grey', 'Gray')
      if (typeof s[bgName] === 'function') s = s[bgName]
      else s = s.bgKeyword(bg)
    }
  }
  return s(safeText)
}

/**
 * Maps highlight.js scope names to chalk styles for TUI rendering.
 */
const themeMap = {
  keyword: chalk.magenta,
  string: chalk.green,
  number: chalk.yellow,
  comment: chalk.gray,
  function: chalk.blue,
  class: chalk.cyan,
  'attr-name': chalk.yellow,
  'attr-value': chalk.green,
  tag: chalk.blue,
}

/**
 * Internal helper to highlight code using highlight.js and convert to ANSI.
 * @param {string} code - Raw code to highlight.
 * @param {string} [lang] - Language identifier.
 * @returns {string} ANSI styled code string.
 */
function highlightCode(code, lang) {
  const safeCode = String(code || '')
  if (hasOverlongLine(safeCode)) return safeCode // #625: no highlighting for minified/very long lines
  try {
    const hljs = getHljs()
    const highlighted = lang ? hljs.highlight(safeCode, { language: lang }) : hljs.highlightAuto(safeCode)
    // This is a very simplified HTML -> ANSI converter for hljs output
    // In a real app we might want a more robust parser, but for small blocks this works.
    return highlighted.value
      .replace(/<span class="hljs-(.*?)">([\s\S]*?)<\/span>/g, (_, type, content) => {
        const style = themeMap[type] || ((s) => s)
        // Handle nested spans recursively if needed, but usually hljs is flat enough
        return style(content.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&'))
      })
      .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
  } catch {
    return safeCode
  }
}

/**
 * Legacy Markdown line renderer: headers, lists, fenced code (highlighted) and paragraphs.
 * `lines` are already cleaned; `kb` prefixes the React keys so segments never collide.
 * @param {string[]} lines
 * @param {number} maxWidth
 * @param {Object} t
 * @param {string} kb
 * @returns {Array<import('react').ReactElement>}
 */
function markdownLineRows(lines, maxWidth, t, kb) {
  const rows = []
  let inCodeBlock = false
  let codeBuffer = []
  let codeLang = ''

  lines.forEach((line, i) => {
    if (line.startsWith('```')) {
      if (inCodeBlock) {
        // End of block
        const code = codeBuffer.join('\n')
        const highlighted = highlightCode(code, codeLang)
        highlighted.split('\n').forEach((hl, j) => {
          rows.push(
            <Box key={`${kb}code-${i}-${j}`} paddingX={1} backgroundColor={t.ui.headerBg}>
              <Text>{hl || ' '}</Text>
            </Box>
          )
        })
        codeBuffer = []
        inCodeBlock = false
      } else {
        // Start of block
        inCodeBlock = true
        codeLang = line.slice(3).trim()
      }
      return
    }

    if (inCodeBlock) {
      codeBuffer.push(line)
      return
    }

    // Headers
    if (line.startsWith('#')) {
      const level = line.match(/^#+/)[0].length
      const content = line.replace(/^#+\s*/, '')
      rows.push(
        <Box key={`${kb}h-${i}`} marginBottom={0} marginTop={0} paddingX={1}>
          <Text bold color={t.ui.selected} underline={level === 1}>
            {level === 1 ? content.toUpperCase() : content}
          </Text>
        </Box>
      )
      return
    }

    // List items
    if (line.trim().startsWith('* ') || line.trim().startsWith('- ') || /^\d+\.\s/.test(line.trim())) {
      const content = line.trim().replace(/^[*-\d.]+\s+/, '')
      rows.push(
        <Box key={`${kb}li-${i}`} paddingLeft={2} paddingX={1}>
          <Text color={t.ui.muted}>• </Text>
          <Text>{renderInline(content, t)}</Text>
        </Box>
      )
      return
    }

    // Blank lines
    if (!line.trim()) {
      rows.push(<Box key={`${kb}br-${i}`} height={1} />)
      return
    }

    // Regular paragraphs (with simple word wrap)
    const wrappedLines = wrapLine(line, maxWidth)
    wrappedLines.forEach((wl, j) => {
      rows.push(
        <Box key={`${kb}p-${i}-${j}`} paddingX={1}>
          <Text>{renderInline(wl, t)}</Text>
        </Box>
      )
    })
  })

  return rows
}

/**
 * Split a cleaned (but undecoded) body into Markdown runs, HTML blocks and single lines that hold
 * inline HTML. Fenced code is never inspected. HTML blocks follow the CommonMark/GFM start rules.
 * @param {string[]} lines
 * @returns {Array<{kind: 'md' | 'html' | 'inline', lines: string[]}>}
 */
function splitBody(lines) {
  const segs = []
  let inFence = false
  let prevBlank = true
  const missing = new Set()
  const pushMd = line => {
    const last = segs[segs.length - 1]
    if (last && last.kind === 'md') last.lines.push(line)
    else segs.push({ kind: 'md', lines: [line] })
  }
  let i = 0
  while (i < lines.length) {
    const line = lines[i]
    if (inFence || line.startsWith('```')) {
      if (line.startsWith('```')) inFence = !inFence
      pushMd(line)
      prevBlank = false
      i++
      continue
    }
    const start = line.includes('<') ? htmlBlockStart(line, prevBlank) : null
    if (start) {
      const block = [line]
      let j = i + 1
      if (start.end === 'blank') {
        while (j < lines.length && lines[j].trim() !== '') block.push(lines[j++])
      } else {
        let k = -1
        if (!missing.has(start.kind)) {
          for (let q = j; q < lines.length && k < 0; q++) if (start.done(lines[q])) k = q
          if (k < 0) missing.add(start.kind)
        }
        if (k >= 0) {
          while (j <= k) block.push(lines[j++])
        } else {
          // No closer anywhere below: the block ends at the next blank line, not at the end of the body.
          while (j < lines.length && lines[j].trim() !== '') block.push(lines[j++])
        }
      }
      segs.push({ kind: 'html', lines: block })
      prevBlank = false
      i = j
      continue
    }
    if (hasMarkup(line)) {
      segs.push({ kind: 'inline', lines: [line] })
      prevBlank = false
    } else {
      pushMd(line)
      prevBlank = line.trim() === ''
    }
    i++
  }
  return segs
}

/**
 * How a Markdown line with inline HTML is laid out: heading and list markers are peeled off first.
 * @param {string} line
 * @returns {{src: string, opts: object}}
 */
function inlineLineParts(line) {
  const trimmed = line.trimStart()
  if (trimmed.startsWith('#')) {
    let k = 0
    while (trimmed[k] === '#') k++
    return { src: trimmed.slice(k).trimStart(), opts: { st0: { b: true, c: 'sel', u: k === 1 }, upper: k === 1 } }
  }
  let rest = null
  if (trimmed.startsWith('* ') || trimmed.startsWith('- ')) rest = trimmed.slice(2)
  else {
    let k = 0
    while (k < trimmed.length && trimmed.charCodeAt(k) >= 48 && trimmed.charCodeAt(k) <= 57) k++
    if (k > 0 && trimmed.startsWith('. ', k)) rest = trimmed.slice(k + 2)
  }
  if (rest === null) return { src: line, opts: {} }
  return { src: rest.trimStart(), opts: { prefix: { first: [{ text: '\u2022 ', st: { c: 'muted' } }], rest: [{ text: '  ' }] } } }
}

/**
 * Wrap an already built row in the gutter of `levels` open details/blockquote containers.
 * @param {import('react').ReactElement} row
 * @param {number} levels
 * @param {Object} t
 * @returns {import('react').ReactElement}
 */
function gutterRow(row, levels, t) {
  return (
    <Box key={row.key}>
      <Text color={t.ui.border ?? t.ui.dim}>{'\u2502 '.repeat(levels)}</Text>
      {row}
    </Box>
  )
}

/**
 * Converts markdown text into an array of Ink Box/Text elements.
 * Handles headers, lists, code blocks (with syntax highlighting), and paragraphs. HTML found in the
 * body (details, tables, images, links, ...) is rendered by src/html under a strict allowlist: the
 * HTML path receives the body UNDECODED (entities are decoded exactly once, inside src/html), code
 * spans and fences are never parsed as HTML, and any render failure falls back to plain text.
 * @param {string} text - The markdown content.
 * @param {number} [maxWidth=80] - Maximum width for word wrapping.
 * @param {Object} t - The theme object.
 * @param {{base?: string}} [opts] - base: URL that relative links in HTML resolve against (default: the GitHub host).
 * @returns {Array<import('react').ReactElement>} Array of Ink elements.
 */
export function getMarkdownRows(text, maxWidth = 80, t, opts = {}) {
  // Clean the INPUT here (once); the renderer's own styling is never cleaned afterwards.
  const legacy = () => {
    const safeText = sanitizeBlock(text)
    return safeText ? markdownLineRows(safeText.split('\n'), maxWidth, t, '') : []
  }
  if (typeof text !== 'string' || !text.includes('<')) return legacy()

  // Escape strings and control characters go first; entities are NOT decoded here.
  const segs = splitBody(sanitizeLog(text).split('\n'))
  if (segs.every(s => s.kind === 'md')) return legacy()

  const rows = []
  const budget = newBudget()
  let carry = []
  segs.forEach((seg, si) => {
    if (rows.length > LIMITS.MAX_ROWS) return
    const kb = `s${si}-`
    const plain = () => markdownLineRows(sanitizeBlock(seg.lines.join('\n')).split('\n'), Math.max(1, maxWidth - 2 * carry.length), t, kb)
    if (seg.kind === 'md') {
      rows.push(...(carry.length ? plain().map(r => gutterRow(r, carry.length, t)) : plain()))
      return
    }
    try {
      const parts = seg.kind === 'inline' ? inlineLineParts(seg.lines[0]) : { src: seg.lines.join('\n'), opts: {} }
      const out = renderHtmlSegment(parts.src, { width: maxWidth, t, key: kb, budget, md: seg.kind === 'inline', carry, base: opts.base, ...parts.opts })
      rows.push(...out.rows)
      carry = out.carryOut
    } catch (err) {
      logSwallowed('markdown.html', err)
      rows.push(...plain())
    }
  })

  if (rows.length <= LIMITS.MAX_ROWS) return rows
  // Layout stops once the cap is passed, so the number of rows left out is not known: say so without one.
  const notice = linesToRows([{ runs: [{ text: '\u2026 more rows truncated \u2014 open in browser (o)', st: { c: 'dim' } }] }], t, 'cap')
  return [...rows.slice(0, LIMITS.MAX_ROWS), ...notice]
}

/**
 * Word-wraps a string into multiple lines.
 * @param {string} text - The input text.
 * @param {number} width - Maximum character width.
 * @returns {Array<string>} Array of wrapped lines.
 */
function wrapLine(text, width) {
  const safeText = String(text || '')
  if (width <= 0) return [safeText]
  const words = safeText.split(' ')
  const lines = []
  let currentLine = ''

  words.forEach(word => {
    if ((currentLine + word).length > width) {
      lines.push(currentLine.trim())
      currentLine = word + ' '
    } else {
      currentLine += word + ' '
    }
  })
  lines.push(currentLine.trim())
  return lines
}

/**
 * Renders inline markdown styles (bold, italic, code) into Ink components.
 * @param {string} text - The inline text.
 * @param {Object} t - The theme object.
 * @returns {Array<import('react').ReactElement>} Array of Ink elements.
 */
function renderInline(text, t) {
  const safeText = String(text || '')
  // Simple regex for bold and italic
  
  // This is a very basic inline renderer. For a production TUI, 
  // we'd use a real Markdown AST parser.
  return safeText.split(/(`.*?`|\*\*.*?\*\*|\*.*?\*)/g).map((part, i) => {
    if (part.startsWith('`') && part.endsWith('`')) {
      return <Text key={i} color={t.ci.pending} backgroundColor={t.ui.headerBg}> {part.slice(1, -1)} </Text>
    }
    if (part.startsWith('**') && part.endsWith('**')) {
      return <Text key={i} bold>{part.slice(2, -2)}</Text>
    }
    if (part.startsWith('*') && part.endsWith('*')) {
      return <Text key={i} italic>{part.slice(1, -1)}</Text>
    }
    return <Text key={i}>{part}</Text>
  })
}

/**
 * Returns a compact age string ≤4 chars for list row timestamps.
 * @param {string|number|Date} ts
 */
export function shortAge(ts) {
  if (!ts) return '    '
  const s = Math.floor((Date.now() - new Date(ts).getTime()) / 1000)
  if (s < 60)         return 'now'
  if (s < 3600)       return `${Math.floor(s / 60)}m`
  if (s < 86400)      return `${Math.floor(s / 3600)}h`
  if (s < 86400 * 14) return `${Math.floor(s / 86400)}d`
  if (s < 86400 * 60) return `${Math.floor(s / (86400 * 7))}w`
  if (s < 86400 * 365) return `${Math.floor(s / (86400 * 30))}mo`
  return `${Math.floor(s / (86400 * 365))}y`
}

/**
 * The cursor one line up (-1) or down (1), at the same column or the end of a shorter line; unchanged at the first or last line.
 * @param {string} value
 * @param {number} cursor
 * @param {-1|1} dir
 * @returns {number}
 */
function movedLine(value, cursor, dir) {
  const lineStart = value.lastIndexOf('\n', cursor - 1) + 1
  const col = cursor - lineStart
  if (dir < 0) {
    if (lineStart === 0) return cursor
    const prevStart = value.lastIndexOf('\n', lineStart - 2) + 1
    return prevStart + Math.min(col, lineStart - 1 - prevStart)
  }
  const lineEnd = value.indexOf('\n', cursor)
  if (lineEnd < 0) return cursor
  const nextEnd = value.indexOf('\n', lineEnd + 1)
  const nextLen = (nextEnd < 0 ? value.length : nextEnd) - (lineEnd + 1)
  return lineEnd + 1 + Math.min(col, nextLen)
}

/**
 * A basic text input component with cursor support and common shortcuts.
 * @param {Object} props - Component props.
 * @param {string} props.value - Current input value.
 * @param {Function} props.onChange - Callback on value change.
 * @param {string} [props.placeholder] - Text to show when empty.
 * @param {boolean} [props.focus] - Whether the input is active.
 * @param {string} [props.mask] - Optional character for masking.
 * @param {Function} [props.onEnter] - Callback on Enter keypress.
 * @param {boolean} [props.multiline] - Enter inserts a newline (onEnter is not called); Up/Down move between lines.
 * @param {number} [props.maxLines] - With `multiline`, draw at most this many lines, the ones around the cursor.
 * @param {number} [props.width] - With `multiline`, soft-wrap each line to this many columns (maxLines then counts wrapped rows).
 * @returns {import('react').ReactElement} The rendered Ink component.
 */
export function TextInput({ value = '', onChange, placeholder, focus, mask, onEnter, multiline = false, maxLines = 6, width }) {
  const { t } = useTheme()
  // A focused field owns the keyboard: global prefixes (`g`) and pane keys stand down (#484, #689).
  useTextFieldScope(!!focus)
  const safeValue = String(value || '')
  const [cursor, setCursor] = useState(safeValue.length)

  // Sync cursor if value changes externally
  useEffect(() => {
    if (cursor > safeValue.length) setCursor(safeValue.length)
  }, [safeValue, cursor])

  // Keys that differ in a multi-line field: Enter, Up and Down, typed or pasted text (line breaks normalised).
  // Returns whether it handled the key.
  const multilineKey = (input, key) => {
    if (!multiline) return false
    if (key.return) {
      if (key.ctrl || key.meta) return true // Ctrl+Enter is a submit chord for the caller
      if (onChange) onChange(safeValue.slice(0, cursor) + '\n' + safeValue.slice(cursor))
      setCursor(c => c + 1)
      return true
    }
    if (key.upArrow || key.downArrow) {
      setCursor(movedLine(safeValue, cursor, key.upArrow ? -1 : 1))
      return true
    }
    if (input && !key.ctrl && !key.meta) {
      const typed = input.replace(/\r\n?/g, '\n')
      if (onChange) onChange(safeValue.slice(0, cursor) + typed + safeValue.slice(cursor))
      setCursor(c => c + typed.length)
      return true
    }
    return false
  }

  useInput((input, key) => {
    if (!focus) return

    if (multilineKey(input, key)) return

    if (key.return) {
      if (onEnter) onEnter()
      return
    }

    if (key.leftArrow) {
      setCursor(c => Math.max(0, c - 1))
      return
    }
    if (key.rightArrow) {
      setCursor(c => Math.min(safeValue.length, c + 1))
      return
    }

    if (key.ctrl && input === 'a') { // Ctrl+A: start of line
      setCursor(0)
      return
    }
    if (key.ctrl && input === 'e') { // Ctrl+E: end of line
      setCursor(safeValue.length)
      return
    }
    if (key.ctrl && input === 'u') { // Ctrl+U: clear line
      if (onChange) onChange('')
      setCursor(0)
      return
    }
    if (key.ctrl && input === 'k') { // Ctrl+K: clear to end of line
      if (onChange) onChange(safeValue.slice(0, cursor))
      return
    }

    if (key.backspace || key.delete) {
      if (cursor > 0) {
        const nextValue = safeValue.slice(0, cursor - 1) + safeValue.slice(cursor)
        if (onChange) onChange(nextValue)
        setCursor(c => c - 1)
      }
      return
    }

    if (input && !key.ctrl && !key.meta) {
      const nextValue = safeValue.slice(0, cursor) + input + safeValue.slice(cursor)
      if (onChange) onChange(nextValue)
      setCursor(c => c + input.length)
    }
  })

  if (multiline) {
    return <MultilineView value={safeValue} cursor={cursor} focus={focus} maxLines={maxLines} width={width} placeholder={placeholder} t={t} />
  }

  const renderedValue = mask ? mask.repeat(safeValue.length) : displayValue(safeValue)
  const beforeCursor = renderedValue.slice(0, cursor)
  const atCursor = renderedValue.slice(cursor, cursor + 1) || ' '
  const afterCursor = renderedValue.slice(cursor + 1)

  return (
    <Box>
      {safeValue.length === 0 && !focus ? (
        <Text color={t.ui.dim}>{sanitizeRaw(placeholder)}</Text>
      ) : (
        <Box>
          <Text>{beforeCursor}</Text>
          <Text backgroundColor={focus ? t.ui.selected : undefined} color={focus ? 'black' : undefined}>
            {atCursor}
          </Text>
          <Text>{afterCursor}</Text>
        </Box>
      )}
    </Box>
  )
}

/**
 * The drawn form of a multi-line value: one element per row so Ink lays out and clips each by itself, the
 * cursor cell highlighted, and at most `maxLines` rows, the ones around the cursor. With `width` a long line
 * is cut into rows of that many columns (a line that fills a row exactly gets one more row for the cursor).
 * @param {{ value: string, cursor: number, focus?: boolean, maxLines: number, width?: number, placeholder?: string, t: object }} props
 */
function MultilineView({ value, cursor, focus, maxLines, width, placeholder, t }) {
  if (value.length === 0 && !focus) return <Text color={t.ui.dim}>{sanitizeRaw(placeholder)}</Text>
  const lines = value.split('\n').map(displayValue)
  const before = value.slice(0, cursor).split('\n')
  const cursorLine = before.length - 1
  const col = before[cursorLine].length
  const w = width && width > 0 ? Math.floor(width) : 0
  /** @type {{ text: string, cursorAt: number }[]} cursorAt is the cursor column in the row, or -1 */
  const rows = []
  let cursorRow = 0
  lines.forEach((line, li) => {
    const n = w ? Math.max(1, Math.ceil(line.length / w) + (li === cursorLine && col === line.length && line.length > 0 && line.length % w === 0 ? 1 : 0)) : 1
    for (let k = 0; k < n; k += 1) {
      const text = w ? line.slice(k * w, (k + 1) * w) : line
      let cursorAt = -1
      if (li === cursorLine && (w ? Math.min(Math.floor(col / w), n - 1) === k : true)) {
        cursorAt = w ? col - k * w : col
        cursorRow = rows.length
      }
      rows.push({ text, cursorAt })
    }
  })
  const first = Math.max(0, Math.min(cursorRow - maxLines + 1, rows.length - maxLines))
  return (
    <Box flexDirection="column" flexGrow={1}>
      {rows.slice(first, first + maxLines).map((r, i) => {
        if (r.cursorAt < 0) return <Text key={first + i}>{r.text || ' '}</Text>
        return (
          <Box key={first + i}>
            <Text>{r.text.slice(0, r.cursorAt)}</Text>
            <Text backgroundColor={focus ? t.ui.selected : undefined} color={focus ? 'black' : undefined}>{r.text[r.cursorAt] || ' '}</Text>
            <Text>{r.text.slice(r.cursorAt + 1)}</Text>
          </Box>
        )
      })}
    </Box>
  )
}

/**
 * Display form of an input value: each character that cannot be drawn is replaced by a visible
 * one of the same length, so the cursor position still lines up with the stored value.
 * @param {string} value
 * @returns {string}
 */
function displayValue(value) {
  if (sanitizeRaw(value) === value) return value
  let out = ''
  for (const ch of value) {
    const shown = sanitizePath(ch)
    out += shown.length === ch.length ? shown : '\ufffd'.repeat(ch.length)
  }
  return out
}

/**
 * Return the display width of a string in a terminal, accounting for wide
 * characters (CJK ideographs, emoji, etc. which occupy 2 columns each) and
 * zero-width characters (combiners, ZWJ, VS-16, etc. which occupy 0 columns).
 *
 * Delegates to the `string-width` npm package for full Unicode compliance,
 * including ZWJ family emoji, regional indicator flags, and variation selectors.
 *
 * @param {string} str
 * @returns {number} Visual column width
 */
export function displayWidth(str) {
  if (!str) return 0
  return stringWidth(str)
}

/**
 * Expand TAB characters to spaces at tab stops (no config key exists, default 4),
 * so width math and the terminal agree. Display-width aware for wide characters.
 * @param {string} text
 * @param {number} [width]
 */
export function expandTabs(text, width = 4) {
  if (typeof text !== 'string' || !text.includes('\t')) return text
  let out = ''
  let col = 0
  for (const ch of text) {
    if (ch === '\t') {
      const n = width - (col % width)
      out += ' '.repeat(n)
      col += n
    } else {
      out += ch
      col += stringWidth(ch)
    }
  }
  return out
}

/**
 * Truncate a string to at most `maxWidth` display columns, accounting for
 * wide characters.  Does NOT add ellipsis — callers can append if needed.
 * @param {string} str
 * @param {number} maxWidth
 * @returns {string}
 */
export function truncateToWidth(str, maxWidth) {
  if (!str || maxWidth <= 0) return ''
  let width = 0
  let result = ''
  for (const char of str) {
    const cw = displayWidth(char)
    if (width + cw > maxWidth) break
    result += char
    width += cw
  }
  return result
}

/**
 * Truncate to at most `maxWidth` display columns, ending in "…" when anything
 * was cut.  Strings that already fit are returned unchanged.
 * @param {string} str
 * @param {number} maxWidth
 * @returns {string}
 */
export function truncateEllipsis(str, maxWidth) {
  if (!str || maxWidth <= 0) return ''
  if (displayWidth(str) <= maxWidth) return str
  return truncateToWidth(str, maxWidth - 1) + '…'
}

/**
 * Fit a GitHub login into a column: drops the redundant "[bot]" suffix of app
 * accounts, then truncates with an ellipsis (never mid-name without a marker).
 * @param {string} login
 * @param {number} maxWidth
 * @returns {string}
 */
export function formatLogin(login, maxWidth) {
  return truncateEllipsis(String(login || '').replace(/\[bot\]$/, ''), maxWidth)
}

/**
 * Pad a string on the right to exactly `targetWidth` display columns.
 * Uses spaces to fill.  Wide chars are counted correctly.
 * @param {string} str
 * @param {number} targetWidth
 * @returns {string}
 */
export function padEndWidth(str, targetWidth) {
  const w = displayWidth(str)
  if (w >= targetWidth) return str
  return str + ' '.repeat(targetWidth - w)
}

/**
 * Pad a string on the left to exactly `targetWidth` display columns.
 * @param {string} str
 * @param {number} targetWidth
 * @returns {string}
 */
export function padStartWidth(str, targetWidth) {
  const w = displayWidth(str)
  if (w >= targetWidth) return str
  return ' '.repeat(targetWidth - w) + str
}

// Deterministic color from author login — 8 accent buckets, stable across renders
const _AUTHOR_COLOR_PALETTE = [
  '#7dcfff', '#7aa2f7', '#bb9af7', '#f7768e',
  '#9ece6a', '#e0af68', '#73daca', '#ff9e64',
]
/**
 * authorColor — deterministic accent color derived from a GitHub login string.
 * Returns one of 8 palette colors, stable across renders for the same login.
 *
 * @param {string} login - GitHub username / login handle
 * @returns {string|undefined} Hex color string, or undefined if login is falsy
 */
export function authorColor(login) {
  if (!login) return undefined
  const h = [...String(login)].reduce((a, c) => a + c.charCodeAt(0), 0)
  return _AUTHOR_COLOR_PALETTE[h % _AUTHOR_COLOR_PALETTE.length]
}

/**
 * Make one line of log text safe to draw (#463). Log text is raw, not HTML, so it
 * is NOT entity-decoded. Escape strings and control characters are removed, a CR
 * becomes a space (nothing is hidden), and TABs expand to tab stops.
 * @param {string} line
 * @returns {string}
 */
export function cleanLogLine(line) {
  return sanitizeLog(line).replace(/\n/g, ' ')
}
