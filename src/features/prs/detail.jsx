// @ts-nocheck
// TODO(#197): PR detail view has legacy Ink prop inference noise pending typed props.
/**
 * src/features/prs/detail.jsx — PR detail controller, navigation and dialogs
 * Scrollable view: j/k to scroll, gg/G top/bottom, / to search body
 */

import { logSwallowed } from '../../contain.js'
import React, { useState, useContext, useMemo, useRef } from 'react'
import { openUrl } from '../../services/platform.js'
import { Box, Text, useStdout } from 'ink'
import { useActionResolver, useKeymapInput } from '../../config/keymap.js'
import { useGh } from '../../hooks/useGh.js'
import { usePrefetchPRDiff } from './diff/prefetch.js'
import {
  getPR,
  getRepoInfo, getPRChecks, getBranchProtection,
  getCheckRunAnnotations,
} from '../../executor.js'
// Writes are declared (R3 #481): each marks the reads it changes stale and the mounted views on them
// revalidate in the background, so no success path here refetches by hand.
import {
  enableAutoMergeDeclared, disableAutoMergeDeclared, mergePRDeclared, closePRDeclared,
  markPRReadyDeclared, convertPRToDraftDeclared, editPRBaseDeclared, reviewPRDeclared, rerunCheckRunDeclared,
} from '../../data/mutations/prs.js'
import { OptionPicker } from '../../components/dialogs/OptionPicker.jsx'
import { ConfirmDialog } from '../../components/dialogs/ConfirmDialog.jsx'
import { ReviewDialog } from '../../components/dialogs/ReviewDialog.jsx'
import { LogViewer } from '../../components/dialogs/LogViewer.jsx'
import { AppContext } from '../../context.js'
import { useKeyScope } from '../../keyscope.js'
import { useTheme } from '../../theme.js'
import { sanitize, sanitizePath, sanitizeRaw, TextInput } from '../../utils.js'
import { Spinner } from '../../components/Spinner.jsx'
import { FailureNotice } from '../../components/FailureNotice.jsx'
import { classifyGhFailure, getFailedLog } from '../../executor.js'
import { extractExcerpt, annotationLines } from './ci-log.js'
import { toLogLines } from '../actions/log-lines.js'
import { WhyRed } from './WhyRed.jsx'
import { PRDetailSkeleton } from '../../components/Skeleton.jsx'
import { deriveRenderMode } from '../../data/renderMode.js'
import { FetchCell } from './FetchCell.jsx'
import { openInEditor, editorLabel } from '../../editor.js'
import { loadConfig } from '../../config.js'
import { firstActionKey, hintLine } from '../../config/actions.js'

import { usePendingWrite } from '../../hooks/usePendingWrite.js'
import { autoMergeOption, canToggleAutoMergeFromList } from './list-row.jsx'
import { allowedMergeOptions, ADMIN_MERGE_OPTIONS, mergeMethodLabel, preferredMergeIndex, mergeStatusLine, rememberMergeMethod } from './merge-methods.js'
import { LabelDialog, AssigneeDialog, ReviewerDialog } from './list-dialogs.jsx'
import { CollisionRadar } from './collisions/view.jsx'
import { PRDetailHeader } from './detail/Header.jsx'
import { buildContentRows } from './detail/content-rows.jsx'
import { sortChecks } from './detail/Checks.jsx'
import { ClaimsView } from './ClaimsView.jsx'
import { EvidenceView } from './EvidenceView.jsx'

const _editorCfg = loadConfig().editor

