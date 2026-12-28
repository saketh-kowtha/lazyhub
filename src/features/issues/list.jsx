// @ts-nocheck
// TODO(#197): issue list view needs explicit item/dialog prop typedefs.
/**
 * Issue list controller: query, filters, cursor, input and dialog lifecycle.
 */

import { logSwallowed } from '../../contain.js'
import React, { useState, useCallback, useEffect, useRef } from 'react'
import { openUrl, copyToClipboard } from '../../services/platform.js'
import { useStdout } from 'ink'
import { useKeymapInput } from '../../config/keymap.js'
import { useGhPages } from '../../hooks/useGhPages.js'
import { useListController } from '../../hooks/useListController.js'
import { useMutation } from '../../hooks/useMutation.js'
import { usePaneDialog, usePaneReport } from '../../hooks/usePaneReport.js'
import { usePaletteBridge } from '../../hooks/usePaletteBridge.js'
import { listIssuesPage, getIssueRow } from '../../executor.js'
import { ghQueryKey } from '../../data/ghKeys.js'
import { closeIssueMutation, createIssueMutation } from '../../data/mutations/issues.js'
import { sanitize } from '../../utils.js'
import { useKeyScope } from '../../keyscope.js'
import { loadConfig } from '../../config.js'
import { firstActionKey, matchesAction } from '../../config/actions.js'
import { useTheme } from '../../theme.js'
import { IssueListDialogs } from './list-dialogs.jsx'
import { IssueListView } from './list-view.jsx'
import { paneWidth } from '../../ui/row-layout.js'
import { rememberedIssueFilter, rememberIssueFilter } from './remembered-filter.js'
import { useRowMarks, markedLinks, isClearMarksKey } from '../../hooks/useRowMarks.js'

const _appConfig = loadConfig()
const _cfg = _appConfig.issues
const _actions = _appConfig.toml
// GitHub search never returns more than 1,000 results.
const SEARCH_CAP = 1000

