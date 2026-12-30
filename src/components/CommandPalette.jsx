/**
 * CommandPalette.jsx — fuzzy command palette overlay.
 *
 * Triggered by `:` or `<space><space>` from app.jsx.
 * Fuzzy-searches every action available for the current view context.
 *
 * Props:
 *   context   { pane, view, selectedItem, repo, themeName }
 *   onClose   ()
 *   onNavigate  ({ pane, view, itemNumber, filter })
 *   onTheme   (themeName)
 *   onQuit    ()
 *   themes    string[]
 */

import React, { useState, useMemo, useCallback } from 'react'
import { Box, Text, useStdout } from 'ink'
import { useInput } from '../hooks/useSafeInput.js'
import { useTheme }   from '../theme.js'
import { useKeyScope } from '../keyscope.js'
import { sanitizeRaw } from '../utils.js'
import { hintLine, matchesAction } from '../config/actions.js'
import { argsFor, buildActions, completionFor, confirmationFor, filterActions, recordActionUse, resolveContext } from '../ui/actions.js'
import { ConfirmDialog } from './dialogs/ConfirmDialog.jsx'

// ─── Component ────────────────────────────────────────────────────────────────

/**
 * @param {object} props
 * @param {{ pane: string, view: string, selectedItem: object|null, repo: string, themeName?: string }} props.context
 * @param {() => void} props.onClose
 * @param {(opts: object) => void} props.onNavigate
 * @param {(name: string) => void} props.onTheme
 * @param {() => void} [props.onQuit]
 * @param {string[]} props.themes
 */
