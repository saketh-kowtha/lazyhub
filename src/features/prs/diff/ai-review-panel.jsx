/**
 * src/features/prs/diff/ai-review-panel.jsx - the AI review loading line and error panel (#900 T2).
 * Text and heights come from ai-review-panel.js; the keys are handled in ai-review-run.js.
 */
import React, { useState } from 'react'
import { Box, Text } from 'ink'
import { useTheme } from '../../../theme.js'
import { useCoveredInterval } from '../../../shell/covered.js'
import { firstActionKey } from '../../../config/actions.js'
import { inkSafe } from '../../../utils-core.js'
import { loadingLine, errorPanel } from './ai-review-panel.js'

/** Border (2) plus the horizontal padding (2) and the margin (2) around a panel. */
export const PANEL_CHROME_COLS = 6

/**
 * The key shown for each panel action.
 * @returns {{cancel: string, settings: string, use: (i: number) => string}}
 */
export function reviewPanelKeys() {
  return {
    cancel: firstActionKey('dialog.cancel', 'Esc'),
    settings: firstActionKey('ai-review.settings', ','),
    use: i => String(i + 1),
  }
}

/**
 * One row, 3 high: the provider, the seconds so far and the cancel key.
 * @param {object} props
 * @param {string|null} props.providerName
 * @param {number} props.startedAt epoch ms
 */
export function AIReviewLoading({ providerName, startedAt }) {
  const { t } = useTheme()
  const [now, setNow] = useState(() => Date.now())
  useCoveredInterval(() => setNow(Date.now()), 1000, 'ai-review-elapsed')
  return (
    <Box borderStyle="round" borderColor={t.ui.selected} paddingX={1} marginX={1}>
      <Text color={t.ui.muted} wrap="truncate-end">{inkSafe(loadingLine(providerName, (now - startedAt) / 1000, firstActionKey('dialog.cancel', 'Esc')))}</Text>
    </Box>
  )
}

/**
 * The panel that stays until it is closed.
 * @param {object} props
 * @param {object} props.error what useAIReviewRun stores
 * @param {number} props.columns terminal width
 */
export function AIReviewError({ error, columns }) {
  const { t } = useTheme()
  const panel = errorPanel(error, Math.max(20, columns - PANEL_CHROME_COLS), reviewPanelKeys())
  const tone = { fg: t.ui.fg, muted: t.ui.muted, ok: t.ci.pass, bad: t.ci.fail, warn: t.ci.pending }
  return (
    <Box flexDirection="column" borderStyle="round" borderColor={t.ci.fail} paddingX={1} marginX={1}>
      <Text bold color={t.ci.fail}>{inkSafe(panel.title)}</Text>
      {panel.rows.map((r, i) => <Box key={i}><Text color={tone[r.tone]}>{inkSafe(r.text)}</Text></Box>)}
    </Box>
  )
}

/**
 * Rows the error panel takes at this width (for the diff body's budget).
 * @param {object} error
 * @param {number} columns
 * @returns {number}
 */
export function errorPanelRows(error, columns) {
  return errorPanel(error, Math.max(20, columns - PANEL_CHROME_COLS), reviewPanelKeys()).height
}
