/**
 * ConfirmDialog.jsx — confirmation dialog primitive.
 * Props: message, destructive (bool), onConfirm(), onCancel(), requireText? (string to type)
 */

import React, { useState } from 'react'
import { Box, Text } from 'ink'
import { useInput } from '../../hooks/useSafeInput.js'
import { useTheme } from '../../theme.js'
import { useKeyScope } from '../../keyscope.js'
import { effectiveHintKey, hintLine, matchesAction } from '../../config/actions.js'
import { sanitizeLog } from '../../utils.js'

export function ConfirmDialog({ message, destructive = false, onConfirm, onCancel, requireText = null }) {
  useKeyScope('dialog')
  const { t } = useTheme()
  const [cursor, setCursor] = useState(1) // 0 = Yes, 1 = No (default No for safety)
  const [typed, setTyped] = useState('')

  const borderColor = destructive ? t.ci.fail : t.ui.selected
  const yesColor = destructive ? t.ci.fail : t.ui.selected
  const canConfirm = !requireText || typed === requireText

  useInput((input, key) => {
    if (matchesAction('dialog.cancel', input, key)) { onCancel(); return }
    if (key.leftArrow) { setCursor(0); return }
    if (key.rightArrow) { setCursor(1); return }
    if (key.upArrow) { setCursor(0); return }
    if (key.downArrow) { setCursor(1); return }
    // Only use j/k for selection when no text-typing mode — otherwise branch
    // names / confirm strings containing j or k would be unreachable.
    if (!requireText && matchesAction('dialog.up', input, key)) { setCursor(0); return }
    if (!requireText && matchesAction('dialog.down', input, key)) { setCursor(1); return }
    // `y` / `n` answer directly (never while typing a confirmation string)
    if (!requireText && matchesAction('dialog.yes', input, key)) { onConfirm(); return }
    if (!requireText && matchesAction('dialog.no', input, key)) { onCancel(); return }
    if (matchesAction('dialog.confirm', input, key)) {
      if (cursor === 0 && canConfirm) {
        onConfirm()
      } else {
        onCancel()
      }
      return
    }
    if (requireText) {
      if (key.backspace || key.delete) {
        setTyped(t => t.slice(0, -1))
        return
      }
      if (input && !key.ctrl && !key.meta) {
        setTyped(t => t + input)
      }
    }
  })

  return (
    <Box flexDirection="column" borderStyle="round" borderColor={borderColor} paddingX={1}>
      <Box marginBottom={1}>
        <Text color={destructive ? t.ci.fail : t.ui.selected} bold>
          {destructive ? '⚠ ' : 'ℹ '}
          {sanitizeLog(message)}
        </Text>
      </Box>
      {requireText && (
        <Box marginBottom={1} flexDirection="column">
          <Text color={t.ui.muted}>Type <Text bold color={t.ui.selected}>{requireText}</Text> to confirm:</Text>
          <Box>
            <Text color={canConfirm ? t.ci.pass : t.ci.fail}>{typed}</Text>
            <Text color={t.ui.dim}>█</Text>
          </Box>
        </Box>
      )}
      <Box gap={4}>
        <Box>
          <Text color={cursor === 0 ? yesColor : t.ui.muted} bold={cursor === 0}>
            {cursor === 0 ? '▶ ' : '  '}
          </Text>
          <Text
            color={cursor === 0 ? yesColor : t.ui.muted}
            bold={cursor === 0}
          >
            Yes
          </Text>
          {requireText && !canConfirm && cursor === 0 && (
            <Text color={t.ui.dim}> (type to confirm)</Text>
          )}
        </Box>
        <Box>
          <Text color={cursor === 1 ? t.ci.pass : t.ui.muted} bold={cursor === 1}>
            {cursor === 1 ? '▶ ' : '  '}
          </Text>
          <Text color={cursor === 1 ? t.ci.pass : t.ui.muted} bold={cursor === 1}>
            No
          </Text>
        </Box>
      </Box>
      <Box marginTop={1}>
        <Text color={t.ui.dim}>
          {requireText
            ? `Type ${requireText}, then ←, then ${effectiveHintKey('dialog.confirm') ?? 'Enter'}  ${hintLine(['dialog.cancel'])}`
            : `[←→ / ${effectiveHintKey('dialog.down') ?? 'j/k'}] choose  ${hintLine(['dialog.confirm', 'dialog.cancel'])}`}
        </Text>
      </Box>
    </Box>
  )
}
