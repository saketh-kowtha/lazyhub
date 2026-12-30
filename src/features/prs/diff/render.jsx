// @ts-nocheck
/**
 * src/features/prs/diff/render.jsx — diff rows, dialogs, and overlays; actions come from state.
 */

import React from 'react'
import { Box, Text } from 'ink'
import { firstActionKey } from '../../../config/actions.js'
import { OptionPicker } from '../../../components/dialogs/OptionPicker.jsx'
import { ConfirmDialog } from '../../../components/dialogs/ConfirmDialog.jsx'
import { allowedMergeOptions, ADMIN_MERGE_OPTIONS, mergeMethodLabel, preferredMergeIndex, mergeStatusLine } from '../merge-methods.js'
import { FuzzySearch } from '../../../components/dialogs/FuzzySearch.jsx'
import { ReviewDialog } from '../../../components/dialogs/ReviewDialog.jsx'
import { FooterKeys } from '../../../components/FooterKeys.jsx'
import { AIReviewPane } from '../../../components/AIReviewPane.jsx'
import { useTheme } from '../../../theme.js'
import { TextInput, colorChalk, applyThemeStyle, sanitize, sanitizeBlock, sanitizeRaw, sanitizePath } from '../../../utils.js'
import { annotationText } from './annotations.js'
import { CommentThread } from '../../../components/CommentThread.jsx'
import { DiffSkeleton } from '../../../components/Skeleton.jsx'
import { FailureNotice } from '../../../components/FailureNotice.jsx'
import { classifyGhFailure } from '../../../executor.js'
import { syntaxHighlight, expandTabs } from './highlight.js'
import { openEditorSync } from './editor.js'
import { useClock } from '../../../ui/clock.js'
import { ExplorerTree, PatchHeader } from './explorer.jsx'
import { DraftsSheet } from './drafts-view.jsx'
import { draftHost } from './drafts-view.js'
import { COMPOSER_MAX_LINES, composerWidth, draftNotesHeight, noticeRows, threadHeight, fitWindow } from './rows-budget.js'
// Pure helper, imported from its module so a test that mocks the executor barrel keeps it real.
import { evidenceStrip } from '../../../executor/evidence-detail.js'

/**
 * The read-only review diff takes GitHub's tab name (#127 amendment: Conversation, Commits, Checks,
 * Files changed); the management diff keeps its name.
 * @param {boolean} readOnly
 */
const diffTitle = readOnly => (readOnly ? 'Files changed' : 'Diff')

/**
 * The review evidence beside the read-only diff (#127): the inspected head against the head this
 * diff was read at, a retargeted base, facts that could not be read and the reading's age first,
 * then checks and review. One line, warnings first, so a narrow terminal cuts facts, not warnings.
 * Draws nothing outside the read-only review diff, or without a snapshot.
 * @param {{snapshot: any, readOnly: boolean, prMeta: any}} props prMeta: the PR as the diff read it (its head)
 */
export function EvidenceStrip({ snapshot, readOnly, prMeta }) {
  const { t } = useTheme()
  const shown = readOnly ? snapshot : null
  useClock(shown ? 10_000 : 0) // the age keeps moving while the diff is on screen
  const parts = evidenceStrip(shown, { now: Date.now(), diffHead: prMeta?.headRefOid || null })
  if (parts.length === 0) return null
  const color = { ok: t.ci.pass, bad: t.ci.fail, warn: t.ci.pending, muted: t.ui.dim, plain: t.ui.muted }
  return (
    <Box paddingX={1} flexShrink={0}>
      <Text wrap="truncate">
        <Text color={t.ui.dim}>evidence  </Text>
        {parts.map((p, i) => <Text key={i} color={color[p.tone]}>{i > 0 ? ' · ' : ''}{sanitizeRaw(p.text)}</Text>)}
      </Text>
    </Box>
  )
}

// ─── Diff line renderer ───────────────────────────────────────────────────────
// Gutter: cursor(1) oldLn(4) newLn(4) sign(2) code

