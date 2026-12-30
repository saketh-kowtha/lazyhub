/**
 * PR detail merge readiness (#838): one header line, "Ready to merge" or "Blocked by: ...",
 * and the full blocker list on `w`. The line is derived from what the detail already read (no gh
 * call of its own, so opening the view costs nothing extra and the first frame never waits). `w`
 * reads the complete answer once (every check page, the merge queue) through useGh.
 *
 * This is the only place the detail shows merge readiness. The hook returns the lines (one per
 * terminal row) so the detail can count them and shrink the body by the same amount.
 */
import React, { useMemo } from 'react'
import { Box, Text } from 'ink'
import { useTheme } from '../../../theme.js'
import { useGh } from '../../../hooks/useGh.js'
import { mergeReadiness, assessDetailReadiness } from '../../../review-tools/merge-readiness.js'
import { sanitize } from '../../../utils.js'

const HARD = new Set(['conflict', 'check_failing', 'changes_requested', 'not_open'])
const SHOWN = 2
/** GitHub has not decided mergeability yet: not a blocker, so it never reads "Blocked" (PRD-3). */
/** @param {{kind: string, summary: string}} b blocker */
const isComputing = b => b.kind === 'unknown' && /still computing/.test(b.summary)

/**
 * One terminal row: the tail is cut, never wrapped (#464).
 * @param {{children: React.ReactNode}} props
 */
function Line({ children }) {
  return <Box height={1} overflow="hidden"><Text wrap="truncate">{children}</Text></Box>
}

/** @typedef {{value: string, color: string}} ReadinessPart */

/**
 * The readiness lines for the header, one entry per terminal row, each a list of coloured parts.
 * @param {{pr: any | null | undefined, repo: string, protection?: any, expanded?: boolean}} props
 * @returns {ReadinessPart[][]}
 */
export function useMergeReadinessLines({ pr, repo, protection, expanded = false }) {
  const { t } = useTheme()
  const open = pr?.state === 'OPEN'
  const detail = useMemo(() => {
    // Seeded rows and old cache entries lack these fields; protection is undefined while it loads.
    if (!pr || !open || protection === undefined || !Array.isArray(pr.statusCheckRollup) || !Array.isArray(pr.latestReviews)) return null
    return assessDetailReadiness(pr, protection)
  }, [open, pr, protection])
  const full = useGh(mergeReadiness, [repo, pr?.number], { enabled: Boolean(repo) && open && expanded })
  const data = expanded && full.data ? full.data : detail
  const partial = !(expanded && full.data) && Boolean(detail?.partial)
  const failed = expanded && Boolean(full.error) && !full.data
  if (!data) return []
  /** @type {ReadinessPart[][]} */
  const lines = []
  const note = () => { if (failed) lines.push([{ value: 'merge status unavailable', color: t.ui.dim }]) }
  if (data.ready && partial) return [[{ value: 'checking… (w reads every check)', color: t.ui.dim }]]
  if (data.ready) { lines.push([{ value: '✓ Ready to merge', color: t.ci.pass }]); note(); return lines }
  const blockers = data.blockers.filter(b => !isComputing(b))
  if (blockers.length === 0) {
    lines.push([{ value: '◌ Merge status: GitHub is still computing', color: t.ui.dim }])
    note()
    return lines
  }
  const color = blockers.some(b => HARD.has(b.kind)) ? t.ci.fail : t.ci.pending
  if (expanded) {
    lines.push([{ value: `✗ Blocked by ${blockers.length}`, color }, { value: ' (w to fold)', color: t.ui.dim }])
    for (const b of blockers) {
      lines.push([{ value: `  • ${sanitize(b.summary)}`, color: t.ui.muted }])
      if (b.detail) lines.push([{ value: `      ${sanitize(b.detail)}`, color: t.ui.dim }])
    }
    if (partial) lines.push([{ value: '  more checks…', color: t.ui.dim }])
    note()
    return lines
  }
  const extra = blockers.length - SHOWN
  const parts = [
    { value: '✗ Blocked by: ', color },
    { value: blockers.slice(0, SHOWN).map(b => sanitize(b.summary)).join(' · '), color: t.ui.muted },
  ]
  if (extra > 0) parts.push({ value: ` +${extra}`, color })
  if (partial) parts.push({ value: ' · more checks…', color: t.ui.dim })
  parts.push({ value: '  w', color: t.ui.dim })
  return [parts]
}

/** @param {{lines: ReadinessPart[][]}} props */
export function MergeReadinessLines({ lines }) {
  if (lines.length === 0) return null
  return (
    <Box flexDirection="column">
      {lines.map((parts, i) => (
        <React.Fragment key={i}>
          <Line>{parts.map((p, j) => <React.Fragment key={j}><Text color={p.color}>{p.value}</Text></React.Fragment>)}</Line>
        </React.Fragment>
      ))}
    </Box>
  )
}
