/**
 * src/features/prs/diff/ai-review-panel.js - what the AI review panels say (#900 T2).
 *
 * Pure: the loading line, the error panel's rows (with their wrapped height, so the diff body can
 * give up exactly those rows) and the coverage notice. The components in ai-review-panel.jsx draw them.
 */
import { sanitizeRaw } from '../../../utils-core.js'

/** Provider-class errors list every provider's state next to the reason. */
const PROVIDER_CODES = new Set(['no-provider', 'provider-unavailable', 'auth-required', 'spawn-failed'])
/** Most "use X once" keys offered (the action has keys 1-4). */
export const MAX_ALTERNATIVES = 4
/** Most rows one reason or next step takes; the panel stays under PANEL_ROWS_MAX so the diff keeps its body at 24 rows. */
const MAX_TEXT_LINES = 3
export const PANEL_ROWS_MAX = 14

const num = n => Number(n).toLocaleString('en-US')

/**
 * The loading line.
 * @param {string|null} providerName display name once the provider is chosen
 * @param {number} elapsedSeconds
 * @param {string} cancelKey
 * @returns {string}
 */
export function loadingLine(providerName, elapsedSeconds, cancelKey) {
  const what = providerName ? `Reviewing with ${sanitizeRaw(providerName)}` : 'Choosing a reviewer'
  return `${what} · ${Math.max(0, Math.floor(elapsedSeconds))}s · ${cancelKey} cancel`
}

/**
 * The coverage notice for a result header, or null when the whole diff was sent.
 * @param {{truncated: boolean, shownChars: number, totalChars: number}|undefined} coverage
 * @returns {string|null}
 */
export function coverageNotice(coverage) {
  if (!coverage?.truncated) return null
  return `Reviewed ${num(coverage.shownChars)} of ${num(coverage.totalChars)} characters (diff too large). `
    + 'The rest was not sent; review fewer files or open the PR on GitHub for the remainder.'
}

/**
 * @param {string} text
 * @param {number} width
 * @returns {string[]} word-wrapped lines (a word longer than the width is cut)
 */
export function wrapWords(text, width) {
  const w = Math.max(10, width)
  const lines = []
  let cur = ''
  for (let word of String(text).split(/\s+/).filter(Boolean)) {
    while (word.length > w) {
      if (cur) { lines.push(cur); cur = '' }
      lines.push(word.slice(0, w)); word = word.slice(w)
    }
    if (!cur) cur = word
    else if (cur.length + 1 + word.length <= w) cur += ` ${word}`
    else { lines.push(cur); cur = word }
  }
  if (cur) lines.push(cur)
  return lines.length ? lines : ['']
}

/**
 * Title of the error panel.
 * @param {{code?: string|null, providerName?: string|null}} e
 * @returns {string}
 */
function titleFor({ code, providerName }) {
  const name = sanitizeRaw(providerName || 'The reviewer')
  switch (code) {
    case 'no-provider': return 'No AI reviewer is set up'
    case 'provider-unavailable': return `${name} is not ready`
    case 'auth-required': return `${name} needs a login`
    case 'spawn-failed': return `${name} could not be started`
    case 'timeout': return 'The review timed out'
    case 'rate-limited': return 'The reviewer is rate limited'
    case 'malformed-response': return "The reviewer's answer could not be read"
    default: return 'AI review failed'
  }
}

/**
 * Rows of the error panel. `error` is what the review run stores: the AIError fields plus
 * `providerName` and `statuses` (listProviders()) for provider-class errors.
 * @param {object} error
 * @param {number} width inner width in columns
 * @param {{cancel: string, settings: string, use: (n: number) => string}} keys display names of the keys
 * @returns {{title: string, rows: Array<{text: string, tone: string}>, alternatives: Array<{provider: string, displayName: string}>, height: number}}
 */
export function errorPanel(error, width, keys) {
  const alternatives = (error.alternatives || []).slice(0, MAX_ALTERNATIVES)
  /** @type {Array<{text: string, tone: string}>} */
  const rows = []
  const push = (text, tone = 'fg') => {
    const lines = wrapWords(sanitizeRaw(text), width)
    if (lines.length > MAX_TEXT_LINES) { lines.length = MAX_TEXT_LINES; lines[MAX_TEXT_LINES - 1] = `${lines[MAX_TEXT_LINES - 1].slice(0, width - 1)}…` }
    for (const line of lines) rows.push({ text: line, tone })
  }

  if (error.reason) push(`Reason: ${error.reason}`)
  else if (error.message) push(error.message)
  if (error.nextStep) push(`Next: ${error.nextStep}`)

  if (PROVIDER_CODES.has(error.code) && error.statuses?.length) {
    const name = Math.max(...error.statuses.map(s => sanitizeRaw(s.displayName).length))
    for (const s of error.statuses) {
      const tone = s.state === 'ready' ? 'ok' : s.state === 'not installed' ? 'muted' : 'warn'
      rows.push({ text: `${sanitizeRaw(s.displayName).padEnd(name)}  ${s.state}`, tone })
    }
  }

  // Wrap between keys, never inside one: "2 use Gemini CLI once" stays whole.
  const items = [
    ...alternatives.map((a, i) => `${keys.use(i)} use ${sanitizeRaw(a.displayName)} once`),
    `${keys.settings} settings ([ai.review])`,
    `${keys.cancel} close`,
  ]
  let line = ''
  for (const item of items) {
    if (line && line.length + 3 + item.length > width) { rows.push({ text: line, tone: 'muted' }); line = item } else line = line ? `${line} · ${item}` : item
  }
  rows.push({ text: line, tone: 'muted' })

  return { title: titleFor(error), rows, alternatives, height: rows.length + 3 }
}
