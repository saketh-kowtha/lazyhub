// @ts-nocheck
/**
 * src/features/prs/diff/explorer.jsx — the left side of the review explorer split (#790).
 *
 * Draws one window of tree rows (`model.window`, never the whole list), a header and a status line,
 * each fitted to the pane in terminal cells so nothing wraps or overflows. The focused side is
 * bright and its divider carries the active border colour; the other side is muted.
 * File names go through sanitizePath, then inkSafe (inside fitCell).
 */

import React from 'react'
import { Box, Text } from 'ink'
import { useTheme } from '../../../theme.js'
import { loadConfig } from '../../../config.js'
import { terminalPrefs } from '../../../theme/terminal.js'
import { sanitizePath, displayWidth, truncateToWidth } from '../../../utils.js'
import { fitCell } from '../../../ui/row-layout.js'

const _ascii = terminalPrefs(loadConfig().ui || {}).ascii
const GLYPH = _ascii
  ? { open: 'v', closed: '>', cursor: '>', cursorIdle: '-', VIEWED: '+', DISMISSED: '!', UNVIEWED: '.', unknown: '?', saving: '~' }
  : { open: '▾', closed: '▸', cursor: '▶', cursorIdle: '▷', VIEWED: '✓', DISMISSED: '↻', UNVIEWED: '·', unknown: '?', saving: '…' }

/**
 * The V cell of a file row: viewed, changed since viewed, unviewed, unknown, or a write in flight.
 * @param {string|undefined} state GitHub's viewerViewedState, undefined when not read
 * @param {boolean} saving a write for this file is in flight
 * @returns {string} one glyph
 */
export function viewedGlyph(state, saving) {
  if (saving) return GLYPH.saving
  return GLYPH[state] ?? GLYPH.unknown
}

/**
 * Shorten text to `width` cells with the ellipsis in the middle, so a long name keeps both its
 * directory hint and its extension.
 * @param {string} text already sanitized text
 * @param {number} width cells
 * @returns {string} text no wider than `width`
 */
export function fitMiddle(text, width) {
  if (width <= 0) return ''
  if (displayWidth(text) <= width) return text
  if (width === 1) return '…'
  const tailWidth = Math.ceil((width - 1) / 2)
  let tail = ''
  for (const ch of Array.from(text).reverse()) {
    if (displayWidth(ch + tail) > tailWidth) break
    tail = ch + tail
  }
  return `${truncateToWidth(text, width - 1 - displayWidth(tail))}…${tail}`
}

/**
 * A pane title with a focus cue that survives without colour: `[Title]` when focused, ` Title ` when not.
 * The cursor glyph is never used for focus.
 * @param {string} title pane title
 * @param {boolean} focused whether the pane owns the keyboard
 * @returns {string} bracketed or padded title
 */
function paneTitle(title, focused) {
  return focused ? `[${title}]` : ` ${title} `
}

/**
 * The text of one tree row, exactly `width` cells wide.
 * @param {object} row a `model.window` row
 * @param {{ width: number, selected: boolean, count?: number, viewed?: { states: Map<string, string>, saving: Set<string> } }} options
 *   `viewed` adds the V column (right-aligned, two cells); without it the row has none
 * @returns {string} the row
 */
export function treeRowText(row, { width, selected, focused, count, drafts, viewed }) {
  const lead = `${selected ? (focused ? GLYPH.cursor : GLYPH.cursorIdle) : ' '}${'  '.repeat(row.depth)}`
  const marker = row.type === 'dir' ? `${row.collapsed ? GLYPH.closed : GLYPH.open} ` : '  '
  const name = sanitizePath(row.type === 'dir' ? `${row.name}/` : row.name)
  const suffix = row.type === 'dir' && row.collapsed ? ` (${row.fileCount})` : `${drafts ? ` D${drafts}` : ''}${count ? ` C${count}` : ''}`
  const vcell = viewed ? ` ${row.type === 'file' ? viewedGlyph(viewed.states.get(row.path), viewed.saving.has(row.path)) : ' '}` : ''
  const room = Math.max(1, width - displayWidth(lead) - displayWidth(marker) - displayWidth(suffix) - displayWidth(vcell))
  return fitCell(`${lead}${marker}${fitMiddle(name, room)}${suffix}`, width - displayWidth(vcell)) + vcell
}

