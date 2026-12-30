/**
 * src/features/settings/list.jsx — drawing for the schema-driven settings list (epic #900, T3).
 *
 * Presentational only: SettingsPane (index.jsx) owns state and keys. Every string goes through
 * sanitizePath then inkSafe, because remote config text and the user file can hold control characters.
 */

import React from 'react'
import { Box, Text } from 'ink'
import { useTheme } from '../../theme.js'
import { hintLine } from '../../config/actions.js'
import { inkSafe, sanitizePath } from '../../utils.js'
import { fit, pad, groupTitle, editability } from './model.js'

/**
 * @param {unknown} s text from config
 * @returns {string} text that is safe to draw
 */
const show = (s) => inkSafe(sanitizePath(String(s ?? '')))

const SOURCE_WIDTH = 7

/**
 * Column widths for one terminal width: label, value, source, and (wide only) the default column.
 * @param {number} inner usable columns inside the pane
 * @returns {{ label: number, value: number, detail: number }} widths; detail is 0 when the pane is narrow
 */
export function columnWidths(inner) {
  const label = Math.min(28, Math.max(14, Math.floor(inner * 0.4)))
  const detail = inner >= 100 ? 26 : 0
  const value = Math.max(6, inner - 2 - label - 1 - SOURCE_WIDTH - 1 - (detail ? detail + 1 : 0))
  return { label, value, detail }
}

/**
 * The column titles, aligned with the rows below them.
 * @param {number} inner usable columns
 * @returns {string} header line
 */
export function columnHeader(inner) {
  const w = columnWidths(inner)
  return `  ${pad('Setting', w.label)} ${pad('Value', w.value)} ${pad('Source', SOURCE_WIDTH)}${w.detail ? ' Note' : ''}`
}

/**
 * The text beside a row's source: what the default was, or which variable supplied the value.
 * @param {import('./model.js').SettingRow} row setting row
 * @returns {string} short note, may be empty
 */
export function detailText(row) {
  if (row.source === 'env') return row.envVar ? `from $${row.envVar}` : ''
  if (row.source === 'file' && !row.secret && row.def !== undefined && row.def !== row.value) return `(default ${row.def})`
  return ''
}

/**
 * One window of the list: group headers and schema rows. The row being edited is drawn by `editor`.
 * @param {Object} props
 * @param {import('./model.js').SettingLine[]} props.lines every line of the list
 * @param {import('./model.js').SettingRow[]} props.entries selectable rows
 * @param {number} props.start first visible line
 * @param {number} props.size number of visible lines
 * @param {number} props.cursor selected entry
 * @param {number} props.inner usable columns
 * @param {Map<string, {title: string, count: number}>} props.groups title and size of each group
 * @param {string} [props.editingPath] path of the row drawn by `editor`
 * @param {React.ReactElement|null} [props.editor] the inline editor that replaces that row
 * @returns {React.ReactElement} the visible lines
 */
export function SettingsLines({ lines, entries, start: requestedStart, size, cursor, inner, groups, editingPath, editor }) {
  const { t } = useTheme()
  const w = columnWidths(inner)
  // The window never starts so late that it ends before the rows do: a repeated group header costs one line, so
  // the last window may start one line earlier than `lines.length - size` (N4: no blank rows above the separator).
  const reachesEnd = s => lines.length - s <= size - (lines[s]?.type === 'row' ? 1 : 0)
  let lastStart = Math.max(0, lines.length - size)
  while (lastStart < lines.length && !reachesEnd(lastStart)) lastStart += 1
  const start = Math.min(requestedStart, lastStart)
  // When the window starts inside a group, its header is repeated on top so a row is never nameless.
  const first = lines[start]
  const sticky = first?.type === 'row' ? entries[first.index].group : null
  const visible = lines.slice(start, start + size - (sticky ? 1 : 0))
  const headerText = (group, count) => {
    const title = groupTitle(group)
    const path = title === group ? '' : `  [${group}]`
    return show(`▾ ${title} (${count})${path}`)
  }
  return (
    <Box flexDirection="column">
      {sticky && <Text color={t.ui.muted} bold wrap="truncate">{headerText(sticky, groups?.get(sticky)?.count ?? 0)}</Text>}
      {visible.map((line, i) => {
        if (line.type === 'header') {
          return (
            <Box key={`h${start + i}`}>
              <Text color={t.ui.muted} bold wrap="truncate">{headerText(line.group, line.count)}</Text>
            </Box>
          )
        }
        const entry = entries[line.index]
        const selected = line.index === cursor
        const marker = selected ? '▶ ' : '  '
        if (editor && entry.path === editingPath) return <Box key={`e${entry.path}`}>{editor}</Box>
        const sourceColor = entry.source === 'default' ? t.ui.dim : entry.source === 'file' ? t.ui.selected : t.ui.muted
        const detail = detailText(entry)
        const valueColor = entry.secret ? (entry.value === 'set' ? t.ci.pass : t.ui.dim) : undefined
        return (
          <Box key={`r${entry.path}`} backgroundColor={selected ? t.ui.headerBg : undefined}>
            <Text color={selected ? t.ui.selected : t.ui.muted} bold={selected}>{marker}</Text>
            <Text color={selected ? t.ui.selected : t.ui.muted} bold={selected}>{show(pad(entry.label, w.label))} </Text>
            <Text color={selected ? t.ui.selected : valueColor}>{show(pad(entry.value, w.value))} </Text>
            <Text color={sourceColor}>{pad(entry.source, SOURCE_WIDTH)}</Text>
            {w.detail > 0 && <Text color={t.ui.dim}> {show(fit(detail, w.detail))}</Text>}
          </Box>
        )
      })}
    </Box>
  )
}

/**
 * The two lines under the list: where the selected setting lives, then its help or default.
 * @param {Object} props
 * @param {any} props.entry the selected entry
 * @param {number} props.inner usable columns
 * @returns {React.ReactElement} detail lines
 */
export function SettingsDetail({ entry, inner }) {
  const { t } = useTheme()
  if (!entry) return <Box flexDirection="column"><Text> </Text><Text> </Text></Box>
  const ed = editability(entry)
  const blocked = ed.kind === 'readonly' || ed.kind === 'editor'
  const note = blocked ? ed.reason : entry.help
  const extra = detailText(entry)
  const where = show(fit(`[${entry.path}]${extra ? `  ${extra}` : ''}`, inner))
  return (
    <Box flexDirection="column">
      <Text color={t.ui.muted} wrap="truncate">{where}</Text>
      <Text color={blocked ? t.ui.muted : t.ui.dim} wrap="truncate">{show(fit(note, inner))}</Text>
    </Box>
  )
}

/**
 * The hint line shown while the search box is open (the footer is hidden behind the input).
 * Built from the action registry.
 * @returns {string} hint text
 */
export function searchHints() {
  return hintLine([['dialog.confirm', 'keep filter'], ['dialog.cancel', 'clear']])
}
