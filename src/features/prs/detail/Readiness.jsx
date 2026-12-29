/**
 * PR detail merge readiness (#838): one header line, "Ready to merge" or "Blocked by: ...",
 * and the full blocker list on `w`. The data loads through useGh, so it is cached and the first
 * frame of the view never waits on it: nothing shows until it arrives.
 */
import React from 'react'
import { Box, Text } from 'ink'
import { useTheme } from '../../../theme.js'
import { useGh } from '../../../hooks/useGh.js'
import { mergeReadiness } from '../../../review-tools/merge-readiness.js'
import { sanitize } from '../../../utils.js'

const HARD = new Set(['conflict', 'check_failing', 'changes_requested', 'not_open'])
const SHOWN = 2

/**
 * One terminal row: the tail is cut, never wrapped (#464).
 * @param {{children: React.ReactNode}} props
 */
function Line({ children }) {
  return <Box height={1} overflow="hidden"><Text wrap="truncate">{children}</Text></Box>
}

/** @param {{pr: {number: number, state?: string}, repo: string, expanded?: boolean}} props */
export function MergeReadinessLine({ pr, repo, expanded = false }) {
  const { t } = useTheme()
  const enabled = Boolean(repo) && pr.state === 'OPEN'
  const { data, error } = useGh(mergeReadiness, [repo, pr.number], { enabled })
  if (!enabled) return null
  if (error && !data) return <Line><Text color={t.ui.dim}>merge status unavailable</Text></Line>
  if (!data || typeof data.ready !== 'boolean' || !Array.isArray(data.blockers)) return null
  if (data.ready) return <Line><Text color={t.ci.pass}>✓ Ready to merge</Text></Line>
  const blockers = data.blockers
  if (!blockers.length) return null
  const color = blockers.some(b => HARD.has(b.kind)) ? t.ci.fail : t.ci.pending
  if (expanded) {
    return (
      <Box flexDirection="column">
        <Line><Text color={color}>✗ Blocked by {blockers.length}</Text><Text color={t.ui.dim}> (w to fold)</Text></Line>
        {blockers.map((b, i) => (
          <Box key={i} flexDirection="column">
            <Line><Text color={t.ui.muted}>  • {sanitize(b.summary)}</Text></Line>
            {b.detail ? <Line><Text color={t.ui.dim}>      {sanitize(b.detail)}</Text></Line> : null}
          </Box>
        ))}
      </Box>
    )
  }
  const extra = blockers.length - SHOWN
  return (
    <Line>
      <Text color={color}>✗ Blocked by: </Text>
      <Text color={t.ui.muted}>{blockers.slice(0, SHOWN).map(b => sanitize(b.summary)).join(' · ')}</Text>
      {extra > 0 ? <Text color={color}> +{extra}</Text> : null}
      <Text color={t.ui.dim}>  w</Text>
    </Line>
  )
}