const DiffLine = React.memo(({ row, isSelected, lang, isMatch, t }) => {
  let cur
  if (isSelected) {
    cur = applyThemeStyle('▶', '#ffffff', t.diff.cursorBg)
  } else if (isMatch) {
    cur = colorChalk('#e3b341')('◆')
  } else {
    cur = ' '
  }

  if (row.annotation) cur = colorChalk(t.ci.fail).bold('!') + (isSelected ? cur : '')

  // Gutter: oldLn(4) │ newLn(4) sign(2) code
  // · · · ·  — blank slots use spaces so columns stay aligned
  const gutterOld = row.oldLine != null ? String(row.oldLine).padStart(4) : '    '
  const gutterNew = row.newLine != null ? String(row.newLine).padStart(4) : '    '

  if (row.type === 'file-header') {
    const line =
      colorChalk(t.ui.selected).bold(`━━ ${sanitizePath(row.filename)} `) +
      colorChalk(t.ci.pass)(`+${row.addCount}`) +
      colorChalk(t.syntax.default)(' / ') +
      colorChalk(t.ci.fail)(`-${row.delCount}`)
    return <Text wrap="truncate">{cur + line}</Text>
  }

  if (row.type === 'file-note') {
    return <Text wrap="truncate" color={t.ci.pending}>{cur + '   ' + (row.annotation ? row.text : sanitize(row.text))}</Text>
  }

  if (row.type === 'hunk') {
    return (
      <Text wrap="truncate">
        {cur + applyThemeStyle(`${gutterOld}│${gutterNew}   ${expandTabs(row.text)}`, t.diff.hunkFg, t.diff.hunkBg)}
      </Text>
    )
  }

  if (row.type === 'add') {
    const signFg = isSelected ? '#ffffff' : t.diff.addSign
    const sign   = isSelected ? '▶' : '+'
    const gutter = applyThemeStyle(`${gutterOld}│${gutterNew} ${sign} `, signFg, t.diff.addBg)
    return <Text wrap="truncate">{cur + gutter + syntaxHighlight(row.text, lang, t.diff.addBg, t)}</Text>
  }

  if (row.type === 'del') {
    const signFg = isSelected ? '#ffffff' : t.diff.delSign
    const sign   = isSelected ? '▶' : '-'
    const gutter = applyThemeStyle(`${gutterOld}│${gutterNew} ${sign} `, signFg, t.diff.delBg)
    return <Text wrap="truncate">{cur + gutter + syntaxHighlight(row.text, lang, t.diff.delBg, t)}</Text>
  }

  // ctx — both old and new line numbers visible with │ separator between them
  const bgGutter = isSelected
    ? applyThemeStyle(`${gutterOld}│${gutterNew}   `, t.ui.selected, t.diff.cursorBg)
    : colorChalk(t.ui.dim)(`${gutterOld}│${gutterNew}   `)
  const code = syntaxHighlight(row.text, lang, isSelected ? t.diff.cursorBg : null, t)
  return <Text wrap="truncate">{cur + bgGutter + code}</Text>
})

// ─── Split view renderer ──────────────────────────────────────────────────────

