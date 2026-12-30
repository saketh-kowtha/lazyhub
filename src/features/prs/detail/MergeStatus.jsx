/** PR detail auto-merge state and branch protection requirements. */
import React from 'react'
import { Box, Text } from 'ink'
import { useTheme } from '../../../theme.js'
import { sanitize } from '../../../utils.js'

/** @typedef {{autoMergeRequest?: {mergeMethod?: string} | null}} PRMergeStatus */

/**
 * Auto-merge state only. Whether the PR can merge is the header line (Readiness.jsx), the one
 * source of truth: this body never restates it, so the two cannot disagree.
 * @param {{pr: PRMergeStatus}} props
 */
export function AutoMergeRow({ pr }) {
  const { t } = useTheme()
  if (!pr.autoMergeRequest) return null
  return (
    <Box paddingX={1} gap={2}>
      <Text color={t.ui.dim} bold>Merge</Text>
      <Text color={t.ci.pass}>{`⟳ Auto-merge on (${sanitize(pr.autoMergeRequest.mergeMethod?.toLowerCase())})`}</Text>
    </Box>
  )
}

/** @param {{protection: {requiredReviews: number, requireCodeOwnerReviews?: boolean}}} props */
export function RequiredReviewsRow({ protection }) {
  const { t } = useTheme()
  return (
    <Box key="prot-reviews" paddingX={2}>
      <Text color={t.ui.dim}>
        Requires {protection.requiredReviews} review{protection.requiredReviews > 1 ? 's' : ''}
        {protection.requireCodeOwnerReviews ? ' + CODEOWNERS' : ''}
      </Text>
    </Box>
  )
}

/** @param {{protection: {requiredChecks: string[]}}} props */
export function RequiredChecksRow({ protection }) {
  const { t } = useTheme()
  return (
    <Box key="prot-checks" paddingX={2}>
      <Text color={t.ui.dim}>
        Required: {protection.requiredChecks.slice(0, 3).map(sanitize).join(', ')}
        {protection.requiredChecks.length > 3 ? ` +${protection.requiredChecks.length - 3}` : ''}
      </Text>
    </Box>
  )
}
