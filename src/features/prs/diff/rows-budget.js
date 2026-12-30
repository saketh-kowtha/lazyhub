/**
 * src/features/prs/diff/rows-budget.js - how many screen rows the diff body gets (#27.0.5 polish, EXP-1).
 *
 * The diff used to hold six rows back for the comment box at every height. Now the body takes every row
 * the header, the footer, the strips and the open overlay do not use, and the overlay's rows are counted
 * only while it is open. Pure helpers so the maths is testable without rendering.
 */

/**
 * The row the app leaves free under every full-height view (layout `rows` is the terminal minus one, so
 * the frame never reaches the last line and scrolls), the diff header row and the footer rule and hint.
 */
export const CHROME_ROWS = 4

/** Most lines of a composer body drawn at once; a longer body scrolls inside the box. */
export const COMPOSER_MAX_LINES = 6

/** Rows of the drafts sheet in its list mode: title, LIST_ROWS rows, a note and the hint. */
export const DRAFTS_SHEET_ROWS = 6

/** Rows held back for an overlay whose height is not worth measuring (file jump, AI review). */
export const OTHER_OVERLAY_ROWS = 6

/**
 * Lines of a composer body that are drawn.
 * @param {unknown} body
 * @returns {number} 1 to COMPOSER_MAX_LINES
 */
export function bodyRows(body) {
  const n = String(body ?? '').split('\n').length
  return Math.max(1, Math.min(COMPOSER_MAX_LINES, n))
}

/**
 * Rows the open composer, sheet or prompt takes under the diff; 0 when none is open.
 * @param {object} open what is on screen
 * @param {{ mode: string, body?: string }|null} [open.compose]
 * @param {boolean} [open.draftsOpen]
 * @param {boolean} [open.findActive] the `/` prompt is being typed in
 * @param {string} [open.findQuery] a find that is kept after Enter shows one row
 * @param {boolean} [open.gotoActive]
 * @param {boolean} [open.otherOverlay] file jump or the AI review result
 * @param {number} [open.aiRows] rows of the AI review loading line or error panel, 0 when none
 * @returns {number}
 */
export function overlayRows({ compose, draftsOpen, findActive, findQuery, gotoActive, otherOverlay, aiRows = 0 }) {
  let rows = 0
  if (compose) {
    if (compose.mode === 'delete') rows += 5
    else if (compose.mode === 'new') rows += 5 + bodyRows(compose.body)
    else rows += 4 + bodyRows(compose.body)
  }
  if (draftsOpen) rows += DRAFTS_SHEET_ROWS
  if (findActive) rows += 3
  else if (findQuery) rows += 1
  if (gotoActive) rows += 3
  if (otherOverlay) rows += OTHER_OVERLAY_ROWS
  rows += aiRows
  return rows
}

/**
 * Rows the diff body gets.
 * @param {object} args
 * @param {number} args.terminalRows
 * @param {boolean} args.ciRow the CI strip is drawn
 * @param {boolean} args.annotationRow the pinned annotation detail row is drawn
 * @param {boolean} args.evidenceRow the review evidence strip is drawn
 * @param {number} args.overlay from overlayRows
 * @returns {number} at least 3
 */
export function contentRows({ terminalRows, ciRow, annotationRow, evidenceRow, overlay }) {
  return Math.max(3, terminalRows - CHROME_ROWS - (ciRow ? 1 : 0) - (annotationRow ? 1 : 0) - (evidenceRow ? 1 : 0) - overlay)
}

/**
 * Rows a local-drafts box under a diff line takes (see DraftNotes).
 * @param {{ body?: string }[]|null|undefined} drafts
 * @returns {number} 0 without drafts
 */
export function draftNotesHeight(drafts) {
  if (!drafts?.length) return 0
  const shown = drafts.slice(0, 3)
  let rows = 2
  for (const d of shown) {
    const lines = String(d.body || '').split('\n').length
    rows += 1 + Math.min(4, lines) + (lines > 4 ? 1 : 0)
  }
  return rows + (drafts.length > shown.length ? 1 : 0)
}

/**
 * Rows a review thread box under a diff line takes (see CommentThread).
 * @param {{ id?: any, body?: string, inReplyToId?: any }[]|null|undefined} comments
 * @returns {number} 0 without comments
 */
export function threadHeight(comments) {
  if (!comments?.length) return 0
  const lines = c => String(c.body || '').split('\n').length
  let rows = 2
  for (const c of comments) {
    if (c.inReplyToId) { rows += 1 + lines(c); continue }
    rows += 1 + lines(c) + 1
  }
  return rows
}

/**
 * The slice of rows to draw: from `from`, as many as fit in `height` screen rows when each row costs
 * `1 + extra(i)`, moved down just far enough that the cursor row is inside it. A row is always drawn.
 * @param {number} total row count
 * @param {number} from first row wanted (the scroll offset)
 * @param {number} cursor the cursor row
 * @param {number} height screen rows available
 * @param {(i: number) => number} extra inline rows under row `i`
 * @returns {{ start: number, end: number }}
 */
export function fitWindow(total, from, cursor, height, extra) {
  const cost = i => 1 + extra(i)
  let start = Math.max(0, Math.min(from, total - 1))
  if (cursor > start) {
    let used = 0
    for (let i = start; i <= cursor; i += 1) used += cost(i)
    while (start < cursor && used > height) { used -= cost(start); start += 1 }
  }
  let end = start
  let used = 0
  while (end < total && (end === start || used + cost(end) <= height)) { used += cost(end); end += 1 }
  return { start, end }
}