function renderSplitView(rows, scrollOffset, visibleHeight, cursor, langCache, colWidth, t) {
  const result = []
  const slice = rows.slice(scrollOffset, scrollOffset + visibleHeight)

  let i = 0
  while (i < slice.length) {
    const row = slice[i]
    const idx = scrollOffset + i
    // del+add pairs: del highlights when cursor is on either side
    const nextIsPairedAdd = row.type === 'del' && slice[i + 1]?.type === 'add'
    const isSelected = idx === cursor || (nextIsPairedAdd && (scrollOffset + i + 1) === cursor)

    // Full-width rows (file-header, hunk)
    if (row.type === 'file-header' || row.type === 'hunk' || row.type === 'file-note') {
      const lang = langCache.get(row.filename)
      result.push(
        <Box key={idx}>
          <DiffLine row={row} isSelected={isSelected} lang={lang} t={t} />
        </Box>
      )
      i++
      continue
    }

    if (row.type === 'ctx') {
      const lang = langCache.get(row.filename)
      const code = syntaxHighlight(row.text, lang, null, t)
      const gutter = colorChalk(t.ui.dim)(`${String(row.oldLine ?? '').padStart(4)}│${String(row.newLine ?? '').padStart(4)}   `)
      const line = isSelected ? applyThemeStyle(gutter + code, null, t.diff.cursorBg) : gutter + code
      result.push(
        <Box key={idx}>
          <Box width={colWidth} overflow="hidden"><Text wrap="truncate">{line}</Text></Box>
          <Text color={t.ui.dim}>│</Text>
          <Box width={colWidth} overflow="hidden"><Text wrap="truncate">{row.annotation ? colorChalk(t.ci.fail)('!') + line : line}</Text></Box>
        </Box>
      )
      i++
      continue
    }

    // del/add: try to pair them
    if (row.type === 'del') {
      const nextRow = slice[i + 1]
      const lang = langCache.get(row.filename)

      const delCur    = isSelected ? applyThemeStyle('▶', '#ffffff', t.diff.cursorBg) : ' '
      const delGutter = applyThemeStyle(`${String(row.oldLine ?? '').padStart(4)}│     - `, isSelected ? '#ffffff' : t.diff.delSign, isSelected ? t.diff.cursorBg : t.diff.delBg)
      const delCode   = syntaxHighlight(row.text, lang, isSelected ? t.diff.cursorBg : t.diff.delBg, t)
      const delLine   = delCur + delGutter + delCode

      if (nextRow && nextRow.type === 'add') {
        const addSelected = idx === cursor || (scrollOffset + i + 1) === cursor
        const addCur    = addSelected ? applyThemeStyle('▶', '#ffffff', t.diff.cursorBg) : ' '
        const addGutter = applyThemeStyle(`    │${String(nextRow.newLine ?? '').padStart(4)} + `, addSelected ? '#ffffff' : t.diff.addSign, addSelected ? t.diff.cursorBg : t.diff.addBg)
        const addCode   = syntaxHighlight(nextRow.text, langCache.get(nextRow.filename), addSelected ? t.diff.cursorBg : t.diff.addBg, t)
        const addLine   = (nextRow.annotation ? colorChalk(t.ci.fail)('!') : '') + addCur + addGutter + addCode

        result.push(
          <Box key={idx}>
            <Box width={colWidth} overflow="hidden"><Text wrap="truncate">{delLine}</Text></Box>
            <Text color={t.ui.dim}>│</Text>
            <Box width={colWidth} overflow="hidden"><Text wrap="truncate">{addLine}</Text></Box>
          </Box>
        )
        i += 2
      } else {
        result.push(
          <Box key={idx}>
            <Box width={colWidth} overflow="hidden"><Text wrap="truncate">{delLine}</Text></Box>
            <Text color={t.ui.dim}>│</Text>
            <Box width={colWidth} overflow="hidden"><Text> </Text></Box>
          </Box>
        )
        i++
      }
      continue
    }

    if (row.type === 'add') {
      // Unpaired add
      const lang    = langCache.get(row.filename)
      const addCur  = isSelected ? applyThemeStyle('▶', '#ffffff', t.diff.cursorBg) : ' '
      const addGutter = applyThemeStyle(`    │${String(row.newLine ?? '').padStart(4)} + `, isSelected ? '#ffffff' : t.diff.addSign, isSelected ? t.diff.cursorBg : t.diff.addBg)
      const addCode   = syntaxHighlight(row.text, lang, isSelected ? t.diff.cursorBg : t.diff.addBg, t)
      const addLine   = (row.annotation ? colorChalk(t.ci.fail)('!') : '') + addCur + addGutter + addCode

      result.push(
        <Box key={idx}>
          <Box width={colWidth} overflow="hidden"><Text> </Text></Box>
          <Text color={t.ui.dim}>│</Text>
          <Box width={colWidth} overflow="hidden"><Text wrap="truncate">{addLine}</Text></Box>
        </Box>
      )
      i++
      continue
    }

    i++
  }

  return result
}

const DRAFT_BODY_LINES = 4
const DRAFTS_PER_LINE = 3

/**
 * Local drafts under their line (draft layout A, #800). A long body or a crowd of drafts on one line is
 * windowed, never unbounded: each draft shows at most DRAFT_BODY_LINES lines, each truncated to the pane.
 * @param {{ drafts: object[], t: object }} props
 */
