import React, { useEffect, useMemo, useState } from 'react'
import { Box, Text } from 'ink'
import { loadConfig } from '../../config.js'
import { useTheme } from '../../theme.js'
import { logSwallowed } from '../../contain.js'
import { useGh } from '../../hooks/useGh.js'
import { fetchImmutable, listPRDiffFiles, listPRDiffFilesAfter, validSha } from './diff/keys.js'
import { PREFETCH_REST_MS } from './diff/prefetch.js'
import { estimateReview, estimateText } from './estimate.js'

// Refreshing the queue replaces these keys. Leaving a row and returning reuses its totals.
const completed = new WeakMap()
const counted = stats => stats.files + stats.generated + stats.locks

/** Continue from the last cursor, discarding partial totals if the PR moves or the list is capped. */
async function finishEstimate({ repo, number, head, total, estimate }, stopped) {
  const extra = loadConfig().pr?.generatedFiles
  let { stats, pageInfo } = estimate
  const seen = new Set()
  while (stats && pageInfo.hasNextPage) {
    const after = pageInfo.endCursor
    if (!after || seen.has(after) || counted(stats) >= total) return null
    seen.add(after)
    // Share in-flight and completed pages with the diff, including across interrupted reads.
    const page = await fetchImmutable(listPRDiffFilesAfter, [repo, number, head, after],
      () => listPRDiffFilesAfter(repo, number, head, after, { priority: 'low' }),
      value => value.headRefOid === head && value.files.length > 0)
    if (stopped() || page.headRefOid !== head || !page.files.length) return null
    stats = estimateReview(page.files, extra, stats)
    pageInfo = page
  }
  return stats && counted(stats) === total ? stats : null
}

/** Only the focused row continues a large file list, after the cursor comes to rest. */
function useEstimate({ repo, number, head, estimate, total, active }) {
  const [settled, setSettled] = useState(null)
  const { stats, pageInfo } = estimate
  const cached = completed.get(estimate)
  const more = stats && pageInfo?.hasNextPage && pageInfo.endCursor && validSha(head) && counted(stats) < total
  useEffect(() => {
    if (!active || !more || cached) return undefined
    let stopped = false
    const timer = setTimeout(async () => {
      let result = null
      try {
        result = await finishEstimate({ repo, number, head, total, estimate }, () => stopped)
      } catch (error) { logSwallowed('review.estimate', error) }
      if (stopped) return
      if (result) completed.set(estimate, result)
      setSettled({ estimate, result })
    }, PREFETCH_REST_MS)
    return () => { stopped = true; clearTimeout(timer) }
  }, [active, more, cached, estimate, head, number, repo, total])
  if (cached) return cached
  if (settled?.estimate === estimate) return settled.result
  if (stats && !pageInfo?.hasNextPage && counted(stats) === total) return stats
  if (!more) return null
  return active ? 'estimate loading more files…' : 'estimate incomplete · focus to load more files'
}

/** A single fixed-height line. Only locally calculated numbers reach Ink. */
export function ReviewEstimate(props) {
  const { t } = useTheme()
  const result = useEstimate(props)
  return (
    <Box height={1} overflow="hidden">
      <Text color={t.ui.muted} wrap="truncate">
        {typeof result === 'string' ? result : estimateText(result, props.width)}
      </Text>
    </Box>
  )
}

/** gh pr view has no cursor. For a clipped list, reuse the diff's prefetched first page. */
export function DetailEstimate({ pr, repo, width }) {
  const head = validSha(pr.headRefOid)
  const clipped = pr.files.length < pr.changedFiles && Boolean(repo && head)
  const { data, loading } = useGh(listPRDiffFiles, [repo, pr.number, head], { enabled: clipped })
  const page = clipped && data?.headRefOid === head ? data : null
  const estimate = useMemo(() => ({
    stats: estimateReview(page?.files || pr.files, loadConfig().pr?.generatedFiles),
    pageInfo: page,
  }), [page, pr.files])
  if (clipped && loading) return <Text>estimate loading more files…</Text>
  return <ReviewEstimate repo={repo} number={pr.number} head={head} total={pr.changedFiles}
    estimate={estimate} width={width} active />
}
