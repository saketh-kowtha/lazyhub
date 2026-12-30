// @ts-nocheck
/**
 * src/features/prs/diff/explorer-layout.js — widths of the explorer split (#790), pure.
 *
 * The tree starts at 26 columns on an 80-column terminal and 42 at 120 (docs/mockups/review-mode.md,
 * layout A). A saved width is a preference: it is clamped to leave 20 cells for the tree and 40 for
 * the diff, and below 61 columns only the focused side is drawn. The preference itself is never
 * rewritten by a clamp, so the split returns at its old width when room returns.
 */

export const TREE_MIN = 20
export const DIFF_MIN = 40
export const DIVIDER = 1
export const RESIZE_STEP = 2
/** Narrowest terminal that fits both sides. */
export const SPLIT_MIN_COLUMNS = TREE_MIN + DIVIDER + DIFF_MIN

/** Narrowest terminal where `explorer = "auto"` opens the tree: a real split that still leaves the diff room. */
export const AUTO_OPEN_MIN_COLUMNS = 100

/**
 * Whether the explorer is open when a diff mounts, from `[diff].explorer` (#790).
 * @param {'auto'|'open'|'closed'|string|undefined} mode config value
 * @param {number} columns terminal width
 * @returns {boolean} true when the tree starts open
 */
export function explorerOpensByDefault(mode, columns) {
  if (mode === 'open') return true
  if (mode === 'closed') return false
  return columns >= Math.max(AUTO_OPEN_MIN_COLUMNS, SPLIT_MIN_COLUMNS)
}

/**
 * @param {number} columns terminal width
 * @returns {number} the tree width used when nothing is saved
 */
export function defaultTreeWidth(columns) {
  const at = Math.min(120, Math.max(80, columns))
  return Math.round(26 + (at - 80) * 0.4)
}

/**
 * @param {number} width wanted tree cells
 * @param {number} columns terminal width
 * @returns {number} width within [TREE_MIN, columns - DIVIDER - DIFF_MIN]
 */
export function clampTreeWidth(width, columns) {
  return Math.max(TREE_MIN, Math.min(Math.round(width), columns - DIVIDER - DIFF_MIN))
}

/**
 * Which sides are drawn and how wide, for an open explorer.
 * @param {{ columns: number, focus: 'tree'|'patch', preferred: number|null }} input
 * @returns {{ split: boolean, showTree: boolean, showPatch: boolean, treeWidth: number, patchWidth: number }} cells per side (the divider is extra)
 */
export function explorerLayout({ columns, focus, preferred }) {
  if (columns < SPLIT_MIN_COLUMNS) {
    const tree = focus === 'tree'
    return { split: false, showTree: tree, showPatch: !tree, treeWidth: tree ? columns : 0, patchWidth: tree ? 0 : columns }
  }
  const treeWidth = clampTreeWidth(preferred ?? defaultTreeWidth(columns), columns)
  return { split: true, showTree: true, showPatch: true, treeWidth, patchWidth: columns - treeWidth - DIVIDER }
}

/**
 * The first visible tree row so the cursor stays on screen, keeping the previous top when it can.
 * @param {number} cursor selected row
 * @param {number} top previous first row
 * @param {number} height rows that fit
 * @param {number} total rows in the tree
 * @returns {number} first row to draw
 */
export function treeTop(cursor, top, height, total) {
  const h = Math.max(1, height)
  const clamped = Math.min(Math.max(top, cursor - h + 1), cursor)
  return Math.max(0, Math.min(clamped, Math.max(0, total - h)))
}