export function DraftNotes({ drafts, t }) {
  const shown = drafts.slice(0, DRAFTS_PER_LINE)
  return (
    <Box paddingX={1} flexDirection="column" borderStyle="single" borderColor={t.ci.pending}>
      {shown.map((d, i) => {
        const lines = sanitizeBlock(d.body || '').split('\n')
        const more = lines.length - DRAFT_BODY_LINES
        return (
          <Box key={d.id || i} flexDirection="column">
            <Text wrap="truncate"><Text color={t.ci.pending} bold>draft</Text><Text color={t.ui.dim}> local, not sent</Text></Text>
            {lines.slice(0, DRAFT_BODY_LINES).map((l, j) => <Text key={j} color={t.ui.muted} wrap="truncate">{l}</Text>)}
            {more > 0 && <Text color={t.ui.dim}>… {more} more {more === 1 ? 'line' : 'lines'}</Text>}
          </Box>
        )
      })}
      {drafts.length > shown.length && <Text color={t.ui.dim}>… {drafts.length - shown.length} more drafts on this line</Text>}
    </Box>
  )
}

const MULTI = { multiline: true, maxLines: COMPOSER_MAX_LINES }
/**
 * The composer's text width for the terminal and mode, so a long line wraps inside the box.
 * @param {number} columns terminal width
 * @param {string} mode compose mode
 */
const multi = (columns, mode) => ({ ...MULTI, width: composerWidth(columns, mode) })

/**
 * The composer's last line: its keys, or the discard question while one is asked.
 * @param {{ compose: { confirmDiscard?: boolean }, t: object, children: any }} props
 */
function ComposerFooter({ compose, t, children }) {
  if (compose.confirmDiscard) {
    return <Text color={t.ci.pending} bold wrap="truncate">Discard this text?  [{firstActionKey('dialog.yes', 'y')}] discard  [{firstActionKey('dialog.no', 'n')}] keep editing</Text>
  }
  return <Text color={t.ui.dim} wrap="truncate">{children}</Text>
}

/** Render the current diff session without fetching or mutating GitHub data.
 * @param {object} props
 * @param {number} props.prNumber
 * @param {object} props.state
 * @param {{detail: any, inspectedHead?: string|null}} [props.evidence] what the review evidence read (read-only diff only)
 */
