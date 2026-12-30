// @ts-nocheck
/**
 * src/features/prs/diff/state.js — diff loading, navigation, overlays, and action callbacks.
 */

import { logSwallowed } from '../../../contain.js'
import { useState, useMemo, useEffect, useRef, useCallback } from 'react'
import { openUrl } from '../../../services/platform.js'
import { useStdout } from 'ink'
import { useActionResolver, useKeymapInput } from '../../../config/keymap.js'
import { useGh } from '../../../hooks/useGh.js'
import { getDiffAnnotations, getPRDiff, listPRCommentsPage, getRepoInfo } from '../../../executor.js'
import { addPRLineCommentDeclared, replyToCommentDeclared, editPRCommentDeclared, deletePRCommentDeclared, mergePRDeclared, reviewPRDeclared, setFileViewedDeclared } from '../../../data/mutations/prs.js'
import { contextFooterHints, REVIEW_READ_ONLY_BLOCKED } from '../../../ui/actions.js'
import { usePendingWrite } from '../../../hooks/usePendingWrite.js'
import { getAICodeReview, AIError } from '../../../ai/index.js'
import { loadConfig } from '../../../config.js'
import { useKeyScope } from '../../../keyscope.js'
import { sanitize, sanitizePath } from '../../../utils.js'
import { firstActionKey } from '../../../config/actions.js'
import { annotatedDiff, nextAnnotation } from './annotations.js'
import { usePRDiffFiles } from './files.js'
import { rememberMergeMethod } from '../merge-methods.js'
import { openInEditor } from '../../../editor.js'
import { getLang } from './highlight.js'
import { createTreeModel } from './tree-model.js'
import { explorerLayout, explorerOpensByDefault, clampTreeWidth, treeTop, RESIZE_STEP } from './explorer-layout.js'
import { registerExplorerHandler } from '../../../shell/explorerChords.js'
import { useTerminalSize } from '../../../hooks/useTerminalSize.js'

async function loadDiffAnnotations(repo, head, signal) {
  return getDiffAnnotations(repo, head, signal)
}
import { openEditorSync } from './editor.js'
import * as draftStore from '../drafts/store.js'
import { draftHost as currentDraftHost } from './drafts-view.js'
import { contentRows, jumpScroll, noticeRows, overlayRows } from './rows-budget.js'

const _cfg = loadConfig()
const _diffCfg = _cfg.diff
const _editorCfg = _cfg.editor

/** Actions a read-only (review context) diff never runs: writes, the AI review, and the comments view that can write.
 * One list with the footer and `?` help filters (ui/actions.js), so hints and handlers cannot drift. */
export const READ_ONLY_BLOCKED = REVIEW_READ_ONLY_BLOCKED

// The explorer's preferred width, kept for the session so reopening the tree (or another PR's diff)
// restores it. In memory only: the mockup asks for "remember on reopen", not for a config key.
let rememberedTreeWidth = null
// Whether the user last opened or closed the explorer this session; null until they do. It beats
// `[diff].explorer`, so reopening another PR's diff respects their choice.
let rememberedTreeOpen = null
/** Forget the remembered explorer width and open state (tests). */
export function resetExplorerMemory() { rememberedTreeWidth = null; rememberedTreeOpen = null }

/** Keys the tree leaves to the diff-level handlers while it has focus (everything else is consumed). */
const TREE_PASSTHROUGH = new Set(['diff.viewed', 'diff.file-jump', 'list.refresh', 'diff.split', 'pr.open-browser'])

/**
 * Reuse the previous tree input while the file list is unchanged: a patch arriving rebuilds `files`, not the tree.
 * @param {Array} prev tree input from the last render
 * @param {Array} files parsed diff files
 * @returns {Array} `prev` when nothing changed, else new input
 */
function stableTreeFiles(prev, files) {
  const same = prev.length === files.length
    && files.every((f, i) => f.filename === prev[i].path && f.addCount === prev[i].additions && f.delCount === prev[i].deletions)
  return same ? prev : files.map(f => ({ path: f.filename, additions: f.addCount, deletions: f.delCount }))
}

/** Own the diff session, keyboard routing, and mutation lifecycle.
 * @param {object} props
 * @param {number} props.prNumber
 * @param {string} props.repo
 * @param {Function} props.onBack
 * @param {Function} props.onViewComments
 * @param {boolean} [props.readOnly] opened from the review evidence (#127) or a review queue row's story (#177): no write, no AI and no
 *   route to a writing view is reachable; the footer offers only what works
 */