export function CommandPalette({ context, onClose, onNavigate, onTheme, onQuit, themes }) {
  useKeyScope('dialog')
  const { t } = useTheme()
  const rows = useStdout().stdout?.rows || 24
  const [query, setQuery]   = useState('')
  const [cursor, setCursor] = useState(0)
  const [status, setStatus] = useState(null)
  const [pending, setPending] = useState(null) // { action, argsText, confirmation } awaiting yes/no

  const { pane, view = 'list', selectedItem, repo, themeName } = context || {}
  const activeContext = useMemo(() => resolveContext(pane, view), [pane, view])

  // Build the full action list once (callbacks are stable via onClose/onNavigate refs)
  const allActions = useMemo(() => buildActions({
    onNavigate: onNavigate || (() => {}),
    onTheme:    onTheme    || (() => {}),
    onClose:    onClose    || (() => {}),
    onQuit:     onQuit     || (() => {}),
    themes:     themes     || [],
  }), [onNavigate, onTheme, onClose, onQuit, themes]) // eslint-disable-line react-hooks/exhaustive-deps

  // Resolve the leading "#<n>" shorthand before fuzzy scoring
  // e.g. "pr 42" → navigate to PR #42; "issue 17" → issue #17
  const handleNumberShorthand = useCallback((q) => {
    const prMatch    = q.match(/^(?:pr\s+|#)(\d+)$/)
    const issueMatch = q.match(/^(?:issue\s+|i\s*)(\d+)$/)
    if (prMatch)    { onNavigate?.({ pane: 'prs',    view: 'detail', itemNumber: parseInt(prMatch[1],    10) }); onClose(); return true }
    if (issueMatch) { onNavigate?.({ pane: 'issues', view: 'detail', itemNumber: parseInt(issueMatch[1], 10) }); onClose(); return true }
    return false
  }, [onNavigate, onClose])

  const filtered = useMemo(() => {
    return filterActions(allActions, query, activeContext, Infinity, context)
  }, [allActions, query, activeContext, context])

  // Keep cursor in bounds when filtered list changes length
  const clampedCursor = Math.min(cursor, Math.max(0, filtered.length - 1))

  const runAction = (action, argsText, confirmed) => {
    recordActionUse(action.id)
    try {
      const result = action.run({ ...context, themeName, _args: argsText, _confirmed: confirmed })
      if (result && typeof result.then === 'function') {
        setStatus('Running…')
        result
          .then(() => { setStatus('✓ Done'); setTimeout(onClose, 600) })
          .catch(err => { setStatus(`✗ ${err.message ?? String(err)}`); setTimeout(onClose, 2500) })
      }
      // If run() already called onClose() (most navigation actions do), we're done.
      // If not (e.g. async exec actions), the status line will close us.
    } catch (err) {
      setStatus(`✗ ${err.message ?? String(err)}`)
      setTimeout(onClose, 2500)
    }
  }

  useInput((raw, key) => {
    if (matchesAction('dialog.cancel', raw, key)) { onClose(); return }

    if (matchesAction('palette.up', raw, key)) {
      setCursor(c => Math.max(0, c - 1))
      return
    }
    if (matchesAction('palette.down', raw, key)) {
      setCursor(c => Math.min(filtered.length - 1, c + 1))
      return
    }

    if (matchesAction('palette.complete', raw, key)) {
      // Autocomplete: fill query with selected action label
      if (filtered[clampedCursor]) {
        setQuery(completionFor(filtered[clampedCursor]))
        setCursor(0)
      }
      return
    }

    if (matchesAction('dialog.confirm', raw, key)) {
      // Number shorthand — fast path
      if (handleNumberShorthand(query.trim())) return

      const action = filtered[clampedCursor]
      if (!action) return

      // Pass any trailing text after the action label as _args (the number of a "Go to" action)
      const argsText = argsFor(action, query)
      if (action.numberArg && !argsText) { setStatus('✗ Type a number after the action'); return }

      // Write actions ask first, whichever way they were reached (see confirmationFor).
      const confirmation = confirmationFor(action, context)
      if (confirmation) { setPending({ action, argsText, confirmation }); return }
      runAction(action, argsText, false)
      return
    }

    if (key.backspace || key.delete) {
      setQuery(s => s.slice(0, -1))
      setStatus(null)
      setCursor(0)
      return
    }

    if (raw && !key.ctrl && !key.meta) {
      setQuery(s => s + raw)
      setStatus(null)
      setCursor(0)
    }
  }, { isActive: !pending })

  if (pending) {
    return (
      <ConfirmDialog
        message={pending.confirmation.message}
        destructive={pending.confirmation.destructive}
        onConfirm={() => { const p = pending; setPending(null); runAction(p.action, p.argsText, true) }}
        onCancel={() => { setPending(null); onClose() }}
      />
    )
  }

  // Every match is reachable: the list is a window that follows the cursor, and its divider says where it is.
  const MAX_VISIBLE = Math.max(4, Math.min(12, rows - 14))
  const windowStart = Math.min(Math.max(0, clampedCursor - Math.floor(MAX_VISIBLE / 2)), Math.max(0, filtered.length - MAX_VISIBLE))
  const displayedActions = filtered.slice(windowStart, windowStart + MAX_VISIBLE)
  const rule = filtered.length > MAX_VISIBLE ? `── ${windowStart + 1}-${windowStart + displayedActions.length} of ${filtered.length} ` : ''
  return (
    <Box flexDirection="column" borderStyle="round" borderColor={t.ui.selected} paddingX={1} paddingY={0}>
      {/* ── Header + query input ── */}
      <Box gap={1} paddingY={0}>
        <Text color={t.ui.selected} bold>▶</Text>
        <Text color={t.ui.selected}>{query || ''}</Text>
        <Text color={t.ui.muted}>▍</Text>
        {status && (
          <Text color={status.startsWith('✓') ? t.ci.pass : t.ci.fail}>{sanitizeRaw(status)}</Text>
        )}
        {!status && (
          <Text color={t.ui.dim}>{activeContext}</Text>
        )}
      </Box>

      {/* ── Divider ── */}
      <Box><Text color={t.ui.dim}>{rule}{'─'.repeat(Math.max(4, 46 - rule.length))}</Text></Box>

      {/* ── Filtered action list ── */}
      {displayedActions.length === 0 ? (
        <Box paddingLeft={2}><Text color={t.ui.dim}>No matching actions</Text></Box>
      ) : (
        displayedActions.map((action, i) => {
          const isCursor = windowStart + i === clampedCursor
          return (
            <Box key={action.id} gap={1}>
              <Text color={isCursor ? t.ui.selected : t.ui.dim}>{isCursor ? '▶' : ' '}</Text>
              <Box width={40}>
                <Text
                  color={isCursor ? t.ui.selected : t.ui.muted}
                  bold={isCursor}
                  wrap="truncate"
                >
                  {action.label}
                </Text>
              </Box>
              <Box width={9}>
                <Text color={t.ui.selected} wrap="truncate">{action.keys?.[0] || ''}</Text>
              </Box>
              {action.hint && (
                <Text color={t.ui.dim} wrap="truncate">
                  {action.hint}
                </Text>
              )}
            </Box>
          )
        })
      )}

      {/* ── Footer hint ── */}
      <Box marginTop={0} paddingTop={0}>
        <Text color={t.ui.dim} wrap="truncate">{hintLine([['palette.up', 'up'], ['palette.down', 'down'], 'palette.complete', ['dialog.confirm', 'run'], ['dialog.cancel', 'close']])}</Text>
      </Box>
    </Box>
  )
}