export function DiffView({ prNumber, state, evidence }) {
  const { t } = useTheme()
  const {
    annotationCounts, annotationTotal, ciLoading, ciIncomplete,
    stdout, visibleHeight, diffStats, focusFile, totalFiles, listComplete, listError, diffRefreshError, commentsTruncated,
    prMeta, repoInfo, mode, error, cursor, scrollOffset, dialog, setDialog,
    mergeChoice, compose, setCompose, COMMENT_TYPES, commentStatus, splitView,
    footerKeys, showTree, explorerFocus, layout, treeWindow, treeFileCount, treeSelectedRow, treeViewport, treeCursor, columns, jumpToFile, findQuery, setFindQuery, findActive,
    findMatches, gotoActive, gotoInput, setGotoInput, fileJumpActive, setFileJumpActive,
    aiReview, setAiReview, aiReviewLoading, aiReviewError, setAiReviewError,
    aiPostStatus, setAiPostStatus, files, rows, langCache,
    commentsByLine, drafts, setDrafts, draftsOpen, setDraftsOpen, jumpToDraft, draftsByLine, draftCounts, handleAiJumpTo, handleAiPost,
    viewedStates, viewedCount, viewedReady, savingViewedPaths,
    repo, submitMerge, confirmMerge, submitApproval, submitChanges, readOnly
  } = state

  if (dialog === 'merge' && repoInfo) {
    const methods = allowedMergeOptions(repoInfo)
    const mergeOpts = repoInfo.viewerPermission === 'ADMIN' ? [...methods, ...ADMIN_MERGE_OPTIONS] : methods
    return (
      <OptionPicker
        title={`Merge PR #${prNumber}: ${sanitize(prMeta?.title || '')}  (${mergeStatusLine(prMeta, null)})`}
        options={mergeOpts}
        initialIndex={preferredMergeIndex(methods, repo)}
        promptText="Commit message (optional, Enter to skip)"
        promptKey="e"
        onSubmit={submitMerge}
        onCancel={() => setDialog(null)}
      />
    )
  }

  if (dialog === 'merge-confirm' && mergeChoice) {
    const admin = mergeChoice.strategy.startsWith('admin-')
    return (
      <ConfirmDialog
        message={`${admin ? 'ADMIN BYPASS: ' : ''}Merge PR #${prNumber} via ${mergeMethodLabel(mergeChoice.strategy)}?${mergeChoice.msg ? `\nMessage: "${sanitize(mergeChoice.msg)}"` : ''}`}
        destructive={true}
        requireText={admin ? String(prNumber) : null}
        onConfirm={confirmMerge}
        onCancel={() => setDialog(null)}
      />
    )
  }

  if (dialog === 'approve-body' || dialog === 'reqchanges-body') {
    const approving = dialog === 'approve-body'
    return (
      <ReviewDialog
        number={prNumber}
        mode={approving ? 'approve' : 'request-changes'}
        onSubmit={(body) => (approving ? submitApproval({ body }) : submitChanges({ body }))}
        onCancel={() => setDialog(null)}
      />
    )
  }

  // The body is chosen by the derived render mode (V1, #597), never by a loading flag: the skeleton
  // only after the 150 ms delay, nothing new before it, and rows stay on screen while a newer head loads.
  if (mode === 'skeleton' || mode === 'pending') return (
    <Box flexDirection="column" flexGrow={1}>
      {mode === 'skeleton' ? <DiffSkeleton prNumber={prNumber} /> : <Box flexGrow={1} />}
      <FooterKeys keys={footerKeys} />
    </Box>
  )
  if (mode === 'error') return (
    <Box flexDirection="column" flexGrow={1} paddingX={1}>
      <FailureNotice failure={classifyGhFailure(error)} />
      <Text color={t.ui.dim}>[{firstActionKey('list.refresh', 'r')}] retry</Text>
    </Box>
  )

  const colWidth = Math.floor(((showTree ? layout.patchWidth : columns) - 2) / 2)
  // visibleHeight is every row the body has: the composer's rows are taken only while one is open (state).
  // With the explorer open the patch gives one row to its file header; the tree has a header of its own.
  const effectiveHeight = Math.max(3, visibleHeight - (showTree ? 1 : 0))
  // No row cap: the window is O(effectiveHeight) however long the diff is. Draft boxes and threads under a
  // line cost rows too, so the window ends where they run out and always holds the cursor.
  const inlineRows = (i) => {
    const r = rows[i]
    const n = r?.newLine ?? r?.oldLine
    if (!r?.filename || n == null) return 0
    const key = `${r.filename}:${n}`
    return draftNotesHeight(draftsByLine.get(key)) + threadHeight(commentsByLine.get(key))
  }
  const win = splitView
    ? { start: scrollOffset, end: scrollOffset + effectiveHeight }
    : fitWindow(rows.length, scrollOffset, cursor, effectiveHeight, inlineRows)
  const visibleRows = rows.slice(win.start, win.end)
  // The same count state used to size the body; a message longer than its rows ends in an ellipsis.
  const noticeHeight = noticeRows(commentStatus, columns)
  const noticeWidth = Math.max(10, columns - 2)
  const noticeCap = noticeHeight * noticeWidth
  const noticeFull = noticeHeight ? sanitizeRaw(commentStatus) : ''
  const noticeText = noticeFull.length > noticeCap ? `${noticeFull.slice(0, noticeCap - 1)}…` : noticeFull
  const noticeLines = Array.from({ length: noticeHeight }, (_, i) => noticeText.slice(i * noticeWidth, (i + 1) * noticeWidth))

  return (
    <Box flexDirection="column" flexGrow={1}>
      {/* One row, always: a long message shrinks and ends in an ellipsis, it never wraps or pushes the other cells. */}
      <Box paddingX={1} height={1} overflow="hidden" justifyContent="space-between">
        <Box flexShrink={0}><Text wrap="truncate" color={t.ui.selected} bold>PR #{prNumber} {diffTitle(readOnly)}{readOnly ? <Text color={t.ui.muted} bold={false}>  read-only</Text> : null}</Text></Box>
        {diffRefreshError && <Box flexShrink={1} marginLeft={1}><Text wrap="truncate" color={t.ci.pending}>⚠ showing cached diff, refresh failed [{firstActionKey('list.refresh', 'r')}] retry</Text></Box>}
        {commentsTruncated && <Box flexShrink={1} marginLeft={1}><Text wrap="truncate" color={t.ci.pending}>⚠ inline comments incomplete: open comments ({firstActionKey('pr.comments', 'v')}) for all</Text></Box>}
        {drafts.length > 0 && <Box flexShrink={0} marginLeft={1}><Text wrap="truncate" color={t.ci.pending}>{drafts.length} {drafts.length === 1 ? 'draft' : 'drafts'}</Text></Box>}
        {splitView && <Box flexShrink={0} marginLeft={1}><Text wrap="truncate" color={t.ui.muted}>[split]</Text></Box>}
        {viewedReady && totalFiles > 0 && (
          <Box flexShrink={0} marginLeft={1}>
            <Text wrap="truncate" color={viewedCount === totalFiles ? t.ci.pass : t.ui.dim}>
              {viewedCount}/{totalFiles} viewed{savingViewedPaths.size ? ' · saving' : ''}
            </Text>
          </Box>
        )}
        {totalFiles > 0 && (
          <Box flexShrink={listError ? 1 : 0} marginLeft={1}>
            <Text wrap="truncate" color={listError ? t.ci.pending : t.ui.dim}>
              file {focusFile + 1} of {totalFiles}{!listComplete && !listError ? ' · listing…' : ''}{listError ? ` · file list incomplete [${firstActionKey('list.refresh', 'r')}] retry` : ''}
            </Text>
          </Box>
        )}
        <Box flexShrink={0} marginLeft={1}><Text wrap="truncate" color={t.ui.dim}>{cursor + 1} / {rows.length}</Text></Box>
      </Box>
      {/* A status or error message gets its own rows, so the header stays one row and the message is readable. */}
      {noticeHeight > 0 && (
        <Box paddingX={1} height={noticeHeight} overflow="hidden" flexDirection="column">
          {noticeLines.map((line, i) => <Text key={i} wrap="truncate" color={t.ci.pass}>{line}</Text>)}
        </Box>
      )}
      {/* A read-only diff never opens a composer; state gives this strip its row. */}
      <EvidenceStrip snapshot={evidence} readOnly={readOnly} prMeta={prMeta} />

      {(ciIncomplete || ciLoading || annotationTotal > 0) && (
        <Box height={1} paddingX={1}>
          <Text color={t.ci.pending} wrap="truncate">
            {ciIncomplete ? `CI incomplete · ${firstActionKey('list.refresh')} retry · ${sanitize(prMeta?.url || '')}/checks`
              : ciLoading ? 'Loading CI annotations…'
                : `CI ${annotationTotal}   ${firstActionKey('diff.next-annotation')} next   ${firstActionKey('diff.prev-annotation')} previous`}
          </Text>
        </Box>
      )}
      <Box flexDirection="row" flexGrow={1} overflow="hidden">
        {/* Explorer (#790): the tree beside the patch; below 61 columns only the focused side is drawn. */}
        {showTree && layout.showTree && (
          <ExplorerTree
            window={treeWindow} cursor={treeCursor} focused={explorerFocus === 'tree'}
            width={layout.treeWidth} divider={layout.split} height={treeViewport}
            selectedRow={treeSelectedRow} fileCount={treeFileCount} totalFiles={totalFiles || 0}
            annotationCounts={annotationCounts} draftCounts={draftCounts}
            viewed={{ states: viewedStates, saving: savingViewedPaths, ready: viewedReady, count: viewedCount }}
          />
        )}
        {/* Diff content */}
        {(!showTree || layout.showPatch) && (
        <Box flexDirection="column" flexGrow={1} overflow="hidden" width={showTree ? layout.patchWidth : undefined} flexShrink={showTree ? 0 : undefined}>
          {showTree && <PatchHeader focused={explorerFocus === 'patch'} width={layout.patchWidth} />}
          {splitView
            ? renderSplitView(rows, scrollOffset, effectiveHeight, cursor, langCache, colWidth, t)
            : visibleRows.map((row, i) => {
                const idx = win.start + i
                const isSelected = idx === cursor
                const isMatch = findQuery ? findMatches.includes(idx) : false
                const lang = langCache.get(row.filename)
                const lineNum = row.newLine ?? row.oldLine
                const lineKey = `${row.filename}:${lineNum}`
                const hasComment = row.filename && lineNum != null &&
                  commentsByLine.has(lineKey)
                const lineDrafts = row.filename && lineNum != null ? draftsByLine.get(lineKey) : null
                return (
                  <Box key={idx} flexDirection="column">
                    <DiffLine row={row} isSelected={isSelected} lang={lang} isMatch={isMatch} t={t} />
                    {lineDrafts && <DraftNotes drafts={lineDrafts} t={t} />}
                    {hasComment && (
                      <Box paddingX={1} flexDirection="column" borderStyle="single" borderColor={t.diff.threadBorder}>
                        <CommentThread comments={commentsByLine.get(lineKey)} t={t} />
                      </Box>
                    )}
                  </Box>
                )
              })
          }
        </Box>
        )}
      </Box>

      {/* Pinned: the row exists whenever the PR has annotations (state counts it), blank off an annotated line. */}
      {annotationTotal > 0 && (
        <Box height={1} paddingX={1}>
          {rows[cursor]?.annotation && <Text color={t.ci.pending} wrap="truncate">CI ! {annotationText(rows[cursor].annotation, (stdout?.columns || 80) - 8)}</Text>}
        </Box>
      )}
      {fileJumpActive && (
        <Box flexDirection="column" borderStyle="round" borderColor={t.ui.selected} paddingX={1} marginX={1}>
          <FuzzySearch
            items={files.map(f => ({ name: f.filename }))}
            searchFields={['name']}
            onSubmit={(item) => {
              jumpToFile(item.name)
              setFileJumpActive(false)
            }}
            onCancel={() => setFileJumpActive(false)}
          />
        </Box>
      )}

      {aiReviewLoading && (
        <Box borderStyle="round" borderColor={t.ui.selected} paddingX={2} marginX={1}>
          <Text color={t.ui.muted}>Analyzing diff with Claude…</Text>
        </Box>
      )}

      {aiReviewError && (
        <Box borderStyle="round" borderColor={t.ci.fail} paddingX={2} marginX={1}>
          <Text color={t.ci.fail}>{sanitizeRaw(aiReviewError)}</Text>
        </Box>
      )}

      {aiReview && (
        <AIReviewPane
          suggestions={aiReview.suggestions}
          summary={aiReview.summary}
          provenance={aiReview.secondOpinion}
          onJumpTo={handleAiJumpTo}
          onPost={handleAiPost}
          onClose={() => { setAiReview(null); setAiReviewError(null); setAiPostStatus(null) }}
          postStatus={aiPostStatus}
          onOpenEditor={openEditorSync}
        />
      )}

      {findActive && (
        <Box borderStyle="round" borderColor={t.ui.selected} paddingX={1} marginX={1}>
          <Text color={t.ui.dim}>/</Text>
          <TextInput
            value={findQuery}
            onChange={setFindQuery}
            focus={true}
          />
          <Text color={t.ui.dim}>  {findMatches.length > 0 ? `${findMatches.indexOf(cursor) + 1 || '?'}/${findMatches.length}` : 'no matches'}  [n/N] jump  [Enter] done  [Esc] clear</Text>
        </Box>
      )}
      {!findActive && findQuery && (
        <Box paddingX={2}>
          <Text color={t.ui.dim}>/ {findQuery}  ({findMatches.length} matches)  [n/N] jump  [/] edit  [Esc] clear</Text>
        </Box>
      )}

      {gotoActive && (
        <Box borderStyle="round" borderColor={t.ui.selected} paddingX={1} marginX={1}>
          <Text color={t.ui.dim}>:</Text>
          <TextInput
            value={gotoInput}
            onChange={setGotoInput}
            focus={true}
          />
          <Text color={t.ui.dim}>  go to line — [Enter] jump  [Esc] cancel</Text>
        </Box>
      )}

      {draftsOpen && (
        <DraftsSheet
          drafts={drafts} rows={rows} files={files} listComplete={listComplete} cursorRow={rows[cursor]}
          host={draftHost()} repo={repo} prNumber={prNumber}
          onDraftsChange={setDrafts} onJump={jumpToDraft} onClose={() => setDraftsOpen(false)}
        />
      )}

      {compose && (() => {
        const row = rows[cursor]
        if (compose.mode === 'delete') {
          return (
            <Box flexDirection="column" borderStyle="round" borderColor={t.ci.fail} paddingX={1}>
              <Text color={t.ci.fail} bold>Delete comment?</Text>
              <Text color={t.ui.dim} wrap="truncate">  "{sanitizeRaw(compose.commentBody).slice(0, 70)}"</Text>
              <Text color={t.ui.dim}>[y] confirm  [n / Esc] cancel</Text>
            </Box>
          )
        }
        if (compose.mode === 'draft') {
          return (
            <Box flexDirection="column" borderStyle="round" borderColor={t.ci.pending} paddingX={1} marginX={1}>
              <Box gap={1}>
                <Text color={t.ci.pending} bold>Local draft</Text>
                <Text color={t.ui.dim} wrap="truncate">{sanitizePath(compose.path)}:{compose.line} {compose.side}</Text>
              </Box>
              <Box>
                {!compose.body && <Text color={t.ui.dim} italic>Type your note. Saved on this machine, not sent.</Text>}
                <TextInput value={compose.body} onChange={(v) => setCompose(c => ({ ...c, body: v }))} focus={!compose.confirmDiscard} {...multi(columns, compose.mode)} />
              </Box>
              <ComposerFooter compose={compose} t={t}>Enter new line  ·  Ctrl+G save locally  ·  Ctrl+E editor  ·  Esc cancel</ComposerFooter>
            </Box>
          )
        }
        if (compose.mode === 'reply') {
          return (
            <Box flexDirection="column" borderStyle="round" borderColor={t.diff.threadBorder} paddingX={1}>
              <Text color={t.ui.muted} bold>Reply to thread</Text>
              <Box>
                <TextInput
                  value={compose.body}
                  onChange={(v) => setCompose(c => ({ ...c, body: v }))}
                  focus={!compose.confirmDiscard}
                  placeholder="Type your reply…"
                  {...multi(columns, compose.mode)}
                />
              </Box>
              <ComposerFooter compose={compose} t={t}>Enter new line  ·  Ctrl+G send  ·  Ctrl+E editor  ·  Esc cancel</ComposerFooter>
            </Box>
          )
        }
        if (compose.mode === 'edit') {
          return (
            <Box flexDirection="column" borderStyle="round" borderColor={t.diff.threadBorder} paddingX={1}>
              <Text color={t.ui.muted} bold>Edit comment</Text>
              <TextInput value={compose.body} onChange={(v) => setCompose(c => ({ ...c, body: v }))} focus={true} {...multi(columns, compose.mode)} />
              <Text color={t.ui.dim} wrap="truncate">Enter new line  ·  Ctrl+G save  ·  Ctrl+E editor  ·  Esc cancel</Text>
            </Box>
          )
        }
        // mode === 'new'
        return (
          <Box flexDirection="column"
            borderStyle="round" borderColor={t.diff.threadBorder}
            paddingX={1} marginX={1} marginBottom={0}>
            <Box gap={1}>
              <Text color={t.ui.dim}>❯ Line {row?.newLine ?? row?.oldLine}</Text>
              <Text color={t.diff.ctxFg} wrap="truncate">{expandTabs(row?.text || '').slice(0, 60)}</Text>
            </Box>
            <Box gap={3}>
              {COMMENT_TYPES.map(type => {
                const isActive = compose.commentType === type
                return (
                  <Text key={type} color={isActive ? t.ui.selected : t.ui.dim} bold={isActive}>
                    {isActive ? '[' : ' '}{type}{isActive ? ']' : ' '}
                  </Text>
                )
              })}
            </Box>
            <Box>
              {!compose.body && <Text color={t.ui.dim} italic>Type your comment. Ctrl+E for $EDITOR.</Text>}
              <TextInput value={compose.body} onChange={(v) => setCompose(c => ({ ...c, body: v }))} focus={!compose.confirmDiscard} {...multi(columns, compose.mode)} />
            </Box>
            <ComposerFooter compose={compose} t={t}>Tab type  ·  Enter new line  ·  Ctrl+G submit  ·  Ctrl+E editor  ·  Esc cancel</ComposerFooter>
          </Box>
        )
      })()}
      <FooterKeys keys={footerKeys} />
    </Box>
  )
}
