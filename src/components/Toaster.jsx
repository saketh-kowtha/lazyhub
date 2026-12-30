/**
 * Toaster.jsx — transient notification stack, max 3, bottom-right.
 * Variants: success (2.5s), info (3s), warning (4s), error (sticky).
 * Usage: call useToast() hook to get { toast } function.
 *   toast({ message, variant: 'success'|'info'|'warning'|'error' })
 */

import React, { useContext, useCallback } from 'react'
import { Box, Text, useStdout } from 'ink'
import { useTheme } from '../theme.js'
import { AppContext } from '../context.js'
import { sanitizeRaw, displayWidth } from '../utils.js'

const VARIANT_GLYPH = {
  success: '✓',
  info:    'ℹ',
  warning: '⚠',
  error:   '✗',
}

const MAX_TOAST_LINES = 12

/**
 * The message with `code` spans drawn as styled text (no backticks).
 * @param {{text: string, accent: string}} props message and the colour of a code span
 */
function MessageText({ text, accent }) {
  const parts = text.split(/`([^`]+)`/)
  return parts.map((part, i) => (i % 2 === 1
    ? <React.Fragment key={i}><Text bold color={accent}>{part}</Text></React.Fragment>
    : <React.Fragment key={i}>{part}</React.Fragment>))
}

function variantColor(variant, t) {
  switch (variant) {
    case 'success': return t.ci.pass
    case 'info':    return t.ui.selected
    case 'warning': return t.ci.pending
    case 'error':   return t.ci.fail
    default:        return t.ui.muted
  }
}

export function Toaster({ toasts = [] }) {
  const { t } = useTheme()
  const { stdout } = useStdout()
  if (toasts.length === 0) return null
  const maxWidth = Math.max(10, (stdout?.columns || 80) - 4)

  return (
    <Box flexDirection="column" alignItems="flex-end" maxWidth={maxWidth}>
      {toasts.slice(-3).map(toast => {
        const clr   = variantColor(toast.variant, t)
        const glyph = VARIANT_GLYPH[toast.variant] || 'ℹ'
        const message = sanitizeRaw(toast.message)
        // The opaque fill is exactly as wide as the toast, so it never blanks the frame border beside it.
        const text = message.replace(/`/g, '') + (toast.variant === 'error' ? ' (any key)' : '')
        const natural = Math.max(...text.split('\n').map(displayWidth)) + displayWidth(`${glyph} `) + 4
        const fill = ' '.repeat(Math.min(maxWidth, natural))
        return (
          <Box key={toast.id} maxWidth={maxWidth}>
            {/* Ink writes only the cells a Text occupies: an opaque fill, painted before the border box, keeps the
                screen behind from showing through. */}
            <Box position="absolute" width="100%" height="100%" overflow="hidden">
              <Text>{Array(MAX_TOAST_LINES).fill(fill).join('\n')}</Text>
            </Box>
            <Box borderStyle="single" borderColor={clr} paddingX={1} flexShrink={1}>
              <Box flexShrink={0}><Text color={clr} bold>{glyph} </Text></Box>
              {/* The message sits in its own shrinkable box: Yoga then measures the wrapped height at the final
                  width, so a multi-line toast gets a tall enough border instead of text over its bottom edge. */}
              <Box flexShrink={1} flexDirection="column">
                <Text color={t.ui.muted}>
                  <MessageText text={message} accent={t.ui.selected} />
                  {toast.variant === 'error' && <Text color={t.ui.dim}> (any key)</Text>}
                </Text>
              </Box>
            </Box>
          </Box>
        )
      })}
    </Box>
  )
}

// Hook for consuming toasts from context
export function useToast() {
  const ctx = useContext(AppContext)
  const toast = useCallback((opts) => {
    if (ctx.addToast) ctx.addToast(opts)
  }, [ctx])
  return { toast }
}