export function PRDetail({ prNumber, repo, baseRefName: rowBaseRefName, entry, onBack, onOpenDiff, onOpenStory, onOpenConflict, onOpenActions, onViewComments, onPaneState, returnTo, onReturn }) {
  useKeyScope('view')
  const { t } = useTheme()
  const { stdout } = useStdout()
  const cols    = stdout?.columns || 80
  const termRows = stdout?.rows    || 24

  const { data: pr, loading, isLoading, isFetching, skeletonDue, error, refetch } = useGh(getPR, [repo, prNumber])
  // The body is chosen by the derived mode, never by `loading`: data (or the list seed) stays on screen
  // through a revalidate and under an error; background activity shows in the fixed-width state-line cell.
  const mode = deriveRenderMode({ data: pr, error, isLoading: Boolean(isLoading ?? loading), skeletonDue })
  // The diff's first request, fetched at low priority while the detail is read (#482).
  usePrefetchPRDiff(repo, prNumber, 0)
  const { data: repoInfo } = useGh(getRepoInfo, [repo], { ttl: 300_000 })
  const { data: checks }   = useGh(getPRChecks, [repo, prNumber], { ttl: 30_000 })
  // The list row already knows the base branch: ask for protection now instead of after getPR (#452).
  const baseBranch = pr?.baseRefName || rowBaseRefName || ''
  const { data: protection } = useGh(getBranchProtection, [repo, baseBranch], { ttl: 300_000 })

  const [scrollY, setScrollY] = useState(0)
  const [dialog, setDialog]   = useState(null)
  const [adminMergeMsg, setAdminMergeMsg] = useState('')
  const [mergeChoice, setMergeChoice] = useState(null) // { strategy, msg } awaiting confirmation
  const [rerunCheck, setRerunCheck] = useState(null) // check awaiting re-run confirmation
  const [searching, setSearching] = useState(false)
  const [searchText, setSearchText] = useState('')
  // Typed characters (search text, base branch) must never trigger actions.
  useKeyScope('input', searching || dialog === 'base')
  const resolveAction = useActionResolver(['global', 'pr-detail'])
  const resolveChecksAction = useActionResolver(['pr-checks'])
  const [statusMsg, setStatusMsg] = useState(null)
  const [baseInput, setBaseInput] = useState('')
  const [checkCursor, setCheckCursor] = useState(null) // null = checks mode off, number = active
  const checkCursorRef = useRef(null)
  const [checkLogLines, setCheckLogLines] = useState([])
  const [checkLogExcerpt, setCheckLogExcerpt] = useState(null)
  const [checkLogLoading, setCheckLogLoading] = useState(false)

  const showStatus = (msg, isError = false, sticky = false) => {
    setStatusMsg({ msg, isError, persist: isError })
    if (!isError && !sticky) setTimeout(() => setStatusMsg(null), 3000)
  }
  const { run: runWrite } = usePendingWrite((msg) => showStatus(msg, false, true))

  useKeyScope('dialog', !!dialog)

  const contentRows = useMemo(
    () => pr ? buildContentRows(pr, checks, protection, cols, t, checkCursor) : [],
    [pr, checks, protection, cols, t, checkCursor]
  )

  const allChecksForNav = useMemo(() => sortChecks(checks, pr), [checks, pr])

  // Tell the footer which actions can run for this PR (registry preconditions).
  const hasChecks = allChecksForNav.length > 0
  const hasFailingChecks = allChecksForNav.some(c => /failure|error|timed_out/i.test(c.conclusion || c.status || c.state || ''))
  React.useEffect(() => {
    if (!onPaneState || !pr) return undefined
    onPaneState({ actionCtx: { prOpen: pr.state === 'OPEN', isDraft: !!pr.isDraft, hasChecks, hasFailingChecks } })
    return () => onPaneState({ actionCtx: undefined })
  }, [onPaneState, pr?.state, pr?.isDraft, hasChecks, hasFailingChecks]) // eslint-disable-line react-hooks/exhaustive-deps

  const filteredRows = useMemo(() => {
    if (!searchText) return contentRows
    const q = searchText.toLowerCase()
    return contentRows.filter(r => {
      if (!r.id.startsWith('body-')) return true
      // extract text from body row props
      const el = r.el
      const text = el?.props?.children?.props?.children
      if (typeof text === 'string') return text.toLowerCase().includes(q)
      return true
    })
  }, [contentRows, searchText])

  // Fixed header takes 3 rows, hint line 1, so content window is rows - 3 - 1 - 2(statusbar+footer)
  const visibleHeight = Math.max(3, termRows - 8)
  const maxScroll     = Math.max(0, filteredRows.length - visibleHeight)
  const visibleRows   = filteredRows.slice(scrollY, scrollY + visibleHeight)

  // A failed opener is reported, never swallowed (#463).
  const openCheckInBrowser = async (check, note = '') => {
    if (!check?.url) { showStatus('This check has no URL to open', true); return }
    const opened = await openUrl(check.url)
    if (opened) { if (note) showStatus(note); return }
    showStatus(`✗ Could not open ${sanitize(check.url)} in the browser`, true)
  }

  const openCheckLogs = async (check) => {
    if (!check?.id) {
      openCheckInBrowser(check)
      return
    }
    setCheckLogLoading(true)
    setCheckLogExcerpt(null)
    setDialog('check-logs')
    const annotationsPromise = getCheckRunAnnotations(repo, check.id)
    let note = null
    // A failed check opens on the failure excerpt of its job's log (#463); `f` shows the full failed-step
    // log, with the check's annotations first. Other checks show their annotations.
    if (/failure|error/i.test(check.conclusion || check.status || check.state || '')) {
      try {
        const log = await getFailedLog(repo, { jobId: check.id })
        const excerpt = log.state === 'ok' ? extractExcerpt(log.text) : null
        if (excerpt) {
          const annotations = await annotationsPromise.catch(() => [])
          setCheckLogLines([...(annotations?.length ? [...annotationLines(annotations), ''] : []), ...toLogLines(log.text)])
          setCheckLogExcerpt({ state: 'ok', detail: '', excerpt })
          setCheckLogLoading(false)
          return
        }
        note = { state: log.state === 'ok' ? 'empty' : log.state, detail: log.detail || 'The failed-step log has no content', excerpt: null }
      } catch {
        note = { state: 'unavailable', detail: 'Could not fetch the failed-step log', excerpt: null }
      }
      setCheckLogExcerpt(note)
    }
    try {
      const annotations = await annotationsPromise
      if (!annotations || annotations.length === 0) {
        // No annotations — fall back to opening in browser
        setDialog(null)
        setCheckLogExcerpt(null)
        setCheckLogLoading(false)
        openCheckInBrowser(check, 'No annotations for this check; opened it in the browser')
        return
      }
      setCheckLogLines(annotationLines(annotations))
    } catch (err) {
      setCheckLogLines([`Error loading annotations: ${sanitizeRaw(err.message)}`])
    }
    setCheckLogLoading(false)
  }

  // Smart Enter from the list (#314): land on the failed check's log, or on the conflict summary, once.
  const entryDone = useRef(false)
  React.useEffect(() => {
    if (entryDone.current || !entry || !pr) return
    if (entry === 'conflict') {
      entryDone.current = true
      const row = filteredRows.findIndex(r => r.id === 'merge-hdr')
      if (row >= 0) setScrollY(Math.min(row, maxScroll))
      return
    }
    if (entry === 'checks-log') {
      if (!Array.isArray(checks)) return // checks still loading
      entryDone.current = true
      const failing = allChecksForNav.findIndex(c => /failure|error/i.test(c.conclusion || c.status || c.state || ''))
      if (failing < 0) { showStatus('No failing check to open'); return }
      // Open the log without entering checks mode: Esc from the log lands on the plain
      // detail, where d, v and the other detail keys work at once.
      openCheckLogs(allChecksForNav[failing])
    }
  }) // eslint-disable-line react-hooks/exhaustive-deps

  useKeymapInput((input, key) => {
    if (statusMsg?.persist) { setStatusMsg(null) }

    // Search mode captures all typing
    if (searching) {
      if (key.escape) { setSearching(false); setSearchText(''); return }
      if (key.return) { setSearching(false); return }
      if (key.backspace || key.delete) { setSearchText(s => s.slice(0, -1)); return }
      if (input && !key.ctrl && !key.meta) { setSearchText(s => s + input); return }
      return
    }

    if (dialog === 'base') {
      if (key.escape) { setDialog(null); setBaseInput(''); return }
      return
    }
    if (dialog) return

    // ── Checks navigation mode ─────────────────────────────────────────────
    const activeCheckCursor = checkCursor ?? checkCursorRef.current
    if (activeCheckCursor !== null) {
      const id = resolveChecksAction(input, key)
      const check = allChecksForNav[activeCheckCursor]
      if (id === 'check.exit') { checkCursorRef.current = null; setCheckCursor(null); return }
      if (id === 'pr.why-red') { setDialog('why-red'); return }
      if (id === 'cursor.down') {
        setCheckCursor(c => {
          // Never below 0: a refetch can leave no checks for a moment while checks mode is on.
          const next = Math.max(0, Math.min(allChecksForNav.length - 1, c + 1))
          checkCursorRef.current = next
          return next
        })
        return
      }
      if (id === 'cursor.up') {
        setCheckCursor(c => {
          const next = Math.max(0, c - 1)
          checkCursorRef.current = next
          return next
        })
        return
      }
      if (id === 'check.open-browser' && check) { openCheckInBrowser(check); return }
      if (id === 'check.log' && check) { openCheckLogs(check); return }
      if (id === 'check.rerun' && check?.id) { setRerunCheck(check); setDialog('rerun-check'); return }
      // Any other key leaves checks mode and acts as a detail key, so d still opens the diff.
      checkCursorRef.current = null
      setCheckCursor(null)
    }

    const id = resolveAction(input, key)
    const open = pr && pr.state === 'OPEN'

    if (id === 'list.refresh') { refetch(); return }
    // Seeded from the list row (#481): body, reviews and files are still loading, so anything
    // that needs them waits for the real PR rather than acting on a partial one.
    if (pr?.partial && String(id).startsWith('pr.') && id !== 'pr.open-browser') {
      showStatus('Loading PR details...')
      return
    }
    if (id === 'pr.diff' && pr) { onOpenDiff(pr); return }
    if (id === 'pr.collisions' && pr) { setDialog('collisions'); return }
    if (id === 'pr.story' && pr && onOpenStory) { onOpenStory(pr); return }
    if (id === 'pr.comments' && onViewComments) { onViewComments(); return }
    if (id === 'pr.claims' && pr) { setDialog('claims'); return }
    if (id === 'pr.evidence' && pr) { setDialog('evidence'); return }
    if (id === 'pr.open-browser' && pr?.url) {
      openUrl(pr.url)
      return
    }
    if (id === 'pr.approve' && open) { setDialog('approve-body'); return }
    if (id === 'pr.request-changes' && open) { setDialog('reqchanges-body'); return }

    // open the first changed file of this PR in the local editor
    if (id === 'pr.open-editor' && pr) {
      const files = pr.files || []
      if (files.length > 0) {
        openInEditor(files[0].path, 1, _editorCfg).catch(err => logSwallowed('prs.detail.open-editor', err))
      }
      return
    }

    if (id === 'pr.labels') { setDialog('labels'); return }
    if (id === 'pr.assignees') { setDialog('assignees'); return }
    if (id === 'pr.reviewers' && open) { setDialog('reviewers'); return }
    if (id === 'pr.conflicts' && open && onOpenConflict && pr.mergeable === 'CONFLICTING') {
      onOpenConflict()
      return
    }
    // on a clean PR → jump to Actions pane filtered to this branch
    if (id === 'pr.conflicts' && pr && onOpenActions && pr.mergeable === 'MERGEABLE') {
      onOpenActions(pr.headRefName)
      return
    }
    // Why is CI red? (#359): failing check, log excerpt, PR-changed lines, base-branch history
    if (id === 'pr.why-red') {
      if (allChecksForNav.length === 0) { showStatus('No CI checks for this PR'); return }
      setDialog('why-red')
      return
    }
    // enter checks navigation mode
    if (id === 'pr.checks') {
      if (allChecksForNav.length === 0) {
        showStatus('No CI checks for this PR')
        return
      }
      // Start at first failing check, or 0
      const firstFailing = allChecksForNav.findIndex(c => /failure|error/i.test(c.conclusion || c.status || c.state || ''))
      const startIdx = firstFailing >= 0 ? firstFailing : 0
      checkCursorRef.current = startIdx
      setCheckCursor(startIdx)
      // Scroll to checks section
      const checksRow = filteredRows.findIndex(r => r.id === 'checks-hdr')
      if (checksRow >= 0) setScrollY(Math.min(checksRow, maxScroll))
      return
    }
    if (id === 'list.search') { setSearching(true); setSearchText(''); return }
    if (id === 'pr.merge' && open) {
      // The picker is built from repoInfo (allowed methods, admin rights): never open it before that loads.
      if (!repoInfo) { showStatus('Loading repository settings… try again in a moment'); return }
      setDialog('merge'); return
    }
    if (id === 'pr.close' && open) { setDialog('close'); return }
    if (id === 'pr.draft' && open) { setDialog('draft'); return }
    if (id === 'pr.base' && open) { setDialog('base'); return }
    if (id === 'pr.auto-merge' && open && !pr.isDraft) { setDialog('auto-merge'); return }
    // If a search filter is active, Esc clears it first (second Esc exits)
    if (id === 'app.back' && searchText) { setSearchText(''); setScrollY(0); return }
    if (id === 'app.back') { onBack(); return }

    if (id === 'cursor.top') { setScrollY(0); return }
    if (id === 'cursor.bottom') { setScrollY(maxScroll); return }
    if (id === 'cursor.down') { setScrollY(s => Math.min(maxScroll, s + 1)); return }
    if (id === 'cursor.up')   { setScrollY(s => Math.max(0, s - 1)); return }
  })

  // ── Loading / Error ────────────────────────────────────────────────────────

  if (mode === 'skeleton') return <PRDetailSkeleton />
  if (mode === 'pending') return null

  if (mode === 'error') {
    return (
      <Box flexDirection="column" flexGrow={1} paddingX={2} paddingY={1}>
        <FailureNotice failure={classifyGhFailure(error)} />
        <Text color={t.ui.dim}>[{firstActionKey('list.refresh', 'r')}] retry</Text>
      </Box>
    )
  }

  if (!pr) return null

  // ── Dialogs ────────────────────────────────────────────────────────────────

  if (dialog === 'merge' && repoInfo) {
    // Options are fixed once repoInfo is loaded, so they never change under the cursor, and only admins see bypass.
    const methods = allowedMergeOptions(repoInfo)
    const baseOpts = canToggleAutoMergeFromList(pr) ? [...methods, autoMergeOption(pr)] : methods
    const mergeOpts = repoInfo.viewerPermission === 'ADMIN' ? [...baseOpts, ...ADMIN_MERGE_OPTIONS] : baseOpts
    return (
      <OptionPicker
        title={`Merge PR #${pr.number}: ${sanitize(pr.title)}  (${mergeStatusLine(pr, checks)})`}
        options={mergeOpts}
        initialIndex={preferredMergeIndex(methods, repo)}
        promptText="Commit message (optional, Enter to skip)"
        promptKey="e"
        onSubmit={(val) => {
          const strategy = typeof val === 'object' ? val.value : val
          const msg = typeof val === 'object' ? val.text : undefined
          if (strategy === 'auto-merge') { setDialog('auto-merge'); return }
          rememberMergeMethod(repo, strategy)
          // Choosing a method never merges by itself: a confirm (default No) always follows.
          setMergeChoice({ strategy, msg })
          setDialog('merge-confirm')
        }}
        onCancel={() => setDialog(null)}
      />
    )
  }

  if (dialog === 'merge-confirm' && mergeChoice) {
    const { strategy, msg } = mergeChoice
    const admin = strategy.startsWith('admin-')
    return (
      <ConfirmDialog
        message={`${admin ? 'ADMIN BYPASS: ' : ''}Merge PR #${pr.number} via ${mergeMethodLabel(strategy)}?${msg ? `\nMessage: "${sanitize(msg)}"` : ''}`}
        destructive={true}
        requireText={admin ? String(pr.number) : null}
        onConfirm={() => {
          setDialog(null)
          runWrite(`Merging #${pr.number}`, () => mergePRDeclared(repo, pr.number, strategy, msg, { allowAdmin: admin })
            .then(() => { showStatus(`✓ Merged PR #${pr.number}`) }, err => showStatus(`✗ Merge failed: ${sanitize(err.message)}`, true)))
        }}
        onCancel={() => setDialog(null)}
      />
    )
  }

  if (dialog === 'rerun-check' && rerunCheck) {
    return (
      <ConfirmDialog
        message={`Re-run check ${sanitize(rerunCheck.name || String(rerunCheck.id))}?`}
        onConfirm={() => {
          const check = rerunCheck
          setDialog(null)
          runWrite(`Re-running ${check.name}`, () => rerunCheckRunDeclared(repo, prNumber, check.id)
            .then(() => showStatus(`↺ Re-run triggered for ${check.name}`))
            .catch(err => showStatus(`✗ Re-run failed: ${err.message}`, true)))
        }}
        onCancel={() => setDialog(null)}
      />
    )
  }

  if (dialog === 'auto-merge' && pr) {
    const disabling = !!pr.autoMergeRequest
    return (
      <ConfirmDialog
        message={`${disabling ? 'Disable' : 'Enable'} auto-merge on PR #${pr.number}: ${sanitize(pr.title)}?`}
        onConfirm={() => {
          setDialog(null)
          const request = () => disabling
            ? disableAutoMergeDeclared(repo, prNumber)
            : enableAutoMergeDeclared(repo, prNumber, repoInfo?.squashMergeAllowed ? 'squash' : 'merge')
          // Success or failure, the declared write revalidates this PR (a failed toggle may have half-applied).
          runWrite(`${disabling ? 'Disabling' : 'Enabling'} auto-merge on #${pr.number}`, () => request()
            .then(() => { showStatus(disabling ? '✓ Auto-merge disabled' : '⟳ Auto-merge enabled') })
            .catch(err => { showStatus(`✗ Auto-merge failed: ${sanitize(err.message)}`, true) }))
        }}
        onCancel={() => setDialog(null)}
      />
    )
  }

  if (dialog === 'close') {
    return (
      <ConfirmDialog
        message={`Close PR #${pr.number}: ${sanitize(pr.title)}?`}
        destructive={true}
        onConfirm={async () => {
          setDialog(null)
          await runWrite(`Closing #${pr.number}`, async () => {
            try { await closePRDeclared(repo, pr.number); showStatus(`✓ Closed PR #${pr.number}`) }
            catch (err) { showStatus(`✗ Close failed: ${err.message}`, true) }
          })
        }}
        onCancel={() => setDialog(null)}
      />
    )
  }

  if (dialog === 'draft') {
    const DRAFT_OPTIONS = pr.isDraft
      ? [{ value: 'ready', label: 'Mark ready for review', description: 'Remove draft status' }]
      : [
          { value: 'ready', label: 'Mark ready for review', description: 'Remove draft status' },
          { value: 'draft', label: 'Convert to draft', description: 'Mark as work in progress' },
        ]
    return (
      <OptionPicker
        title={`PR #${pr.number}: Change draft state`}
        options={DRAFT_OPTIONS}
        onSubmit={async (val) => {
          const action = typeof val === 'object' ? val.value : val
          setDialog(null)
          await runWrite(`Updating #${pr.number}`, async () => {
            try {
              if (action === 'ready') await markPRReadyDeclared(repo, pr.number)
              else await convertPRToDraftDeclared(repo, pr.number)
              showStatus(action === 'ready' ? '✓ Marked ready for review' : '✓ Converted to draft')
            } catch (err) { showStatus(`✗ Failed: ${err.message}`, true) }
          })
        }}
        onCancel={() => setDialog(null)}
      />
    )
  }

  if (dialog === 'base') {
    return (
      <Box flexDirection="column" flexGrow={1} paddingX={2} paddingY={1}>
        <Text color={t.ui.selected} bold>Change base branch</Text>
        <Text color={t.ui.dim}>Current: {sanitizePath(pr.baseRefName)}</Text>
        <Box marginTop={1} gap={1}>
          <Text color={t.ui.muted}>New base: </Text>
          <TextInput
            value={baseInput}
            onChange={setBaseInput}
            placeholder={sanitizePath(pr.baseRefName)}
            focus={true}
            onEnter={async () => {
              const newBase = baseInput.trim()
              if (!newBase || newBase === pr.baseRefName) { setDialog(null); return }
              setDialog(null)
              await runWrite(`Changing base of #${pr.number}`, async () => {
                try {
                  await editPRBaseDeclared(repo, pr.number, newBase)
                  showStatus(`✓ Base branch changed to ${newBase}`)
                } catch (err) { showStatus(`✗ Failed: ${err.message}`, true) }
              })
            }}
          />
        </Box>
        <Box marginTop={1}>
          <Text color={t.ui.dim}>[Enter] confirm  [Esc] cancel</Text>
        </Box>
      </Box>
    )
  }

  if (dialog === 'approve-body' || dialog === 'reqchanges-body') {
    const approving = dialog === 'approve-body'
    return (
      <ReviewDialog
        number={pr.number}
        mode={approving ? 'approve' : 'request-changes'}
        onSubmit={async (body) => {
          setDialog(null)
          await runWrite(approving ? `Approving #${pr.number}` : `Requesting changes on #${pr.number}`, async () => {
            try {
              await reviewPRDeclared(repo, pr.number, approving ? 'approve' : 'request-changes', body)
              showStatus(approving ? `✓ Approved PR #${pr.number}` : `✓ Requested changes on PR #${pr.number}`)
            } catch (err) { showStatus(`✗ ${err.message}`, true) }
          })
        }}
        onCancel={() => setDialog(null)}
      />
    )
  }

  if (dialog === 'labels') {
    return <LabelDialog repo={repo} pr={pr} runWrite={runWrite} onClose={() => setDialog(null)} onError={(err) => { setDialog(null); showStatus(`✗ Label update failed: ${sanitize(err.message)}`, true) }} />
  }

  if (dialog === 'assignees') {
    return <AssigneeDialog repo={repo} pr={pr} runWrite={runWrite} onClose={() => setDialog(null)} onError={(err) => { setDialog(null); showStatus(`✗ Assignee update failed: ${sanitize(err.message)}`, true) }} />
  }

  if (dialog === 'reviewers') {
    return <ReviewerDialog repo={repo} pr={pr} runWrite={runWrite} onClose={() => setDialog(null)} onError={(err) => { setDialog(null); showStatus(`✗ Reviewer update failed: ${sanitize(err.message)}`, true) }} />
  }

  if (dialog === 'why-red') {
    return (
      <WhyRed
        repo={repo}
        prNumber={pr.number}
        baseBranch={pr.baseRefName || rowBaseRefName || ''}
        checks={allChecksForNav}
        onClose={() => setDialog(null)}
        onOpenDiff={() => { setDialog(null); onOpenDiff(pr) }}
      />
    )
  }

  if (dialog === 'collisions') {
    return <CollisionRadar repo={repo} prNumber={prNumber} onClose={() => setDialog(null)} />
  }

  if (dialog === 'claims') {
    return <ClaimsView pr={pr} repo={repo} onClose={() => setDialog(null)} onOpenDiff={onOpenDiff} />
  }

  if (dialog === 'evidence') {
    return <EvidenceView pr={pr} repo={repo} onClose={() => setDialog(null)} onOpenDiff={onOpenDiff} returnTo={returnTo} onReturn={onReturn} />
  }

  if (dialog === 'check-logs') {
    if (checkLogLoading) {
      return (
        <Box flexDirection="column" flexGrow={1} paddingX={1}>
          <Box gap={1}><Spinner /><Text color={t.ui.muted}>Loading annotations…</Text></Box>
        </Box>
      )
    }
    return (
      <LogViewer
        lines={checkLogLines}
        excerpt={checkLogExcerpt}
        onClose={() => setDialog(null)}
      />
    )
  }

  // ── Detail view ────────────────────────────────────────────────────────────

  return (
    <Box flexDirection="column" flexGrow={1}>

      {/* ── Fixed title header ── */}
      <PRDetailHeader pr={pr} />

      {/* ── Search bar ── */}
      {(searching || searchText) && (
        <Box paddingX={1} gap={1}>
          <Text color={t.ui.dim}>/</Text>
          <Text color={t.ui.selected}>{searchText}</Text>
          {searching && <Text color={t.ui.dim}>█  [Enter] apply  [Esc] cancel</Text>}
          {!searching && searchText && (
            <Text color={t.ui.dim}>  [/] edit  [Esc / q] clear filter</Text>
          )}
        </Box>
      )}

      {/* ── Scrollable content ── */}
      <Box flexDirection="column" flexGrow={1} overflow="hidden">
        {visibleRows.map(row => row.el)}
      </Box>

      {/* ── State line: status, scroll position or a conflict notice. Key hints live in the footer only (#468). ── */}
      <Box paddingX={1} justifyContent="space-between" height={1} overflow="hidden">
        {statusMsg
          ? <Text wrap="truncate" color={statusMsg.isError ? t.ci.fail : t.ci.pass}>{sanitizeRaw(statusMsg.msg)}{statusMsg.persist ? '  [any key to dismiss]' : ''}</Text>
          : error
            // A failed revalidate keeps the PR on screen; the reserved state line carries the notice.
            ? <Box><FailureNotice failure={classifyGhFailure(error)} compact /><Text color={t.ui.dim}>  [{firstActionKey('list.refresh', 'r')}] retry</Text></Box>
            : maxScroll > 0
            ? <Text wrap="truncate" color={t.ui.dim}>{scrollY + 1}–{Math.min(scrollY + visibleHeight, filteredRows.length)} / {filteredRows.length}</Text>
            : pr?.mergeable === 'CONFLICTING'
              ? <Text wrap="truncate" color={t.pr.conflict || t.ci.pending}>{hintLine([['pr.conflicts', 'resolve conflicts']])}</Text>
              : null
        }
        <FetchCell active={Boolean(isFetching)} />
      </Box>
    </Box>
  )
}
