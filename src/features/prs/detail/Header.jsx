/**
 * PR detail title, state badge and branch summary.
 */
import React from 'react'
import { Box, Text } from 'ink'
import { format } from 'timeago.js'
import { useTheme } from '../../../theme.js'
import { DetailEstimate } from '../ReviewEstimate.jsx'
import { sanitize } from '../../../utils.js'
import { MergeReadinessLines, useMergeReadinessLines } from './Readiness.jsx'

/** @typedef {{number: number, title?: string, state?: string, isDraft?: boolean, mergeable?: string, author?: {login?: string}, updatedAt?: string | Date, baseRefName?: string, headRefName?: string, additions?: number, deletions?: number, changedFiles?: number, files?: object[]}} PRDetailHeaderData */

/** @param {PRDetailHeaderData} pr @param {object} t */
function prStateBadge(pr, t) {
  if (pr.isDraft) return { icon: '⊘', color: t.pr.draft,   label: 'Draft'  }
  if (pr.state === 'OPEN' && pr.mergeable === 'CONFLICTING')
    return { icon: '●', color: t.pr.conflict || t.ci.pending, label: 'Conflict' }
  switch (pr.state) {
    case 'OPEN':   return { icon: '●', color: t.pr.open,   label: 'Open'   }
    case 'MERGED': return { icon: '●', color: t.pr.merged, label: 'Merged' }
    case 'CLOSED': return { icon: '●', color: t.pr.closed, label: 'Closed' }
    default:       return { icon: '●', color: t.ui.muted,  label: sanitize(pr.state) }
  }
}

/**
 * The header with its merge-readiness lines already read. The detail owns the lines so it can size
 * the body by their count; everything else uses PRDetailHeader.
 * @param {{pr: PRDetailHeaderData, repo?: string, width?: number, lines: import('./Readiness.jsx').ReadinessPart[][]}} props
 */
export function PRDetailHeaderView({ pr, repo = '', width = 78, lines }) {
  const { t } = useTheme()
  const badge = prStateBadge(pr, t)
  return (
    <Box flexDirection="column" paddingX={1} paddingY={0}
      borderStyle="single" borderColor={t.ui.border}
      borderTop={false} borderLeft={false} borderRight={false} borderBottom={true}>
      {/* Each row is one terminal line: the tail is cut, never wrapped (#464). The most useful
          fields come first, so a narrow terminal keeps who and which branch. */}
      <Box height={1} overflow="hidden">
        <Text wrap="truncate">
          <Text color={badge.color} bold>{badge.icon}</Text>
          <Text color={t.ui.dim}> #{pr.number} </Text>
          <Text bold color={t.ui.selected}>{sanitize(pr.title)}</Text>
        </Text>
      </Box>
      <Box height={1} overflow="hidden">
        <Text wrap="truncate">
          <Text color={t.ui.muted}>{sanitize(pr.author?.login)}</Text>
          <Text color={t.ui.dim}> · </Text>
          <Text color={t.ui.selected}>{sanitize(pr.headRefName)}</Text>
          <Text color={t.ui.dim}> → </Text>
          <Text color={t.ui.muted}>{sanitize(pr.baseRefName)}</Text>
          <Text color={t.ui.dim}> · </Text>
          <Text color={t.ci.pass}>+{pr.additions || 0}</Text>
          <Text color={t.ci.fail}> -{pr.deletions || 0}</Text>
          <Text color={t.ui.dim}> {pr.changedFiles || 0} files · {format(pr.updatedAt)}</Text>
        </Text>
      </Box>
      {Array.isArray(pr.files) && <DetailEstimate pr={pr} repo={repo} width={width} />}
      <MergeReadinessLines lines={lines} />
    </Box>
  )
}

/** @param {{pr: PRDetailHeaderData, repo?: string, width?: number, blockersOpen?: boolean, protection?: object | null}} props */
export function PRDetailHeader({ pr, repo = '', width = 78, blockersOpen = false, protection }) {
  const lines = useMergeReadinessLines({ pr, repo, protection, expanded: blockersOpen })
  return <PRDetailHeaderView pr={pr} repo={repo} width={width} lines={lines} />
}
