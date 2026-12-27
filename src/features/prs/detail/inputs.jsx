/**
 * src/features/prs/detail/inputs.jsx — the PR detail's two text boxes (R9 #487).
 *
 * Each is the shared `TextInput`, which claims the `input` scope while focused (#689): typed keys
 * never reach the detail's handler or the globals, and Ctrl+A is start of line (#485, decided
 * 2026-12-27). Each box owns its own Esc, so the detail's handler needs no `if (dialog) return`.
 * Hints come from the registry (`hintLine`).
 */

import React from 'react'
import { Box, Text } from 'ink'
import { useInput } from '../../../hooks/useSafeInput.js'
import { hintLine, matchesAction } from '../../../config/actions.js'
import { useTheme } from '../../../theme.js'
import { sanitizePath, sanitizeRaw, TextInput } from '../../../utils.js'

/**
 * The `/` body filter: a text box while typing, the kept filter text otherwise.
 * @param {{ text: string, typing: boolean, onChange: (v: string) => void, onAccept: () => void, onCancel: () => void }} props
 */
export function DetailSearchBar({ text, typing, onChange, onAccept, onCancel }) {
  const { t } = useTheme()
  useInput((input, key) => { if (matchesAction('dialog.cancel', input, key)) onCancel() }, { isActive: typing })
  return (
    <Box paddingX={1} gap={1}>
      <Text color={t.ui.dim}>/</Text>
      {typing
        ? <TextInput value={text} onChange={onChange} focus={true} onEnter={onAccept} />
        : <Text color={t.ui.selected}>{sanitizeRaw(text)}</Text>}
      <Text color={t.ui.dim}>
        {typing
          ? hintLine([['dialog.confirm', 'apply'], 'dialog.cancel'])
          : hintLine([['list.search', 'edit'], ['app.back', 'clear filter']])}
      </Text>
    </Box>
  )
}

/**
 * Change the base branch: a text box, Enter submits, Esc closes.
 * @param {{ current: string, value: string, onChange: (v: string) => void, onSubmit: () => void, onCancel: () => void }} props
 */
export function BaseBranchDialog({ current, value, onChange, onSubmit, onCancel }) {
  const { t } = useTheme()
  useInput((input, key) => { if (matchesAction('dialog.cancel', input, key)) onCancel() })
  return (
    <Box flexDirection="column" flexGrow={1} paddingX={2} paddingY={1}>
      <Text color={t.ui.selected} bold>Change base branch</Text>
      <Text color={t.ui.dim}>Current: {sanitizePath(current)}</Text>
      <Box marginTop={1} gap={1}>
        <Text color={t.ui.muted}>New base: </Text>
        <TextInput value={value} onChange={onChange} placeholder={sanitizePath(current)} focus={true} onEnter={onSubmit} />
      </Box>
      <Box marginTop={1}>
        <Text color={t.ui.dim}>{hintLine(['dialog.confirm', 'dialog.cancel'])}</Text>
      </Box>
    </Box>
  )
}