/**
 * The status line under the tree: the selected path and its exact counts.
 * @param {object|null} row selected row
 * @param {number} width cells
 * @returns {string} text exactly `width` cells wide
 */
export function treeStatusText(row, width) {
  if (!row) return fitCell('', width)
  const counts = row.type === 'dir' ? `${row.fileCount} files  +${row.addCount} -${row.delCount}` : `${row.changeType} +${row.addCount} -${row.delCount}`
  const room = Math.max(1, width - displayWidth(counts) - 2)
  const path = sanitizePath(row.path)
  return fitCell(`${fitMiddle(path, room)}  ${counts}`, width)
}

/**
 * @param {object} props
 * @param {{ rows: object[], total: number }|null} props.window visible rows
 * @param {number} props.cursor selected row index (whole tree)
 * @param {boolean} props.focused whether the tree owns the keyboard
 * @param {number} props.width tree cells (the divider is extra when `divider`)
 * @param {boolean} props.divider draw the right border (split mode)
 * @param {number} props.height rows for the tree body
 * @param {object|null} props.selectedRow the selected row, for the status line
 * @param {number} props.fileCount files in the tree
 * @param {number} props.totalFiles files in the PR
 * @param {Map<string, number>} [props.annotationCounts] CI annotations per path
 * @param {Map<string, number>} [props.draftCounts] local drafts per path (#800)
 * @param {{ states: Map<string, string>, saving: Set<string>, ready: boolean, count: number }} [props.viewed] the V column and progress
 */
export function ExplorerTree({ window: view, cursor, focused, width, divider, height, selectedRow, fileCount, totalFiles, annotationCounts, draftCounts, viewed }) {
  const { t } = useTheme()
  const rows = view?.rows || []
  const more = totalFiles > fileCount ? ` of ${totalFiles}` : ''
  const empty = rows.length === 0
  const body = Array.from({ length: height }, (_, i) => {
    const row = rows[i]
    if (!row) return <Text key={`pad${i}`}>{' '.repeat(width)}</Text>
    const selected = row.index === cursor
    const text = treeRowText(row, { width, selected, focused, count: annotationCounts?.get(row.path), drafts: draftCounts?.get(row.path), viewed })
    if (selected && focused) return <Text key={row.index} color={t.ui.selected} backgroundColor={t.ui.headerBg} bold>{text}</Text>
    if (selected) return <Text key={row.index} color={t.ui.muted}>{text}</Text>
    return <Text key={row.index} color={focused ? (row.type === 'dir' ? t.ui.muted : t.diff.ctxFg) : t.ui.dim}>{text}</Text>
  })
  return (
    <Box
      width={divider ? width + 1 : width} flexShrink={0} flexDirection="column" overflow="hidden"
      borderStyle={divider ? 'single' : undefined} borderTop={false} borderBottom={false} borderLeft={false}
      borderColor={focused ? t.ui.selected : t.ui.border}
    >
      <Text color={focused ? t.ui.selected : t.ui.dim} bold={focused}>{fitCell(`${paneTitle(`Files ${fileCount}${more}`, focused)}${empty ? '  loading…' : ''}${viewed?.ready ? `  ${viewed.count}/${totalFiles || fileCount} viewed` : ''}`, width)}</Text>
      {/* The rows fill the pane and the status line sits on its last row, whatever the window holds. */}
      <Box flexDirection="column" flexGrow={1} overflow="hidden">{body}</Box>
      <Text color={focused ? t.ui.muted : t.ui.dim}>{treeStatusText(selectedRow, width)}</Text>
    </Box>
  )
}

/**
 * The patch side's one-line header while the explorer is open. It carries the focus cue (a marker,
 * not only colour) and names no file: the file header under it already shows the path and counts once.
 * @param {{ focused: boolean, width: number }} props
 */
export function PatchHeader({ focused, width }) {
  const { t } = useTheme()
  return <Text color={focused ? t.ui.selected : t.ui.dim} bold={focused}>{fitCell(paneTitle('Diff', focused), width)}</Text>
}
