// @ts-nocheck
/**
 * features/queue/row-views.jsx - "Why is CI red?" opened straight from a review queue row (#177).
 * Mockup: docs/mockups/review-queue-row-keys-and-signals.md.
 *
 * PR detail hands WhyRed the checks it already loaded; from the queue there is no detail, so this
 * reads the same checks (`getPRChecks`, through useGh and its cache) and orders them as the detail
 * does. Read-only: no diff key is offered (the queue is a read-only review context), and Esc
 * returns to the queue.
 */
import React, { useMemo } from 'react'
import { Box, Text } from 'ink'
import { useTheme } from '../../theme.js'
import { useKeyScope } from '../../keyscope.js'
import { useInput } from '../../hooks/useSafeInput.js'
import { useGh } from '../../hooks/useGh.js'
import { getPRChecks } from '../../executor.js'
import { hintLine, matchesAction } from '../../config/actions.js'
import { sanitizeRaw } from '../../utils.js'
import { WhyRed } from '../prs/WhyRed.jsx'
import { sortChecks } from '../prs/detail/Checks.jsx'

/**
 * @param {object} props
 * @param {string} props.repo owner/name of the row
 * @param {number} props.prNumber
 * @param {string} [props.baseBranch] base branch the queue read for the row
 * @param {() => void} props.onClose back to the queue
 */
export function QueueWhyRed({ repo, prNumber, baseBranch = '', onClose }) {
  const { data, loading, error } = useGh(getPRChecks, [repo, prNumber], { ttl: 30_000 })
  const checks = useMemo(() => sortChecks(Array.isArray(data) ? data : [], null), [data])
  if (Array.isArray(data) && checks.length > 0) {
    return <WhyRed repo={repo} prNumber={prNumber} baseBranch={baseBranch} checks={checks} onClose={onClose} />
  }
  let message = 'Loading the checks…'
  if (error) message = `✗ Could not read the checks: ${sanitizeRaw(error.message || String(error))}`
  else if (!loading && Array.isArray(data)) message = 'No CI checks for this PR'
  return <WhyRedPending prNumber={prNumber} message={message} failed={Boolean(error)} onClose={onClose} />
}

/** While the checks load, or when there are none: owns Esc so it returns to the queue. */
function WhyRedPending({ prNumber, message, failed, onClose }) {
  const { t } = useTheme()
  useKeyScope('dialog')
  useInput((input, key) => {
    if (matchesAction('dialog.cancel', input, key)) onClose()
  })
  return (
    <Box flexDirection="column" height="100%">
      <Box borderStyle="single" borderColor={t.ui.border} paddingX={1}>
        <Text color={t.ui.selected} bold wrap="truncate">{`Why is CI red? #${Number(prNumber)}`}</Text>
      </Box>
      <Box flexGrow={1} paddingX={1}>
        <Text color={failed ? t.ci.fail : t.ui.muted} wrap="truncate">{message}</Text>
      </Box>
      <Box borderStyle="single" borderColor={t.ui.border} paddingX={1}>
        <Text color={t.ui.dim} wrap="truncate">{hintLine([['dialog.cancel', 'back']])}</Text>
      </Box>
    </Box>
  )
}
