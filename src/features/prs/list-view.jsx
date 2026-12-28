// @ts-check

/** PR list chrome, visible rows and popover placement; dialog state stays in PRList. */

import React from 'react'
import { Box, Text } from 'ink'
import { PRListSkeleton } from '../../components/Skeleton.jsx'
import { QueryBoundary } from '../../components/QueryBoundary.jsx'
import { EmptyState } from '../../components/EmptyState.jsx'
import { FetchCell } from './FetchCell.jsx'
import { sanitize, sanitizeRaw } from '../../utils.js'
import { firstActionKey } from '../../config/actions.js'
import { planRow } from '../../ui/row-layout.js'
import { Popover } from '../../ui/Popover.jsx'
import { clearMarksHint } from '../../hooks/useRowMarks.js'
import {
  PRDetailPopoverContentMemo,
  PRRow,
  prRowColumns,
  prRowFixedCols,
  previewPanelLayout,
  POPOVER_WIDTH,
  POPOVER_HEIGHT,
} from './list-row.jsx'

/** @type {ReadonlySet<number>} */
const NO_MARKS = new Set()

export function PRListView({
  items,
  query,
  fetching = false,
  filterStates,
  scope,
  sortMode,
  authorFilter,
  searchText,
  statusMsg,
  config,
  filterKeys,
  t,
  height,
  effectiveHeight,
  visiblePRs,
  scrollOffset,
  cursor,
  innerWidth,
  termCols,
  termRows,
  selectedPR,
  dialog,
  popoverDismissed,
  setPopoverDismissed,
  expansionEnabled,
  paging,
  previewWidth,
  marked = NO_MARKS,
}) {
  // The preview is a side panel: it takes the right-hand columns and the rows are narrowed
  // to the rest, so it never covers a PR. A pane too narrow for both shows rows only.
  // The body mode is derived by <QueryBoundary> from the query; callers without one get a settled list.
  const boundaryQuery = query || { data: items, isLoading: false, error: null }
  const listWidth = innerWidth || termCols - 2
  const { width: panelWidth, fits: panelFits } = previewPanelLayout({ listWidth, termRows, previewWidth })
  const popoverVisible = !!selectedPR && !dialog && !popoverDismissed && panelFits
  // The rows' width comes from the pane (planRow, the shared row contract): the fixed cells keep
  // their columns and the title takes the rest. Without a pane width the row keeps its default.
  // The number and CI columns are sized from the rows on screen, so a 5-digit number keeps its gap.
  const columns = prRowColumns(visiblePRs)
  const titleWidth = innerWidth ? planRow(innerWidth - (popoverVisible ? panelWidth : 0), { fixed: prRowFixedCols(columns) }).titleWidth : undefined
  const popoverAnchor = { x: listWidth - panelWidth, y: 1, width: 0, height: 1 }

  return (
    <Box flexDirection="column" flexGrow={1}>
      <Box paddingX={1} gap={1} overflow="hidden">
        <Box gap={0} flexShrink={0}>
          {[['open', t.pr.open], ['closed', t.pr.closed], ['merged', t.pr.merged]].map(([state, color], i) => (
            <React.Fragment key={state}>
              {i > 0 && <Text color={t.ui.dim}>/</Text>}
              <Text color={filterStates.has(state) ? color : t.ui.dim} bold={filterStates.has(state)}>{state}</Text>
            </React.Fragment>
          ))}
        </Box>
        <Box flexShrink={0}><Text color={t.ui.dim}>·</Text></Box>
        <Box flexShrink={0}>
          <Text color={sortMode === 'oldest' ? t.ci.pending : scope === 'own' ? t.ui.selected : scope === 'reviewing' ? t.ci.pending : t.ui.muted} bold>
            {sortMode === 'oldest' ? '↑ oldest' : scope === 'own' ? 'mine' : scope === 'reviewing' ? 'reviewing' : 'all'}
          </Text>
        </Box>
        {authorFilter && (
          <>
            <Text color={t.ui.dim}>·</Text>
            <Text color={t.ci.pending}>@{authorFilter}</Text>
            <Text color={t.ui.dim}>{` [${firstActionKey('pr.author-filter', '@')}] change`}</Text>
          </>
        )}
        {searchText && (
          <>
            <Text color={t.ui.dim}>·</Text>
            <Text color={t.ci.pending} wrap="truncate">/ {sanitize(searchText)}</Text>
            <Text color={t.ui.dim}>{` [${firstActionKey('list.search', '/')}] change`}</Text>
          </>
        )}
        <FetchCell active={fetching} />
        {marked.size > 0 && (
          <Text color={t.ui.selected} bold>
            {marked.size} marked<Text color={t.ui.dim} bold={false}> [{firstActionKey('pr.copy-url', 'y')}] copy links{clearMarksHint() ? ` [${clearMarksHint()}] clear` : ''}</Text>
          </Text>
        )}
        {statusMsg
          ? <Text color={statusMsg.isError ? t.ci.fail : t.ci.pass}>{sanitizeRaw(statusMsg.msg)}{statusMsg.persist ? ' [any key]' : ''}</Text>
          : !popoverVisible && selectedPR && !dialog
            // The preview panel is not showing: keep the focused PR's full title readable here.
            ? <Text color={t.ui.muted} wrap="truncate">#{selectedPR.number} {sanitize(selectedPR.title)}</Text>
            : <Text color={t.ui.dim} wrap="truncate">
              {termCols >= 100 ? `[${filterKeys.filterOpen}]open [${filterKeys.filterClosed}]closed [${filterKeys.filterMerged}]merged ` : ''}{`[${firstActionKey('pr.scope-cycle', 's')}]scope [${firstActionKey('pr.author-filter', '@')}]author`}
            </Text>
        }
        {panelFits && <Text color={t.ui.dim}> [{firstActionKey('pr.preview', 'p')}]review</Text>}
      </Box>

      <QueryBoundary
        query={boundaryQuery}
        skeleton={<PRListSkeleton count={height} />}
        empty={(
          <EmptyState
            title={`No ${[...filterStates].join('/')} pull requests${scope === 'own' ? ' by you' : scope === 'reviewing' ? ' assigned for your review' : ''}.`}
            actions={[
              ...(scope === 'own' ? [{ key: firstActionKey('pr.scope-cycle', 's'), label: 'show all open PRs' }] : [{ key: firstActionKey('pr.filter-cycle', 'f'), label: 'change the open/closed/merged filter' }, { key: firstActionKey('pr.scope-cycle', 's'), label: 'change scope' }]),
              { key: firstActionKey('list.refresh', 'r'), label: 'refresh' },
            ]}
          />
        )}
        footer={items.length > 0 && (
          <Box paddingX={1} justifyContent="space-between">
            <Text color={paging?.error ? t.ci.fail : t.ui.dim}>
              {paging?.error
                ? `Could not load more PRs; showing ${items.length}${paging.total ? ` of ${paging.total}` : ''} [${firstActionKey('list.refresh', 'r')}] retry`
                : paging?.memoryLimited
                  ? `Stopped at ${items.length}${paging.total != null ? ` of ${paging.total}` : ''} (memory limit); refine the filter, or open the list in the browser`
                : paging?.hasMore
                  ? (paging.total != null ? `${items.length} of ${paging.total}` : `${items.length} loaded`) + (paging.loadingMore ? ' · loading more…' : '')
                  : paging?.capped
                    ? `${items.length}${paging.total != null ? ` of ${paging.total}` : ' loaded'} (GitHub search returns at most ${paging.cap}; refine the ${paging.search ? 'search' : 'filter'} to reach older PRs)`
                    : `${items.length} of ${items.length} · end of list`}
            </Text>
            {items.length > effectiveHeight && (
              <Text color={t.ui.dim}>{scrollOffset + 1}–{Math.min(scrollOffset + effectiveHeight, items.length)}</Text>
            )}
          </Box>
        )}
      >
        {() => visiblePRs.map((pr, i) => {
          const idx = scrollOffset + i
          return (
            <PRRow
              key={`${pr.number}`}
              pr={pr}
              isSelected={idx === cursor}
              marked={marked.has(pr.number)}
              t={t}
              titleWidth={titleWidth}
              numCol={columns.numCol}
              ciCol={columns.ciCol}
              expanded={expansionEnabled && idx === cursor}
            />
          )
        })}
      </QueryBoundary>

      {popoverVisible && (
        <Popover
          anchor={popoverAnchor}
          popoverWidth={panelWidth}
          popoverHeight={POPOVER_HEIGHT}
          termCols={termCols}
          termRows={termRows}
          preferredSide="right"
          onClose={() => setPopoverDismissed(true)}
        >
          <PRDetailPopoverContentMemo
            pr={selectedPR}
            t={t}
            width={panelWidth}
          />
        </Popover>
      )}
    </Box>
  )
}
