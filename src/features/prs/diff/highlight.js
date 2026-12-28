// @ts-nocheck
/**
 * src/features/prs/diff/highlight.js — language detection and cached terminal syntax highlighting.
 */

import { createLruCache } from '../../../cache.js'
import { logSwallowed } from '../../../contain.js'
import { getHljs, hasOverlongLine } from '../../../highlight.js'
import { checkPressure, registerTrimmer } from '../../../memory/pressure.js'
import { applyThemeStyle, expandTabs } from '../../../utils.js'

// Shared util now (#463); kept exported here for existing importers.
export { expandTabs }

/** Resolve a filename extension to a supported highlight language.
 * @param {string} filename
 * @returns {string|null} language identifier
 */
export function getLang(filename) {
  if (!filename) return null
  const ext = (filename.split('.').pop() || '').toLowerCase()
  const map = {
    js: 'javascript', jsx: 'javascript', mjs: 'javascript', cjs: 'javascript',
    ts: 'typescript', tsx: 'typescript',
    py: 'python', rb: 'ruby', go: 'go', rs: 'rust',
    java: 'java', kt: 'kotlin', swift: 'swift',
    cpp: 'cpp', cc: 'cpp', cxx: 'cpp', c: 'c', h: 'c',
    cs: 'csharp', php: 'php',
    sh: 'bash', bash: 'bash', zsh: 'bash',
    json: 'json', yaml: 'yaml', yml: 'yaml',
    xml: 'xml', html: 'html', htm: 'html',
    css: 'css', scss: 'scss', less: 'less',
    md: 'markdown', sql: 'sql',
    graphql: 'graphql', gql: 'graphql',
  }
  return map[ext] || null
}

// ─── hljs HTML → chalk ───────────────────────────────────────────────────────
// Converts highlight.js HTML output to chalk-colored terminal strings.
// Preserves the bgColor on every character so the add/del background shows through.

function getClsColor(t) {
  return {
    'hljs-keyword':           t.syntax.keyword,
    'hljs-built_in':          t.syntax.builtin,
    'hljs-type':              t.syntax.type,
    'hljs-literal':           t.syntax.literal,
    'hljs-number':            t.syntax.number,
    'hljs-operator':          t.syntax.operator,
    'hljs-punctuation':       t.syntax.default,
    'hljs-property':          t.syntax.attr,
    'hljs-regexp':            t.syntax.regexp,
    'hljs-string':            t.syntax.string,
    'hljs-subst':             t.syntax.default,
    'hljs-symbol':            t.syntax.literal,
    'hljs-class':             t.syntax.type,
    'hljs-function':          t.syntax.fn,
    'hljs-title':             t.syntax.fn,
    'hljs-title class_':      t.syntax.type,
    'hljs-title function_':   t.syntax.fn,
    'hljs-params':            t.syntax.default,
    'hljs-comment':           t.syntax.comment,
    'hljs-doctag':            t.syntax.comment,
    'hljs-meta':              t.syntax.meta,
    'hljs-tag':               t.syntax.tag,
    'hljs-name':              t.syntax.tag,
    'hljs-attr':              t.syntax.attr,
    'hljs-attribute':         t.syntax.attr,
    'hljs-variable':          t.syntax.variable,
    'hljs-variable language_': t.syntax.builtin,
    'hljs-selector-tag':      t.syntax.tag,
    'hljs-selector-class':    t.syntax.fn,
    'hljs-selector-id':       t.syntax.builtin,
    'hljs-addition':          t.syntax.string,
    'hljs-deletion':          t.syntax.keyword,
  }
}

function htmlToChalk(html, bgColor, t) {
  const parts = []
  const colorStack = []
  const clsColor = getClsColor(t)
  let i = 0

  while (i < html.length) {
    if (html[i] !== '<') {
      const end = html.indexOf('<', i)
      const raw = end === -1 ? html.slice(i) : html.slice(i, end)
      const text = raw
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'")
        .replace(/&#x27;/g, "'")
        .replace(/&amp;/g, '&') // last, so "&amp;lt;" decodes to "&lt;" and not "<"
      if (text) {
        const fg = colorStack.filter(Boolean).at(-1) || t.syntax.default
        parts.push(applyThemeStyle(text, fg, bgColor))
      }
      i = end === -1 ? html.length : end
      continue
    }

    const end = html.indexOf('>', i)
    if (end === -1) { i++; continue }
    const tag = html.slice(i + 1, end)

    if (tag.startsWith('/span')) {
      colorStack.pop()
    } else if (tag.startsWith('span')) {
      const m = tag.match(/class="([^"]+)"/)
      const cls = m ? m[1] : null
      const color = cls ? (clsColor[cls] ?? clsColor[cls.split(' ')[0]] ?? null) : null
      colorStack.push(color)
    }
    i = end + 1
  }

  return parts.join('')
}

// Module-level cache: (lang:bgColor:code) → chalk string. Survives re-renders. Bounded by entries and
// by bytes (#621): one minified 200 KB line is not allowed to pin five thousand copies of itself.
// The newest entry is always kept; under heap pressure everything else goes.
export const SYNTAX_CACHE_MAX_ENTRIES = 5000
export const SYNTAX_CACHE_MAX_BYTES = 8 * 1024 * 1024
const _syntaxCache = createLruCache(SYNTAX_CACHE_MAX_ENTRIES, {
  maxBytes: SYNTAX_CACHE_MAX_BYTES,
  sizeOf: value => String(value).length * 4, // the key repeats the code; chars are UTF-16
})
registerTrimmer(() => { for (const key of _syntaxCache.keys()) _syntaxCache.delete(key) })

/** The cache's current size, for tests and the memory budget notes. */
export function syntaxCacheStats() { return { entries: _syntaxCache.size, bytes: _syntaxCache.bytes } }
/** Empty the syntax cache (tests). */
export function clearSyntaxCache() { for (const key of _syntaxCache.keys()) _syntaxCache.delete(key) }

/** Color a code line, preserving its diff background and the bounded cache.
 * @param {string} rawCode
 * @param {string|null} lang
 * @param {string|null} bgColor
 * @param {object} t theme tokens
 * @returns {string} terminal text
 */
export function syntaxHighlight(rawCode, lang, bgColor, t) {
  const code = expandTabs(rawCode)
  if (!lang || hasOverlongLine(code)) { // overlong rows render plain (#625)
    return applyThemeStyle(code, t.syntax.default, bgColor)
  }
  const cacheKey = `${lang}:${bgColor}:${code}`
  if (_syntaxCache.has(cacheKey)) return _syntaxCache.get(cacheKey)

  let result
  try {
    const { value } = getHljs().highlight(code, { language: lang, ignoreIllegals: true })
    result = htmlToChalk(value, bgColor, t)
  } catch (err) {
    logSwallowed('prs.diff.highlight', err)
    result = applyThemeStyle(code, t.syntax.default, bgColor)
  }

  _syntaxCache.set(cacheKey, result)
  checkPressure() // work already happened here; under pressure this empties the cache
  return result
}

