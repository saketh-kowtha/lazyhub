import React, { useRef, useState } from 'react'
import { Box, Text, useStdout } from 'ink'
import { useInput } from './hooks/useSafeInput.js'
import { useTheme } from './theme.js'
import { useKeyScope } from './keyscope.js'
import { effectiveHintKey, firstActionKey, hintLine, matchesAction } from './config/actions.js'
import { APP_CONFIG as _config, GLOBAL_KEYS, LIST_GLOBAL_KEYS, LIST_VIEW_KEYS, digitsJumpPanes, PANE_ICONS, PANE_LABELS } from './app-keys.js'
import { boundKeys, contextHelpRows } from './ui/actions.js'
import { chordSpellings, createChordTracker } from './focus/chords.js'
import { EXPLORER_ACTIONS, explorerAvailable } from './shell/explorerChords.js'

// ─── Help overlay — shown on ? from any view ─────────────────────────────────

export function HelpOverlay({ pane, view, actionCtx, onClose, availableWidth, availableHeight }) {
  useKeyScope('overlay')
  const { t } = useTheme()
  const { stdout } = useStdout()
  const cols = stdout?.columns || 80
  const termRows = stdout?.rows || 24
  const [offset, setOffset] = useState(0)
  // Set by the render below: how many rows one page holds and how far the list can scroll.
  const paging = useRef({ page: 1, max: 0 })
  const chords = useRef(createChordTracker())
  // `gg` (cursor.top): the second `g` of a pair typed within the chord window.
  const chordTop = (input, key) => {
    const prev = chords.current.feed(input, key)
    return Boolean(prev) && chordSpellings(prev, input).some(spelling => boundKeys('cursor.top', _config.toml).includes(spelling))
  }
  useInput((input, key) => {
    if (matchesAction('dialog.cancel', input, key, _config.toml) ||
        matchesAction('dialog.confirm', input, key, _config.toml) ||
        matchesAction('app.help', input, key, _config.toml) ||
        // `q` backs out of every other overlay, so it closes this one too (#760).
        matchesAction('app.back', input, key, _config.toml)) { onClose(); return }
    // The list scrolls with the keys every list has (registry: cursor.*), plus PgUp/PgDn and `g` for the top.
    const { page, max } = paging.current
    if (matchesAction('cursor.down', input, key, _config.toml)) setOffset(o => Math.min(max, o + 1))
    else if (matchesAction('cursor.up', input, key, _config.toml)) setOffset(o => Math.max(0, o - 1))
    else if (key.pageDown) setOffset(o => Math.min(max, o + page))
    else if (key.pageUp) setOffset(o => Math.max(0, o - page))
    else if (matchesAction('cursor.bottom', input, key, _config.toml)) setOffset(max)
    else if (chordTop(input, key)) setOffset(0)
  })

  // The keys the handler above closes on, from the registry: `[Esc/Enter/?/q] close`.
  const closeKeys = ['dialog.cancel', 'dialog.confirm', 'app.help'].map(id => effectiveHintKey(id, _config.toml)).filter(Boolean)
  const backKey = firstActionKey('app.back', 'q', _config.toml)
  const closeAll = `[${[...new Set([...closeKeys, backKey])].join('/')}] close`
  const isListView = view === 'list'
  const contextKeys = [...(digitsJumpPanes(view) ? LIST_VIEW_KEYS : []), ...contextHelpRows(pane, view, actionCtx, _config.toml)]
  const contextLabel = isListView
    ? `${PANE_ICONS[pane] || '○'}  ${PANE_LABELS[pane] || pane} list`
    : `${view.charAt(0).toUpperCase()}${view.slice(1)} view`

  // The overlay lives inside the pane area (below the status bar and footer), so it never claims more
  // than the terminal has: width is clamped, and the rows that do not fit are reached by scrolling, never
  // dropped (D16: a list is complete or has a visible way to the rest).
  const compactBase = cols < 60 || termRows < 24
  const roomW = Math.min(availableWidth ?? cols, cols)
  const wide = roomW >= 90
  const roomH = availableHeight ?? termRows
  const outerWidth = Math.max(20, Math.min(roomW - 2, wide ? 120 : 90))
  const maxHeight = Math.max(6, roomH - 2)
  const globalKeys = [...GLOBAL_KEYS.filter(h => explorerAvailable() || !EXPLORER_ACTIONS.includes(h.id)), ...(digitsJumpPanes(view) ? LIST_GLOBAL_KEYS : [])]
  const chromeFor = (compact) => 2 + (compact ? 0 : 2) + 1 + (compact ? 0 : 1) + 2 + (compact ? 0 : 1) + (compact ? 2 : 4)
  // Wide: two columns side by side, scrolled together. Narrow: one column, the global keys after a heading.
  const rowsTotal = wide ? Math.max(contextKeys.length, globalKeys.length) : contextKeys.length + 1 + globalKeys.length
  // Dropping the padding gives rows back; it goes whenever the list would otherwise have to scroll.
  const compactPad = compactBase || rowsTotal > maxHeight - chromeFor(false)
  const chrome = chromeFor(compactPad)
  const fits = rowsTotal <= maxHeight - chrome
  const bodyRows = Math.max(2, maxHeight - chrome - (fits ? 0 : 1))
  const maxOffset = Math.max(0, rowsTotal - bodyRows)
  const start = Math.min(offset, maxOffset)
  paging.current = { page: Math.max(1, bodyRows - 1), max: maxOffset }
  const shownRows = Math.min(bodyRows, rowsTotal)
  const boxHeight = Math.min(maxHeight, chrome + (fits ? 0 : 1) + Math.max(1, shownRows))

  const innerWidth = outerWidth - 2 - (compactPad ? 2 : 4)
  const gap = wide ? 4 : 0
  // The global column is as wide as its longest row needs (at most 38), the view's keys get the rest.
  const globalNeed = Math.max(0, ...globalKeys.map(k => Math.max(6, String(k.key || '').length) + 2 + String(k.label || '').length))
  const globalWidth = wide ? Math.min(38, Math.max(24, globalNeed), Math.floor(innerWidth / 2)) : innerWidth
  const contextWidth = wide ? innerWidth - globalWidth - gap : innerWidth
  const keyWidthFor = (rows, width) => Math.min(Math.floor(width / 2), 18, Math.max(6, ...rows.map(r => String(r.key || '').length)))

  const renderRows = (rows, width) => {
    const keyWidth = keyWidthFor(rows, width)
    return rows.map((k, i) => (k.heading
      ? <Box key={`h${i}`} flexShrink={0} height={1}><Text color={t.ui.muted} bold wrap="truncate">{k.heading}</Text></Box>
      : (
        <Box key={`${i}:${k.key}`} gap={2} flexShrink={0} height={1}>
          <Box width={keyWidth} flexShrink={0}><Text color={t.ui.selected} bold wrap="truncate">{k.key}</Text></Box>
          <Box width={Math.max(4, width - keyWidth - 2)} flexShrink={0}><Text color={t.ui.muted} wrap="truncate">{k.label}</Text></Box>
        </Box>
      )))
  }
  const windowOf = (rows) => rows.slice(start, start + shownRows)
  const narrowRows = [...contextKeys, { heading: 'Global (any view)' }, ...globalKeys]
  const scrollKeys = `${firstActionKey('cursor.down', 'j', _config.toml)}/${firstActionKey('cursor.up', 'k', _config.toml)} scroll${innerWidth >= 60 ? '   PgUp/PgDn page   gg/G top/bottom' : '   PgUp/PgDn   gg/G'}`
  const position = `${start + 1}-${Math.min(rowsTotal, start + shownRows)} of ${rowsTotal}`

  return (
    <Box flexDirection="column" paddingX={compactPad ? 1 : 2} paddingY={compactPad ? 0 : 1} borderStyle="round" borderColor={t.ui.selected}
         width={outerWidth} height={boxHeight} overflow="hidden">
      {/* ── Header ── */}
      <Box marginBottom={compactPad ? 0 : 1} justifyContent="space-between" flexShrink={0}>
        <Box gap={1} flexShrink={1} overflow="hidden">
          <Text color={t.ui.selected} bold wrap="truncate">⌨  Keyboard Reference</Text>
          {outerWidth >= 84 && <Text color={t.ui.dim} wrap="truncate">— {contextLabel}</Text>}
        </Box>
        {outerWidth >= 44 && <Text color={t.ui.dim} wrap="truncate">{outerWidth >= 70 ? closeAll : hintLine([['dialog.cancel', 'close']], _config.toml)}</Text>}
      </Box>

      <Box flexDirection="row" gap={gap} flexShrink={0}>
        {/* The current view's keys first */}
        <Box flexDirection="column" width={contextWidth} flexShrink={0}>
          <Box marginBottom={0} flexShrink={0} borderStyle="single" borderTop={false} borderLeft={false} borderRight={false} borderBottom={true} borderColor={t.ui.dim}>
            <Text color={t.ui.muted} bold wrap="truncate">{contextLabel}</Text>
          </Box>
          <Box flexDirection="column" marginTop={compactPad ? 0 : 1} flexShrink={0}>
            {wide
              ? (contextKeys.length > 0 ? renderRows(windowOf(contextKeys), contextWidth) : <Text color={t.ui.dim}>No specific keys</Text>)
              : renderRows(windowOf(narrowRows), contextWidth)}
          </Box>
        </Box>

        {/* Global keys: their own column when there is room, else after the view's keys above */}
        {wide && (
          <Box flexDirection="column" width={globalWidth} flexShrink={0}>
            <Box marginBottom={0} flexShrink={0} borderStyle="single" borderTop={false} borderLeft={false} borderRight={false} borderBottom={true} borderColor={t.ui.dim}>
              <Text color={t.ui.muted} bold wrap="truncate">Global (any view)</Text>
            </Box>
            <Box flexDirection="column" marginTop={compactPad ? 0 : 1} flexShrink={0}>
              {renderRows(windowOf(globalKeys), globalWidth)}
            </Box>
          </Box>
        )}
      </Box>

      {/* ── Scroll position, only when the list is longer than the overlay ── */}
      {!fits && (
        <Box height={1} flexShrink={0} justifyContent="space-between" overflow="hidden">
          <Box flexShrink={1} overflow="hidden"><Text color={t.ui.dim} wrap="truncate">{scrollKeys}</Text></Box>
          <Box flexShrink={0} marginLeft={1}><Text color={t.ui.muted}>{position}</Text></Box>
        </Box>
      )}

      {/* ── Config + docs hint ── */}
      <Box marginTop={compactPad ? 0 : 1} flexDirection="column" paddingTop={compactPad ? 0 : 1} flexShrink={0} borderStyle="single" borderBottom={false} borderLeft={false} borderRight={false} borderColor={t.ui.border}>
        <Box gap={1} overflow="hidden" height={1}>
          <Text color={t.ui.dim}>Config:</Text>
          <Text color={t.ui.selected} wrap="truncate">~/.config/lazyhub/lazyhub.toml</Text>
          {wide && <Box flexGrow={1} />}
          {wide && <Text color={t.ui.dim}>Docs:</Text>}
          {wide && <Text color={t.ui.selected}>https://saketh-kowtha.github.io/lazyhub</Text>}
        </Box>
      </Box>
    </Box>
  )
}

// ─── PR summary panel (right side) ───────────────────────────────────────────

// ─── Pane header ──────────────────────────────────────────────────────────────
// One row inside the pane's own box: no rule under it (#566), the box already frames the pane.

export function PaneHeader({ pane, count, loading, error, isStale }) {
  const { t } = useTheme()
  return (
    <Box paddingX={1} paddingY={0} gap={1} flexShrink={0} height={1} overflow="hidden">
      <Text color={t.ui.selected} bold wrap="truncate">{PANE_ICONS[pane] || '✦'}  {PANE_LABELS[pane] || pane}</Text>
      {count != null && !loading && <Text color={t.ui.dim}>{count}</Text>}
      {isStale && <Text color={t.ui.muted} wrap="truncate">⟳ refreshing</Text>}
      {loading && <Text color={t.ui.muted} wrap="truncate">loading…</Text>}
      {error   && (
        <>
          <Box flexShrink={1} overflow="hidden"><Text color={t.ci.fail} wrap="truncate-end">⚠  {error?.message || 'fetch error'}</Text></Box>
          <Text color={t.ci.fail} wrap="truncate">· r retry</Text>
        </>
      )}
    </Box>
  )
}
