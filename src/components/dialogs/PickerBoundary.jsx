/**
 * src/components/dialogs/PickerBoundary.jsx — one loading / failure shell for every picker (R8, #486).
 *
 * The PR and issue label, assignee and reviewer pickers used to carry their own copy of this
 * shell. It is the picker form of QueryBoundary:
 *  - while the options load and none are known, the picker's frame shows at once with a loading
 *    line, and Esc closes it (#443);
 *  - a failure with no options to show says why (`classifyGhFailure`, plus the first line of gh's
 *    own message) and `r` retries; it is never drawn as an empty list (#444);
 *  - otherwise the picker itself renders (`children(options)`), stale options included.
 *
 * `PickerStatus` is the frame alone (title, body, registry-derived footer, a dialog claim), also
 * used for the "Updating #n…" line while a picker saves.
 */

import React from 'react'
import { Box, Text } from 'ink'
import { useInput } from '../../hooks/useSafeInput.js'
import { classifyGhFailure } from '../../executor.js'
import { FailureNotice } from '../FailureNotice.jsx'
import { useKeyScope } from '../../keyscope.js'
import { hintLine, matchesAction } from '../../config/actions.js'
import { useTheme } from '../../theme.js'
import { sanitize } from '../../utils.js'

/**
 * @param {object} props
 * @param {string} [props.title]
 * @param {React.ReactNode} [props.children]
 * @param {() => void} props.onCancel
 * @param {(() => void) | undefined} [props.onRetry]
 * @param {number} [props.padding]
 */
export function PickerStatus({ title = '', children = null, onCancel, onRetry = undefined, padding = 0 }) {
  const { t } = useTheme()
  useKeyScope('dialog')
  useInput((input, key) => {
    if (matchesAction('dialog.cancel', input, key)) { onCancel(); return }
    if (onRetry && matchesAction('list.refresh', input, key)) onRetry()
  })
  return (
    <Box flexDirection="column" paddingX={padding}>
      {title ? <Text color={t.ui.selected} bold>{title}</Text> : null}
      {children}
      <Text color={t.ui.dim}>{`${onRetry ? `${hintLine([['list.refresh', 'retry']])}  ` : ''}${hintLine([['dialog.cancel', 'close']])}`}</Text>
    </Box>
  )
}

/** The first non-blank line of a gh error, cleaned and bounded: it says why (e.g. a 403 needs push access). */
export function failureReason(error) {
  return sanitize(String(error?.message || '').split('\n').find(line => line.trim()) || '').slice(0, 100)
}

/**
 * @param {object} props
 * @param {{ data: any, loading?: boolean, isLoading?: boolean, error: any, refetch: () => void }} props.query
 * @param {string} [props.title]
 * @param {string} props.loadingText
 * @param {() => void} props.onCancel
 * @param {number} [props.padding]
 * @param {(options: any[]) => React.ReactNode} props.children
 */
export function PickerBoundary({ query, title = '', loadingText, onCancel, padding = 0, children }) {
  return pickerShell(query, { title, loadingText, onCancel, padding }) ?? <>{children(Array.isArray(query.data) ? query.data : [])}</>
}

/**
 * The shell a picker shows instead of its list, or null when the list should render. For a
 * picker component that computes its rows inline: `const shell = pickerShell(q, opts); if (shell) return shell`.
 * @param {{ data: any, loading?: boolean, isLoading?: boolean, error: any, refetch: () => void }} query
 * @param {{ title?: string, loadingText: string, onCancel: () => void, padding?: number }} opts
 * @returns {React.ReactElement | null}
 */
export function pickerShell(query, { title = '', loadingText, onCancel, padding = 0 }) {
  const { data, error, refetch } = query
  const loading = query.isLoading ?? query.loading
  const hasOptions = Array.isArray(data) && data.length > 0
  // One PickerStatus element in both shells, so a load that fails keeps the same dialog claim.
  if (loading && !hasOptions) return <PickerStatus title={title} onCancel={onCancel} padding={padding}><MutedLine text={loadingText} /></PickerStatus>
  if (error && !hasOptions) {
    return (
      <PickerStatus title={title} onCancel={onCancel} onRetry={refetch} padding={padding}>
        <FailureNotice failure={classifyGhFailure(error)} />
        <ReasonLine error={error} />
      </PickerStatus>
    )
  }
  return null
}

/** @param {{ text: string }} props */
export function MutedLine({ text }) {
  const { t } = useTheme()
  return <Text color={t.ui.muted}>{text}</Text>
}

function ReasonLine({ error }) {
  const { t } = useTheme()
  const reason = failureReason(error)
  return reason ? <Text color={t.ui.dim}>{`  ${reason}`}</Text> : null
}