export function useDiffState({ prNumber, repo, onBack, onViewComments, readOnly = false }) {
  useKeyScope('view')
  const { stdout } = useStdout()
  const { columns } = useTerminalSize()
  const terminalRows = stdout?.rows || 24

  // The file list (paths and counts, no patch text) is fetched first and alone so it never queues
  // behind secondary calls on the gh concurrency cap (#451); everything else loads after it lands.
  // File patches then load one at a time around the cursor (#509): no all-or-nothing size gate.
  const [focusFile, setFocusFile] = useState(0)
  const diffFiles = usePRDiffFiles({ repo, prNumber, focusIndex: focusFile })
  const { files, stats: diffStats, mode, refetch, isStale: diffStale } = diffFiles
  const error = diffFiles.error || diffFiles.refreshError
  // Fetched this visit (not merely cached): secondary calls must not race the revalidation. They also
  // wait for the first file's patch, so `d` shows content after one call when the list was prefetched (R4 #482).
  const hasDiff = diffFiles.hasList
  const diffReady = hasDiff && (!diffStale || Boolean(error)) && (diffFiles.firstContent !== false || Boolean(error))
  // Stale data on screen + failed revalidation: keep the diff, surface a banner instead of an error screen.
  const diffRefreshError = diffFiles.refreshError
  const diffError = diffFiles.error

  // The PR detail is read by the file hook (it carries the head SHA the diff is keyed by).
  const prMeta = diffFiles.prMeta
  const { data: repoInfo } = useGh(getRepoInfo, [repo], { ttl: 300_000, enabled: diffReady })
  const headRefOid = /^[0-9a-f]{40}$/.test(prMeta?.headRefOid) ? prMeta.headRefOid : null
  const { data: commentsPage, mutate: mutatePage } = useGh(listPRCommentsPage, [repo, prNumber], { enabled: diffReady })
  const comments = commentsPage?.comments
  // `truncated` rides in the payload next to the list, so an edit of the list keeps it.
  const mutateComments = useCallback((fn) => mutatePage(prev => ({ truncated: false, ...prev, comments: fn(prev?.comments || []) })), [mutatePage])
  // The viewer's Viewed marks (#795) arrive on the file-list pages the diff already reads: no read of their own.
  const { states: viewedStates, pullRequestId: viewedPrId, ready: viewedReady } = diffFiles.viewed
  const viewedCount = useMemo(() => { let n = 0; for (const v of viewedStates.values()) if (v === 'VIEWED') n += 1; return n }, [viewedStates])
  // Paths with a write in flight: a repeat press on one is ignored until it settles.
  const savingViewed = useRef(new Set())
  const [savingViewedPaths, setSavingViewedPaths] = useState(() => new Set())
  // Another PR's diff starts with nothing in flight.
  useEffect(() => { savingViewed.current = new Set(); setSavingViewedPaths(new Set()) }, [repo, prNumber])
  const [cursor, setCursor] = useState(0)
  const [scrollOffset, setScrollOffset] = useState(0)
  const [dialog, setDialog] = useState(null)
  const [mergeChoice, setMergeChoice] = useState(null) // { strategy, msg } awaiting the merge confirm
  const [compose, setCompose] = useState(null)
  // compose types:
  //   new comment: { mode: 'new', commentType, body }
  //   reply:       { mode: 'reply', rootCommentId, body }
  //   edit:        { mode: 'edit', commentId, body }
  //   delete:      { mode: 'delete', commentId, commentBody }
  //   local draft: { mode: 'draft', body, path, line, side } (#800: saved to the draft store, never sent)
  const COMMENT_TYPES = ['comment', 'suggestion', 'request-changes']
  const [commentStatus, setCommentStatus] = useState(null)
  // One status timer: a new message cancels the previous timeout, so a stale timeout
  // can never clear a later (or sticky pending) message.
  const statusTimer = useRef(null)
  useEffect(() => () => { clearTimeout(statusTimer.current) }, [])
  const flash = (msg, ms = 0) => {
    clearTimeout(statusTimer.current)
    setCommentStatus(msg)
    if (ms) statusTimer.current = setTimeout(() => setCommentStatus(null), ms)
  }
  const toggleViewed = (path) => {
    if (!path) return
    const name = sanitizePath(path)
    if (!viewedReady) { flash(diffFiles.listError || error ? `Viewed marks could not be loaded · ${firstActionKey('list.refresh', 'r')} retry` : 'Viewed marks are still loading', 2500); return }
    if (savingViewed.current.has(path)) { flash(`Still saving ${name}`, 2000); return }
    // DISMISSED (changed since viewed) and UNVIEWED both mean "mark it"; only VIEWED unmarks.
    const before = viewedStates.get(path)
    const mark = before !== 'VIEWED'
    const after = mark ? 'VIEWED' : 'UNVIEWED'
    savingViewed.current.add(path)
    setSavingViewedPaths(new Set(savingViewed.current))
    // Optimistic; a failure puts this file's mark back and re-reads the file list (the remote outcome may be
    // ambiguous). A success never re-reads. Nothing retries by itself.
    diffFiles.setViewedEdit(path, after)
    setFileViewedDeclared(viewedPrId, path, mark)
      .then(() => { diffFiles.confirmViewed(path, after); diffFiles.setViewedEdit(path, after) })
      .catch(err => {
        diffFiles.setViewedEdit(path, before ?? null)
        const cause = String(err?.failure?.cause || err?.message || '').replace(/\s+/g, ' ').slice(0, 80)
        flash(`Could not ${mark ? 'mark' : 'unmark'} ${name} viewed · ${firstActionKey('diff.viewed', 'g v')} retry${cause ? ` (${cause})` : ''}`, 5000)
        refetch()
      })
      .finally(() => {
        savingViewed.current.delete(path)
        setSavingViewedPaths(new Set(savingViewed.current))
      })
  }
  const { run: pendingRun } = usePendingWrite((msg) => flash(msg))
  // Resolves true only when fn actually ran (false when ignored as a double submit).
  const runWrite = async (label, fn) => {
    let ran = false
    await pendingRun(label, async () => { ran = true; return fn() })
    return ran
  }
  // Local review drafts (#799/#800): read once per PR, then kept in step with our own writes.
  const draftHost = currentDraftHost()
  const [drafts, setDrafts] = useState([])
  const savingDraft = useRef(false)
  useEffect(() => {
    let live = true
    draftStore.list(draftHost, repo, prNumber)
      .then(r => { if (live) { setDrafts(r.drafts); if (r.warning) flash(sanitize(r.warning), 5000) } })
      .catch(err => { if (live) flash(`Drafts unavailable: ${sanitize(err.message)}`, 5000) })
    return () => { live = false }
  }, [draftHost, repo, prNumber]) // eslint-disable-line react-hooks/exhaustive-deps
  const [draftsOpen, setDraftsOpen] = useState(false)
  const [splitView, setSplitView] = useState(_diffCfg.defaultView === 'split')
  const resolveAction = useActionResolver(['global', 'diff'])
  const resolveConfirm = useActionResolver(['dialog'])

  // Feature: file explorer (#790), a persistent split. `showTree` opens it and `explorerFocus` says which
  // side owns j/k, so the tree and the patch never scroll together. It is not a modal scope: the Ctrl+W
  // chords and Tab are global or diff keys that a dialog/overlay claim would block.
  // It starts open per `[diff].explorer` and the width at mount, with focus on the patch so j/k still scroll the diff.
  const [showTree, setShowTreeState] = useState(() => rememberedTreeOpen ?? explorerOpensByDefault(_diffCfg.explorer, columns))
  const setShowTree = (open) => { rememberedTreeOpen = open; setShowTreeState(open) }
  const [explorerFocus, setExplorerFocus] = useState('patch')
  const treeFocus = showTree && explorerFocus === 'tree'
  const footerKeys = useMemo(
    () => contextFooterHints('prs', 'diff', { readOnly, treeFocus })
      .map(h => (h.label === 'split' && splitView ? { ...h, label: 'unified' } : h)),
    [splitView, readOnly, treeFocus],
  )
  const [treeCursor, setTreeCursor] = useState(0)
  const [treeScroll, setTreeScroll] = useState(0)
  // Folded folders live here, not in the model, so a refresh that rebuilds the tree keeps them.
  const [collapsed, setCollapsed] = useState(() => new Set())
  const [treeWidthPref, setTreeWidthPref] = useState(() => rememberedTreeWidth)

  // Feature: find/search
  const [findQuery, setFindQuery] = useState('')
  const [findActive, setFindActive] = useState(false)

  // Feature: go-to-line
  const [gotoActive, setGotoActive] = useState(false)
  const [gotoInput, setGotoInput] = useState('')

  // Feature: file jump fuzzy search
  const [fileJumpActive, setFileJumpActive] = useState(false)

  // Feature: AI inline code review
  const [aiReview, setAiReview]               = useState(null)
  const [aiReviewLoading, setAiReviewLoading] = useState(false)
  const [aiReviewError, setAiReviewError]     = useState(null)
  const [aiPostStatus, setAiPostStatus]       = useState(null)

  // Suppress global 1-9 tab key handler when any overlay is active
  useKeyScope('dialog', !!(gotoActive || findActive || compose || dialog || fileJumpActive || aiReview || aiReviewLoading))

  // Cleanup transient input states on unmount so they don't bleed into re-mounts
  useEffect(() => () => {
    setFindActive(false)
    setFindQuery('')
    setGotoActive(false)
    setGotoInput('')
    setCompose(null)
  }, [])

  const ciHead = diffFiles.displayedHead || headRefOid
  const ci = useGh(loadDiffAnnotations, [repo, ciHead], { enabled: Boolean(diffReady && ciHead), withSignal: true, ttl: 30_000 })
  const { rows, targets, counts } = useMemo(() =>
    annotatedDiff(files, ci.data?.items, diffFiles.listComplete), [files, ci.data?.items, diffFiles.listComplete])
  const bracketOrigin = useRef(null)
  const pendingJump = useRef(null)

  // filename → language, computed once per diff fetch
  const langCache = useMemo(() => {
    const map = new Map()
    for (const f of files) map.set(f.filename, getLang(f.filename))
    return map
  }, [files])

  const fileStartIndices = useMemo(() =>
    rows.reduce((acc, row, i) => { if (row.type === 'file-header') acc.push(i); return acc }, [])
  , [rows])

  // The file under the cursor decides which patches load (this one and the next few).
  useEffect(() => {
    let index = 0
    for (let i = 0; i < fileStartIndices.length && fileStartIndices[i] <= cursor; i += 1) index = i
    setFocusFile(prev => (prev === index ? prev : index))
  }, [cursor, fileStartIndices])

  // A patch arriving above the cursor changes how many rows precede it; keep the cursor on the
  // same line of the same file instead of letting the view slide.
  const prevLayout = useRef({ starts: fileStartIndices, files, rows })
  useEffect(() => {
    const prev = prevLayout.current
    prevLayout.current = { starts: fileStartIndices, files, rows }
    if (prev.rows === rows) return
    let fi = 0
    for (let i = 0; i < prev.starts.length && prev.starts[i] <= cursor; i += 1) fi = i
    const name = prev.files[fi]?.filename
    const ni = name == null ? -1 : files.findIndex(f => f.filename === name)
    if (ni < 0) return
    // An annotated pending-file note moves to its exact line when the patch arrives.
    const selected = prev.rows[cursor]?.annotation
    if (selected) {
      const jump = pendingJump.current
      const moved = jump?.item === selected && !files[ni].note
      const target = moved
        ? targets[jump.forward ? 'find' : 'findLast'](i => rows[i].annotation.path === selected.path)
        : targets.find(i => rows[i].annotation === selected)
      if (moved) pendingJump.current = null
      if (target != null) {
        setCursor(target)
        setScrollOffset(o => Math.max(0, o + target - cursor))
        return
      }
    }
    const newStart = fileStartIndices[ni]
    const length = (fileStartIndices[ni + 1] ?? rows.length) - newStart
    const next = newStart + Math.min(cursor - prev.starts[fi], Math.max(0, length - 1))
    if (next !== cursor) {
      const delta = next - cursor
      setCursor(next)
      setScrollOffset(o => Math.max(0, o + delta))
    }
  }, [rows]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (pendingJump.current && rows[cursor]?.annotation !== pendingJump.current.item) pendingJump.current = null
  }, [cursor, rows])

  // File tree model: only `model.window()` rows are ever built for the screen.
  const treeInput = useRef([])
  treeInput.current = stableTreeFiles(treeInput.current, files)
  const model = useMemo(() => createTreeModel(treeInput.current, { collapsed }), [treeInput.current, collapsed]) // eslint-disable-line react-hooks/exhaustive-deps
  const layout = explorerLayout({ columns, focus: explorerFocus, preferred: treeWidthPref })
  // The body takes every row the header, footer, strips and the open overlay leave (EXP-1): nothing is held back
  // for a composer that is not open. The CI strip and the annotation detail row keep a fixed place.
  const annotationTotal = ci.data?.items?.length || 0
  const ciRow = Boolean(ciHead && ci.loading) || Boolean(ci.error || ci.data?.incomplete) || annotationTotal > 0
  const visibleHeight = contentRows({
    terminalRows, ciRow, annotationRow: annotationTotal > 0, evidenceRow: readOnly,
    notice: noticeRows(commentStatus, columns),
    overlay: overlayRows({
      columns, compose, draftsOpen, findActive, findQuery, gotoActive,
      otherOverlay: Boolean(fileJumpActive || aiReview || aiReviewLoading || aiReviewError),
    }),
  })
  // The tree has a title row and a status row of its own.
  const treeViewport = Math.max(1, visibleHeight - 2)
  const treeTotal = model.total
  const treeSelected = Math.max(0, Math.min(treeCursor, treeTotal - 1))
  const treeFirst = treeTop(treeSelected, treeScroll, treeViewport, treeTotal)
  const treeWindow = showTree && layout.showTree ? model.window(treeFirst, treeViewport) : null

  const draftsByLine = useMemo(() => {
    const map = new Map()
    for (const d of drafts) {
      const key = `${d.path}:${d.line}`
      if (!map.has(key)) map.set(key, [])
      map.get(key).push(d)
    }
    return map
  }, [drafts])
  const draftCounts = useMemo(() => {
    const map = new Map()
    for (const d of drafts) map.set(d.path, (map.get(d.path) || 0) + 1)
    return map
  }, [drafts])

  const commentsByLine = useMemo(() => {
    const map = new Map()
    for (const c of (comments || [])) {
      const line = c.line || c.originalLine
      const key = `${c.path}:${line}`
      if (!map.has(key)) map.set(key, [])
      map.get(key).push(c)
    }
    return map
  }, [comments])

  const commentThreadIndices = useMemo(() =>
    rows.reduce((acc, row, i) => {
      const lineNum = row.newLine ?? row.oldLine
      if (row.filename && lineNum != null && commentsByLine.has(`${row.filename}:${lineNum}`))
        acc.push(i)
      return acc
    }, [])
  , [rows, commentsByLine])

  // Find matches
  const findMatches = useMemo(() => {
    if (!findQuery) return []
    const q = findQuery.toLowerCase()
    return rows.reduce((acc, row, i) => {
      if (row.type !== 'file-header' && row.type !== 'file-note' && row.type !== 'hunk' && row.text?.toLowerCase().includes(q))
        acc.push(i)
      return acc
    }, [])
  }, [rows, findQuery])

  // The explorer's patch side spends one row on its file header.
  const viewport = Math.max(3, visibleHeight - (showTree ? 1 : 0))
  const moveCursor = (delta) => {
    setCursor(prev => {
      const next = Math.max(0, Math.min(rows.length - 1, prev + delta))
      if (next < scrollOffset) setScrollOffset(next)
      if (next >= scrollOffset + viewport) setScrollOffset(next - viewport + 1)
      return next
    })
  }

  const jumpTo = (idx) => {
    const n = Math.max(0, Math.min(rows.length - 1, idx))
    setCursor(n)
    setScrollOffset(jumpScroll(n, viewport, rows.length))
  }

  const jumpToMatch = (dir) => {
    if (!findMatches.length) return
    if (dir === 'next') {
      const next = findMatches.find(i => i > cursor) ?? findMatches[0]
      jumpTo(next)
    } else {
      const prev = [...findMatches].reverse().find(i => i < cursor) ?? findMatches[findMatches.length - 1]
      jumpTo(prev)
    }
  }

  // ─── Explorer (#790) ────────────────────────────────────────────────────────
  const moveTreeTo = (next) => {
    const n = Math.max(0, Math.min(treeTotal - 1, next))
    setTreeCursor(n)
    setTreeScroll(top => treeTop(n, top, treeViewport, treeTotal))
  }
  const treeRowAt = (index) => model.window(index, 1).rows[0]
  const withFolds = (fn) => { const next = new Set(collapsed); fn(next); return next }

  // Select a file's row, unfolding the folders above it.
  const revealInTree = (path) => {
    if (!path) return
    const hidden = model.ancestors(path).filter(p => collapsed.has(p))
    const unfolded = hidden.length ? withFolds(next => hidden.forEach(p => next.delete(p))) : collapsed
    const target = hidden.length ? createTreeModel(treeInput.current, { collapsed: unfolded }) : model
    const at = target.indexOf(path)
    if (at < 0) return
    if (hidden.length) setCollapsed(unfolded)
    setTreeCursor(at)
    setTreeScroll(treeTop(at, at - Math.floor(treeViewport / 2), treeViewport, target.total))
  }

  const toggleExplorer = () => {
    if (showTree) { setShowTree(false); setExplorerFocus('patch'); return }
    setShowTree(true)
    setExplorerFocus('tree')
    revealInTree(files[focusFile]?.filename)
  }

  // A tree that opened by default (not through `T`) puts its cursor on the file in view once the list arrives.
  const revealedDefault = useRef(!showTree)
  useEffect(() => {
    if (!showTree || revealedDefault.current || !files[focusFile]) return
    revealedDefault.current = true
    revealInTree(files[focusFile].filename)
  }) // eslint-disable-line react-hooks/exhaustive-deps

  // Fold state changed for many folders: rebuild once and keep the cursor on its row, or the folder hiding it.
  const refold = (next, row) => {
    const rebuilt = createTreeModel(treeInput.current, { collapsed: next })
    const isDir = row?.type === 'dir'
    let at = row ? rebuilt.indexOf(row.path, isDir) : 0
    if (at < 0) {
      const hiddenBy = rebuilt.ancestors(row.path, isDir).find(p => next.has(p))
      at = hiddenBy ? rebuilt.indexOf(hiddenBy, true) : 0
    }
    setCollapsed(next)
    setTreeCursor(Math.max(0, at))
    setTreeScroll(top => treeTop(Math.max(0, at), top, treeViewport, rebuilt.total))
  }

  const jumpToFile = (name) => {
    const fileIdx = fileStartIndices[files.findIndex(f => f.filename === name)]
    if (fileIdx != null) jumpTo(fileIdx)
    // A jump reveals the file in an open tree and hands focus to the patch.
    if (showTree) { setExplorerFocus('patch'); revealInTree(name) }
  }

  // Handle a key while the tree has focus; false lets a shared key reach the diff-level handlers.
  const treeKey = (id, key) => {
    const row = treeRowAt(treeSelected)
    if (id === 'diff.tree') { toggleExplorer(); return true }
    if (id === 'diff.explorer-focus' || id === 'app.back' || key.escape) { setExplorerFocus('patch'); return true }
    if (id === 'cursor.down') { moveTreeTo(treeSelected + 1); return true }
    if (id === 'cursor.up') { moveTreeTo(treeSelected - 1); return true }
    if (id === 'cursor.top') { moveTreeTo(0); return true }
    if (id === 'cursor.bottom') { moveTreeTo(treeTotal - 1); return true }
    if (id === 'diff.tree-collapse-all') { refold(new Set(model.dirPaths), row); return true }
    if (id === 'diff.tree-expand-all') { refold(new Set(), row); return true }
    if (row && id === 'diff.tree-open') {
      if (row.type === 'dir') { if (row.collapsed) setCollapsed(withFolds(next => next.delete(row.path))) } else {
        // Open the file in the patch; the tree keeps focus, folds and scroll.
        const fileIdx = fileStartIndices[files.findIndex(f => f.filename === row.path)]
        if (fileIdx != null) jumpTo(fileIdx)
      }
      return true
    }
    if (row && id === 'diff.tree-toggle') {
      if (row.type === 'dir') setCollapsed(withFolds(next => (next.has(row.path) ? next.delete(row.path) : next.add(row.path))))
      return true
    }
    if (row && id === 'diff.tree-close') {
      if (row.type === 'dir' && !row.collapsed) setCollapsed(withFolds(next => next.add(row.path)))
      else {
        const parent = model.ancestors(row.path, row.type === 'dir').at(-1)
        if (parent) moveTreeTo(model.indexOf(parent, true))
      }
      return true
    }
    return !TREE_PASSTHROUGH.has(id)
  }

  const resizeTree = (direction) => {
    if (!showTree || !layout.split) return
    const next = clampTreeWidth(layout.treeWidth + direction * RESIZE_STEP, columns)
    rememberedTreeWidth = next
    setTreeWidthPref(next)
  }

  // Ctrl+W h/l/</> reach the explorer through the shell seam while it is on screen (#788). The latest
  // closure is kept in a ref so the registration does not churn on every render.
  const explorerChord = useRef(null)
  explorerChord.current = (actionId) => {
    if (actionId === 'go.explorer-left') setExplorerFocus('tree')
    else if (actionId === 'go.explorer-right') setExplorerFocus('patch')
    else if (actionId === 'go.explorer-shrink') resizeTree(-1)
    else if (actionId === 'go.explorer-grow') resizeTree(1)
  }
  useEffect(() => (showTree ? registerExplorerHandler(id => explorerChord.current?.(id)) : undefined), [showTree])

  // The patch loses a row to its header when the explorer opens: keep the cursor inside what is drawn.
  // The same when an overlay opens or a strip appears and the body shrinks.
  useEffect(() => {
    setScrollOffset(o => (cursor >= o + viewport ? cursor - viewport + 1 : o))
  }, [showTree, viewport]) // eslint-disable-line react-hooks/exhaustive-deps

  const openFilesInBrowser = () => {
    // prMeta.url comes from the GitHub API and already reflects the
    // correct host (github.com or a GHES instance). Fall back to a
    // GH_HOST-aware constructed URL if prMeta hasn't loaded yet.
    const baseUrl = prMeta?.url
      || `https://${process.env.GH_HOST || 'github.com'}/${repo}/pull/${prNumber}`
    openUrl(`${baseUrl}/files`)
  }

  useKeymapInput((input, key) => {
    const id = resolveAction(input, key)

    // findActive — handled by TextInput, here we only handle exit keys
    if (findActive) {
      if (key.escape) {
        setFindActive(false)
        setFindQuery('')
        return
      }
      if (key.return) {
        setFindActive(false)
        if (findMatches.length > 0) jumpTo(findMatches[0])
        return
      }
      return
    }

    // gotoActive — handled by TextInput
    if (gotoActive) {
      if (key.escape) { setGotoActive(false); setGotoInput(''); return }
      if (key.return) {
        const lineNum = parseInt(gotoInput, 10)
        if (!isNaN(lineNum)) {
          const idx = rows.findIndex(r => r.newLine === lineNum || r.oldLine === lineNum)
          if (idx >= 0) jumpTo(idx)
        }
        setGotoActive(false)
        setGotoInput('')
        return
      }
      return
    }

    // fileJumpActive — captured by FuzzySearch component (dialog)
    if (fileJumpActive) return

    // aiReview overlay — captured by AIReviewPane component
    if (aiReview) return

    // Drafts list (#801): the sheet owns every key while open; `g d` opens it from the patch or the tree.
    if (draftsOpen) return
    if (id === 'diff.drafts' && !compose && !dialog && !readOnly) { setDraftsOpen(true); return }

    // Explorer focused: the tree owns j/k and its fold keys, so the patch behind it never moves.
    if (showTree && explorerFocus === 'tree' && !compose && !dialog && treeKey(id, key)) return

    // Inline compose keyboard handling
    if (compose) {
      // Esc on typed text asks first; the answer is y (discard) or n / Esc (keep writing). An empty box closes.
      if (compose.confirmDiscard) {
        const answer = resolveConfirm(input, key)
        if (answer === 'dialog.yes') setCompose(null)
        else if (answer === 'dialog.no' || key.escape) setCompose(c => ({ ...c, confirmDiscard: false }))
        return
      }
      if (key.escape) {
        if (compose.mode !== 'delete' && compose.mode !== 'edit' && compose.body?.trim()) setCompose(c => ({ ...c, confirmDiscard: true }))
        else setCompose(null)
        return
      }

      // delete confirm
      if (compose.mode === 'delete') {
        const confirm = resolveConfirm(input, key)
        if (confirm === 'dialog.yes') {
          const deleteId = compose.commentId
          runWrite('Deleting comment', () => {
            mutateComments(prev => (prev || []).filter(c => c.id !== deleteId))
            return deletePRCommentDeclared(repo, prNumber, deleteId)
          })
            .then(ran => { if (ran) flash('Deleted', 3000) })
            // A failed declared write revalidates the comments too, undoing the optimistic removal.
            .catch(err => flash(`Failed: ${err.message}`, 3000))
          // The confirm closes either way; an ignored run already announced "still in progress".
          setCompose(null)
        } else if (confirm === 'dialog.no') {
          setCompose(null)
        }
        return
      }

      // comment type picker (new comment only) — Tab cycles, not arrows (arrows move text cursor)
      if (compose.mode === 'new' && key.tab) {
        const idx = COMMENT_TYPES.indexOf(compose.commentType)
        setCompose(c => ({ ...c, commentType: COMMENT_TYPES[(idx + 1) % COMMENT_TYPES.length] }))
        return
      }

      if ((key.ctrl && key.return) || resolveConfirm(input, key) === 'dialog.submit') {
        const body = compose.body.trim()
        if (compose.mode === 'new') {
          const row = rows[cursor]
          if (body && row) {
            if (!headRefOid) {
              setCommentStatus('PR metadata still loading — please retry')
              setTimeout(() => setCommentStatus(null), 3000)
              setCompose(null)
              return
            }
            const optimisticId = `optimistic-${Date.now()}`
            const optimisticComment = {
              id: optimisticId, body, path: row.filename,
              line: row.newLine || row.oldLine,
              side: row.type === 'del' ? 'LEFT' : 'RIGHT',
              createdAt: new Date().toISOString(), pending: true,
              user: { login: '…' }, inReplyToId: null,
            }
            runWrite('Posting comment', () => {
              mutateComments(prev => [...(prev || []), optimisticComment])
              setCompose(null)
              return addPRLineCommentDeclared(repo, prNumber, {
                body, path: row.filename,
                line: row.newLine || row.oldLine,
                side: row.type === 'del' ? 'LEFT' : 'RIGHT',
                commitId: headRefOid,
              })
            }).then(ran => {
              // The declared write revalidates the comments, replacing the optimistic one.
              if (ran) flash('Comment added', 3000)
            }).catch(err => {
              mutateComments(prev => (prev || []).filter(c => c.id !== optimisticId))
              flash(`Failed: ${err.message}`, 3000)
            })
          }
        } else if (compose.mode === 'draft') {
          if (!body) { setCompose(null); return }
          if (savingDraft.current) return
          const commitId = diffFiles.displayedHead || headRefOid
          if (!commitId) { flash('PR metadata still loading, try again in a moment', 3000); return }
          const { path, line, side } = compose
          savingDraft.current = true
          // Local file write only. On any failure the composer stays open with its text.
          draftStore.add({ host: draftHost, repo, pr: prNumber, body, path, line, side, headSha: commitId })
            .then(r => {
              setDrafts(prev => [...prev, r.draft])
              setCompose(null)
              flash(r.warning ? sanitize(r.warning) : 'Draft saved locally', 3000)
            })
            .catch(err => flash(`Draft not saved, your text is kept: ${sanitize(err.message)}`, 5000))
            .finally(() => { savingDraft.current = false })
          return
        } else if (compose.mode === 'reply') {
          if (body) {
            runWrite('Sending reply', () => {
              setCompose(null)
              return replyToCommentDeclared(repo, prNumber, compose.rootCommentId, body)
            })
              .then(ran => { if (ran) flash('Reply sent', 3000) })
              .catch(err => flash(`Failed: ${err.message}`, 3000))
          } else {
            setCompose(null)
          }
          return
        } else if (compose.mode === 'edit') {
          if (body) {
            const editId = compose.commentId
            runWrite('Updating comment', () => {
              mutateComments(prev => (prev || []).map(c => c.id === editId ? { ...c, body } : c))
              setCompose(null)
              return editPRCommentDeclared(repo, prNumber, editId, body)
            })
              .then(ran => { if (ran) flash('Comment updated', 3000) })
              .catch(err => flash(`Failed: ${err.message}`, 3000))
          } else {
            setCompose(null)
          }
          return
        }
        setCompose(null)
        return
      }
      // Ctrl+E opens editor — bare 'e' is a normal character handled by TextInput
      if (resolveConfirm(input, key) === 'dialog.editor' && compose.mode !== 'delete') {
        const edited = openEditorSync(compose.body)
        setCompose(c => ({ ...c, body: edited }))
        return
      }
      return
    }

    if (dialog) return

    // Review context (#127): a write, an AI call or the conversation view (which can reply) is
    // not reachable from here; the key is consumed and says where management lives.
    if (readOnly && READ_ONLY_BLOCKED.has(id)) {
      flash('Read-only review diff: approve, merge and comment from the PR detail (Enter in the review evidence)', 3000)
      return
    }

    // The target is the tree's selected file while the tree has focus, else the patch's file at the cursor.
    if (id === 'diff.viewed') {
      const row = showTree && explorerFocus === 'tree' ? treeRowAt(treeSelected) : null
      if (row?.type === 'dir') flash('Select a file to mark it viewed', 2000)
      else toggleViewed(row ? row.path : files[focusFile]?.filename)
      return
    }

    // Tab swaps focus between the open explorer's two sides (consumed here, before global pane cycling).
    if (showTree && id === 'diff.explorer-focus') { setExplorerFocus('tree'); return }

    if (id === 'pr.merge' && prMeta?.state === 'OPEN') {
      // The picker is built from repoInfo (allowed methods, admin rights): never open it before that loads.
      if (!repoInfo) { flash('Loading repository settings… try again in a moment', 3000); return }
      setDialog('merge'); return
    }
    if (id === 'pr.approve' && prMeta?.state === 'OPEN') { setDialog('approve-body'); return }
    if (id === 'pr.request-changes' && prMeta?.state === 'OPEN') { setDialog('reqchanges-body'); return }

    // open current file at current line in editor
    if (id === 'pr.open-editor') {
      const row = rows[cursor]
      if (row?.filename) {
        const line = row.newLine || row.oldLine || 1
        openInEditor(row.filename, line, _editorCfg).catch(err => logSwallowed('prs.diff.open-editor', err))
      }
      return
    }

    if (id === 'pr.open-browser') { openFilesInBrowser(); return }
    if (id === 'diff.file-jump') { setFileJumpActive(true); return }
    if (id === 'list.refresh') { refetch(); if (ciHead) ci.refetch?.(); return }

    if (id === 'cursor.top') { jumpTo(0); return }
    if (id === 'cursor.bottom') { jumpTo(rows.length - 1); return }
    // Esc: clear find query first, then go back on second Esc
    if (key.escape && findQuery) { setFindQuery(''); return }
    if (id === 'app.back') { onBack(); return }
    if (id === 'pr.comments') { onViewComments(); return }
    if (id === 'cursor.down') { moveCursor(1);  return }
    if (id === 'cursor.up')   { moveCursor(-1); return }

    // A bare bracket still moves immediately. Its chord continues from the original
    // position so ]e cannot skip the rest of the file the reviewer was reading.
    if (id === 'diff.next-annotation' || id === 'diff.prev-annotation') {
      const origin = bracketOrigin.current
      const start = origin && fileStartIndices[origin.file] != null ? fileStartIndices[origin.file] + origin.line : cursor
      const target = nextAnnotation(targets, start, id === 'diff.next-annotation' ? 1 : -1)
      if (target != null) {
        const item = rows[target].annotation
        const forward = id === 'diff.next-annotation'
        // Only entering a file (including wraparound) needs its first/last
        // resolved line. A second jump inside it selects a particular note.
        const entering = rows[start]?.annotation?.path !== item.path || (forward ? target <= start : target >= start)
        pendingJump.current = entering && rows[target].type === 'file-note' && files.some(f => f.filename === item.path && f.note)
          ? { item, forward } : null
        jumpTo(target)
      } else {
        if (origin) jumpTo(start)
        flash(ci.loading ? 'Loading CI annotations…' : 'No CI annotations loaded', 2000)
      }
      bracketOrigin.current = null
      return
    }
    bracketOrigin.current = null
    if (id === 'diff.next-file' || id === 'diff.prev-file') {
      bracketOrigin.current = { file: focusFile, line: cursor - (fileStartIndices[focusFile] || 0) }
    }
    if (id === 'diff.next-file') {
      const next = fileStartIndices.find(i => i > cursor)
      if (next != null) jumpTo(next)
      return
    }
    if (id === 'diff.prev-file') {
      const prev = [...fileStartIndices].reverse().find(i => i < cursor)
      if (prev != null) jumpTo(prev)
      return
    }

    // next/prev comment thread
    if (id === 'diff.next-thread') {
      const next = commentThreadIndices.find(i => i > cursor)
      if (next != null) jumpTo(next)
      return
    }
    if (id === 'diff.prev-thread') {
      const prev = [...commentThreadIndices].reverse().find(i => i < cursor)
      if (prev != null) jumpTo(prev)
      return
    }
    // next/prev search match
    if (id === 'diff.find-next') { if (findQuery && findMatches.length > 0) jumpToMatch('next'); return }
    if (id === 'diff.find-prev') { if (findQuery && findMatches.length > 0) jumpToMatch('prev'); return }

    if (id === 'diff.split') { setSplitView(v => !v); return }

    // toggle file tree
    if (id === 'diff.tree') { toggleExplorer(); return }

    // open find (only when not in compose/tree/findActive)
    if (id === 'list.search') {
      setFindActive(true)
      return
    }

    if (id === 'diff.goto-line') { setGotoActive(true); setGotoInput(''); return }

    // comment / reply / edit / delete act on the thread at the cursor line
    if (id === 'diff.comment') {
      const row = rows[cursor]
      if (row && row.filename && row.type !== 'file-header' && row.type !== 'file-note' && (row.newLine || row.oldLine)) {
        setCompose({ mode: 'draft', body: '', path: row.filename, line: row.newLine || row.oldLine, side: row.type === 'del' ? 'LEFT' : 'RIGHT' })
      }
      return
    }
    if (id === 'diff.post-comment' || id === 'diff.edit-comment' || id === 'diff.delete-comment') {
      const row = rows[cursor]
      const isCodeRow = row && row.type !== 'file-header' && row.type !== 'file-note' && row.filename
      const lineNum = isCodeRow ? (row.newLine ?? row.oldLine) : null
      const lineKey = lineNum != null ? `${row.filename}:${lineNum}` : null
      const lineComments = lineKey ? commentsByLine.get(lineKey) : null
      const sorted = lineComments?.length
        ? [...lineComments].sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt))
        : []
      const lastComment = sorted[sorted.length - 1]
      if (id === 'diff.post-comment') {
        const rootId = sorted.filter(c => !c.inReplyToId)[0]?.id
        if (rootId) setCompose({ mode: 'reply', rootCommentId: rootId, body: '' })
        else if (row && row.type !== 'file-header' && row.type !== 'file-note') setCompose({ mode: 'new', commentType: 'comment', body: '' })
      } else if (lastComment && id === 'diff.edit-comment') {
        setCompose({ mode: 'edit', commentId: lastComment.id, body: lastComment.body || '' })
      } else if (lastComment) {
        setCompose({ mode: 'delete', commentId: lastComment.id, commentBody: lastComment.body || '' })
      }
      return
    }

    // trigger AI code review
    if (id === 'diff.ai-review') {
      if (aiReviewLoading) return
      const config = loadConfig()
      if (config.aiReviewEnabled === false) {
        setAiReviewError('AI Code Review is disabled in Settings (,)')
        setTimeout(() => setAiReviewError(null), 3000)
        return
      }
      setAiReviewLoading(true)
      setAiReviewError(null)
      // The review needs the whole diff, so fetch it now (the pane itself only holds the files in view).
      getPRDiff(repo, prNumber).then(diffText => getAICodeReview({
        diff:     diffText || '',
        prTitle:  sanitize(prMeta?.title || `PR #${prNumber}`),
        prBody:   sanitize((prMeta?.body || '').slice(0, 500)),
        authorHint: prMeta?.author?.login,
      }))
        .then(result => {
          setAiReview(result)
          const cov = result.coverage
          if (cov?.truncated) flash(`AI reviewed the first ${cov.shownChars.toLocaleString('en-US')} of ${cov.totalChars.toLocaleString('en-US')} diff characters; the rest was not sent`, 6000)
        })
        .catch(err => {
          setAiReviewError(err instanceof AIError ? err.message : 'AI review failed')
          setTimeout(() => setAiReviewError(null), 5000)
        })
        .finally(() => setAiReviewLoading(false))
      return
    }
  })

  // Enter in the drafts list (#801): move to the draft's row; a file whose patch is not placed yet is
  // opened at its header and the cursor follows the draft once the rows arrive.
  const pendingDraft = useRef(null)
  const jumpToDraft = (target) => {
    setDraftsOpen(false)
    if (target.index != null) { pendingDraft.current = null; jumpTo(target.index); if (showTree) { setExplorerFocus('patch'); revealInTree(target.path) } return }
    pendingDraft.current = target
    jumpToFile(target.path)
  }
  useEffect(() => {
    const want = pendingDraft.current
    if (!want) return
    if (rows[cursor]?.filename !== want.path) { pendingDraft.current = null; return }
    const i = rows.findIndex(r => r.filename === want.path && (want.side === 'LEFT' ? r.type === 'del' && r.oldLine === want.line : r.type !== 'del' && r.newLine === want.line))
    if (i >= 0) { pendingDraft.current = null; jumpTo(i) }
  }, [rows]) // eslint-disable-line react-hooks/exhaustive-deps

  const handleAiJumpTo = (file, line) => {
    if (!file) return
    const idx = line != null
      ? rows.findIndex(r => r.filename === file && (r.newLine === line || r.oldLine === line))
      : rows.findIndex(r => r.filename === file)
    if (idx >= 0) jumpTo(idx)
  }

  // handleAiPost accepts an optional custom body (edited by the user in the
  // interactive review flow). Falls back to suggestion.comment if not provided.
  const handleAiPost = (suggestion, customBody) => {
    const body = (typeof customBody === 'string' && customBody.trim())
      ? customBody.trim()
      : suggestion.comment

    if (!headRefOid) {
      setAiPostStatus('error: PR metadata not loaded')
      setTimeout(() => setAiPostStatus(null), 4000)
      return
    }
    if (!suggestion?.line) {
      setAiPostStatus('error: no line number for this suggestion')
      setTimeout(() => setAiPostStatus(null), 3000)
      return
    }
    setAiPostStatus('posting...')
    runWrite('Posting AI comment', () => addPRLineCommentDeclared(repo, prNumber, {
      body,
      path:     suggestion.file,
      line:     suggestion.line,
      side:     'RIGHT',
      commitId: headRefOid,
    }))
      .then(ran => {
        if (!ran) { setAiPostStatus(null); return }
        setAiPostStatus('posted')
        setTimeout(() => setAiPostStatus(null), 2000)
      })
      .catch(err => {
        setAiPostStatus(`error: ${err.message}`)
        setTimeout(() => setAiPostStatus(null), 5000)
      })
  }

  // Choosing a method never merges by itself: a confirm (default No; an admin bypass also needs the PR
  // number typed) always follows, then the write runs through runWrite as before.
  const submitMerge = (val) => {
    const strategy = typeof val === 'object' ? val.value : val
    const msg = typeof val === 'object' ? val.text : undefined
    rememberMergeMethod(repo, strategy)
    setMergeChoice({ strategy, msg })
    setDialog('merge-confirm')
  }

  const confirmMerge = () => {
    if (!mergeChoice) return
    const { strategy, msg } = mergeChoice
    const admin = strategy.startsWith('admin-')
    setDialog(null)
    runWrite(`Merging #${prNumber}`, () => mergePRDeclared(repo, prNumber, strategy, msg || undefined, admin ? { allowAdmin: true } : undefined))
      .then(ran => { if (ran) onBack() })
      .catch(err => {
        flash(`✗ Merge failed: ${err.message}`, 5000)
      })
  }

  const submitApproval = async (values) => {
    setDialog(null)
    try {
      if (!await runWrite(`Approving PR #${prNumber}`, () => reviewPRDeclared(repo, prNumber, 'approve', values.body || ''))) return
      flash(`✓ Approved PR #${prNumber}`, 3000)
    } catch (err) {
      flash(`✗ ${err.message}`, 5000)
    }
  }

  const submitChanges = async (values) => {
    setDialog(null)
    try {
      if (!await runWrite(`Requesting changes on PR #${prNumber}`, () => reviewPRDeclared(repo, prNumber, 'request-changes', values.body || ''))) return
      flash(`✓ Requested changes on PR #${prNumber}`, 3000)
    } catch (err) {
      flash(`✗ ${err.message}`, 5000)
    }
  }

  return {
    stdout, visibleHeight, diffStats, focusFile, totalFiles: diffFiles.totalFiles, listComplete: diffFiles.listComplete, listError: diffFiles.listError,
    annotationCounts: counts, drafts, setDrafts, draftsOpen, setDraftsOpen, jumpToDraft, draftsByLine, draftCounts, annotationTotal,
    ciLoading: ciHead && ci.loading, ciIncomplete: Boolean(ci.error || ci.data?.incomplete),
    commentsTruncated: !!commentsPage?.truncated,
    prMeta, repoInfo, mode, error: diffError, diffRefreshError, cursor, scrollOffset, dialog, setDialog,
    mergeChoice, compose, setCompose, COMMENT_TYPES, commentStatus, splitView,
    footerKeys, showTree, explorerFocus, layout, treeWindow, treeTotal, treeFileCount: model.fileCount, treeCursor: treeSelected,
    treeSelectedRow: treeWindow ? model.window(treeSelected, 1).rows[0] : null, treeViewport, columns, jumpToFile, findQuery, setFindQuery, findActive,
    findMatches, gotoActive, gotoInput, setGotoInput, fileJumpActive, setFileJumpActive,
    aiReview, setAiReview, aiReviewLoading, aiReviewError, setAiReviewError,
    aiPostStatus, setAiPostStatus, files, rows, langCache, fileStartIndices,
    commentsByLine, jumpTo, handleAiJumpTo, handleAiPost,
    viewedStates, viewedCount, viewedReady, savingViewedPaths,
    repo, submitMerge, confirmMerge, submitApproval, submitChanges, readOnly
  }
}
