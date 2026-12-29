/**
 * PR detail merge readiness (#838): one header line, "Ready to merge" or "Blocked by: ...",
 * and the full blocker list on `w`. The line is derived from what the detail already read (no gh
 * call of its own, so opening the view costs nothing extra and the first frame never waits). `w`
 * reads the complete answer once (every check page, the merge queue) through useGh.
 */
import React, { useMemo } from 'react'
import { Box, Text } from 'ink'
import { useTheme } from '../../../theme.js'
import { useGh } from '../../../hooks/useGh.js'
import { mergeReadiness, assessDetailReadiness } from '../../../review-tools/merge-readiness.js'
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

/** @param {{pr: any, repo: string, protection?: any, expanded?: boolean}} props */
export function MergeReadinessLine({ pr, repo, protection, expanded = false }) {
  const { t } = useTheme()
  const open = pr.state === 'OPEN'
  const detail = useMemo(() => {
    // Seeded rows and old cache entries lack these fields; protection is undefined while it loads.
    if (!open || protection === undefined || !Array.isArray(pr.statusCheckRollup) || !Array.isArray(pr.latestReviews)) return null
    return assessDetailReadiness(pr, protection)
  }, [open, pr, protection])
  const full = useGh(mergeReadiness, [repo, pr.number], { enabled: Boolean(repo) && open && expanded })
  const data = expanded && full.data ? full.data : detail
  const partial = !(expanded && full.data) && Boolean(detail?.partial)
  const failed = expanded && Boolean(full.error) && !full.data
  if (!data) return null
  const note = failed ? <Line><Text color={t.ui.dim}>merge status unavailable</Text></Line> : null
  if (data.ready && partial) return <Line><Text color={t.ui.dim}>checking… (w reads every check)</Text></Line>
  if (data.ready) return <Box flexDirection="column"><Line><Text color={t.ci.pass}>✓ Ready to merge</Text></Line>{note}</Box>
  const blockers = data.blockers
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
        {partial ? <Line><Text color={t.ui.dim}>  more checks…</Text></Line> : null}
        {note}
      </Box>
    )
  }
  const extra = blockers.length - SHOWN
  return (
    <Line>
      <Text color={color}>✗ Blocked by: </Text>
      <Text color={t.ui.muted}>{blockers.slice(0, SHOWN).map(b => sanitize(b.summary)).join(' · ')}</Text>
      {extra > 0 ? <Text color={color}> +{extra}</Text> : null}
      {partial ? <Text color={t.ui.dim}> · more checks…</Text> : null}
      <Text color={t.ui.dim}>  w</Text>
    </Line>
  )
}