export function IssueList({ repo, listHeight = 10, innerWidth, onSelectIssue, onPaneState }) {
  useKeyScope('pane')
  const { t } = useTheme()
  const { stdout } = useStdout()
  const visibleHeight = listHeight || Math.max(5, (stdout?.rows || 24) - 8)

  const FK = _cfg.keys
  // The state filter is remembered per repository (#314); read once per mount.
  const [filterState, setFilterStateRaw] = useState(() => rememberedIssueFilter(repo) || _cfg.defaultFilter)
  const setFilterState = (next) => { setFilterStateRaw(next); rememberIssueFilter(repo, next) }
  const [sortMode, setSortMode] = useState('default') // 'default' | 'oldest'
  // Cursor paging on the query layer (R2 #480, R9 #487): page 1 is the same read `useGh` made (same
  // key, disk seed and health report); later pages are fetched by cursor, appended and never refetched (D16).
  const pageDeps = [repo, { state: filterState, limit: _cfg.pageSize, sort: sortMode }]
  const pages = useGhPages(listIssuesPage, pageDeps, {
    getNextCursor: page => (page?.hasNextPage ? page.endCursor : null),
    getItems: page => page?.items || [],
    getTotal: page => page?.totalCount ?? null,
  })
  const { loading, firstError: error, isStale, hasMore: hasNextPage, total: totalCount, loadingMore, pageError, fetchNextPage } = pages

  const pageKey = `${repo}|${filterState}|${sortMode}`
  // Writes patch rows in place (number -> row, or null when it left this filter) and
  // prepend created issues, so a close or label edit at row 400 keeps every loaded page.
  // A new filter/sort starts clean: the patches belong to the key they were made under.
  const [overlay, setOverlay] = useState({ key: pageKey, rows: {}, added: [] })
  const patches = overlay.key === pageKey ? overlay : { key: pageKey, rows: {}, added: [] }
  const currentKey = useRef(pageKey)
  currentKey.current = pageKey
  // Explicit `r`: start over from page 1 (the later pages and the row patches are dropped).
  const { reset } = pages
  const refetch = useCallback(() => {
    setOverlay({ key: pageKey, rows: {}, added: [] })
    reset()
  }, [pageKey, reset])
  // Claims the dialog scope while one is open and reports it to the shell.
  const [dialog, setDialog] = usePaneDialog(onPaneState)

  const pagedItems = pages.items
  const rawItems = React.useMemo(() => {
    const seen = new Set()
    return pagedItems.filter(i => !seen.has(i.number) && seen.add(i.number))
  }, [pagedItems])
  const items = React.useMemo(() => {
    const seen = new Set()
    return [...patches.added, ...rawItems]
      .filter(i => !seen.has(i.number) && seen.add(i.number))
      .map(i => (i.number in patches.rows ? patches.rows[i.number] : i))
      .filter(Boolean)
  }, [rawItems, patches])
  const STATE_CYCLE = ['open', 'closed']
  // Rows marked with `v` for one read action (`y` copies their links, #314); a new filter or sort
  // starts with no marks, and writes never read them.
  const marks = useRowMarks(pageKey)
  const list = useListController({ items, height: visibleHeight, getId: i => i.number })
  const { cursor } = list

  // After a write, re-read just that issue and patch its row (or drop it when it no
  // longer matches the filter). Falls back to a full refetch only if that read fails.
  const refreshIssue = useCallback(async (number, { added = false } = {}) => {
    const key = pageKey
    try {
      const row = await getIssueRow(repo, number)
      if (currentKey.current !== key) return
      const keep = filterState === 'all' || String(row.state).toLowerCase() === filterState
      setOverlay(prev => {
        const base = prev.key === key ? prev : { key, rows: {}, added: [] }
        return {
          key,
          rows: { ...base.rows, [number]: keep ? row : null },
          added: added && keep && sortMode !== 'oldest' ? [row, ...base.added] : base.added,
        }
      })
    } catch (err) {
      logSwallowed('issues.list.optimistic-insert', err)
      refetch()
    }
  }, [repo, filterState, sortMode, pageKey, refetch])

  // Fetch the next cursor page when the cursor nears the end of what is loaded. A failed page
  // stops the walk until `r` retries it.
  useEffect(() => {
    if (hasNextPage && !loading && !error && !loadingMore && !pageError && cursor >= rawItems.length - 10) fetchNextPage()
  }, [cursor, rawItems.length, hasNextPage, loading, error, loadingMore, pageError, fetchNextPage])

  usePaneReport(onPaneState, { loading, error, count: items.length, isStale })

  // Writes run through useMutation (#453): pending line, double-submit guard, sticky failure.
  // The mutations live here, not in the dialogs, because the dialogs unmount as soon as they close.
  // Declared writes (src/data/mutations/issues.js): close patches the cached row and rolls back on failure;
  // afterwards the view re-reads just that one issue (one gh call), never the list.
  const firstPageKey = ghQueryKey(listIssuesPage, pageDeps)
  const closeM = useMutation(closeIssueMutation(repo, firstPageKey), { onSuccess: (_r, [number]) => refreshIssue(number) })
  const createM = useMutation(createIssueMutation(repo), {
    onSuccess: (created) => {
      const number = Number(String(created || '').match(/\/issues\/(\d+)/)?.[1])
      if (number) refreshIssue(number, { added: true })
      else refetch()
    },
  })
  // Non-write notices (filter, copy, label errors): transient; errors stick until a key.
  const [notice, setNotice] = useState(null)
  const noticeTimer = useRef(null)
  useEffect(() => () => { clearTimeout(noticeTimer.current) }, [])
  const showStatus = (msg, isError = false) => {
    clearTimeout(noticeTimer.current)
    setNotice({ msg, isError, persist: isError })
    if (!isError) noticeTimer.current = setTimeout(() => setNotice(null), 3000)
  }
  const statusMsg = closeM.status || createM.status || notice

  // Marks (#314): Esc clears them first; `v` toggles the cursor row and steps down; with marks, `y`
  // copies every marked link. Returns true when the key was a mark key.
  const handleMarkKey = (input, key, issue) => {
    if (marks.marked.size > 0 && isClearMarksKey(input, key, _actions)) { marks.clear(); showStatus('marks cleared'); return true }
    if (!issue) return false
    if (matchesAction('issue.mark', input, key, _actions)) {
      marks.toggle(issue.number)
      if (cursor < items.length - 1) list.moveTo(cursor + 1)
      return true
    }
    if (marks.marked.size > 0 && matchesAction('issue.copy-url', input, key, _actions)) {
      const links = markedLinks(items, marks.marked)
      copyToClipboard(links.join('\n')).then(ok => (ok ? showStatus(`✓ Copied ${links.length} link${links.length === 1 ? '' : 's'}`) : showStatus('✗ Copy failed', true)))
      return true
    }
    return false
  }

  // `r` retries a failed later page (the loaded pages stay); otherwise it starts over from page 1.
  const refresh = () => { if (pageError) fetchNextPage(); else refetch() }

  // The palette acts on the highlighted row and reaches the same functions the keys do (#709).
  const highlighted = !loading && items.length > 0 ? list.selected : null
  usePaletteBridge(onPaneState, 'issues', {
    item: highlighted,
    refresh,
    open: () => { if (highlighted) onSelectIssue(highlighted) },
  })

  // yieldToModal: while a dialog (search, new issue, close, pickers) owns the keys this handler stays silent.
  useKeymapInput((input, key) => {
    if (statusMsg?.persist) { closeM.dismiss(); createM.dismiss(); setNotice(null) }
    if (list.handleKey(input, key)) return

    if (matchesAction('list.refresh', input, key, _actions)) { refresh(); return }
    if (matchesAction('list.search', input, key, _actions)) { setDialog('fuzzy'); return }
    if (matchesAction('issue.new', input, key, _actions)) { setDialog('new'); return }

    // Direct filter keys from config (defaults: O=open, C=closed)
    if (FK.filterOpen   && input === FK.filterOpen   && filterState !== 'open')   { setFilterState('open');   showStatus('▸ open');   list.jumpTop(); return }
    if (FK.filterClosed && input === FK.filterClosed && filterState !== 'closed') { setFilterState('closed'); showStatus('▸ closed'); list.jumpTop(); return }
    // f still cycles as fallback
    if (matchesAction('issue.filter-cycle', input, key, _actions)) {
      const next = STATE_CYCLE[(STATE_CYCLE.indexOf(filterState) + 1) % STATE_CYCLE.length]
      setFilterState(next)
      showStatus(`▸ ${next}`)
      list.jumpTop()
      return
    }

    // s — cycle age sort
    if (matchesAction('issue.sort-cycle', input, key, _actions)) {
      setSortMode(prev => {
        const next = prev === 'default' ? 'oldest' : 'default'
        showStatus(next === 'oldest' ? 'sort: oldest first' : 'sort: default')
        return next
      })
      list.jumpTop()
      return
    }

    if (loading || items.length === 0) return
    const issue = list.selected
    if (handleMarkKey(input, key, issue)) return

    if (matchesAction('issue.open-selected', input, key, _actions)) {
      if (issue) onSelectIssue(issue)
      return
    }

    // y — copy issue URL
    if (matchesAction('issue.copy-url', input, key, _actions) && issue?.url) {
      copyToClipboard(issue.url).then(ok => (ok ? showStatus(`✓ Copied ${sanitize(issue.url)}`) : showStatus('✗ Copy failed', true)))
      return
    }

    if (matchesAction('issue.close', input, key, _actions)) {
      if (issue) setDialog('close')
      return
    }

    if (matchesAction('issue.labels', input, key, _actions)) {
      if (issue) setDialog('labels')
      return
    }

    if (matchesAction('issue.assignees', input, key, _actions)) {
      if (issue) setDialog('assignees')
      return
    }

    if (matchesAction('issue.open-browser', input, key, _actions) && issue?.url) {
      openUrl(issue.url)
      return
    }
  }, { yieldToModal: true })

  const selectedIssue = list.selected

  if (dialog === 'fuzzy' || dialog === 'new' || (selectedIssue && ['close', 'labels', 'assignees'].includes(dialog))) {
    return (
      <IssueListDialogs
        dialog={dialog}
        repo={repo}
        items={items}
        selectedIssue={selectedIssue}
        onJump={list.moveTo}
        onClose={() => setDialog(null)}
        showStatus={showStatus}
        onCloseIssue={closeM.mutate}
        onCreateIssue={createM.mutate}
        onChanged={refreshIssue}
      />
    )
  }

  return (
    <IssueListView
      items={items}
      query={{ data: items, loading, error }}
      filterState={filterState}
      sortMode={sortMode}
      statusMsg={statusMsg}
      filterKeys={FK}
      actions={_actions}
      t={t}
      visibleHeight={visibleHeight}
      width={paneWidth(innerWidth, stdout)}
      list={list}
      marked={marks.marked}
      paging={{ hasMore: hasNextPage, memoryLimited: pages.memoryLimited, total: totalCount, loadingMore, error: pageError, cap: SEARCH_CAP }}
    />
  )
}
