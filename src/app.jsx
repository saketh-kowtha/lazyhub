// @ts-nocheck
// TODO(#197): root app state/navigate callbacks need explicit typedefs after split.
/**
 * app.jsx — root Ink layout + renderApp() entry point.
 *
 * Layout (≥100 cols):
 *   ┌─ sidebar 18 ─┐┌─ list (flex) ──────────────────┐┌─ detail 40 ─┐
 *   │              ││                                 ││             │
 *   └──────────────┘└─────────────────────────────────┘└─────────────┘
 *     status bar (1 row)
 *     footer keys (1 row)
 *
 * Layout (<100 cols, ≥80):  sidebar + list only
 * Layout (<80 cols):        list only (sidebar replaced by tab header)
 */

import { logSwallowed } from './contain.js'
import React, { useState, useRef, useCallback, useEffect, useMemo } from 'react'
import { Box, render, useApp } from 'ink'
import { useFocusGlobals } from './focus/FocusProvider.js'
import { ThemeProvider, useTheme, readRawThemeCfg } from './theme.js'
import { terminalStdout } from './theme/terminal.js'
import { vitals } from './perf/vitals.js'
import { KeyScopeProvider, useBadgeScope, useKeyScope, isModalScope, isViewScope, liveScope, textFieldFocused } from './keyscope.js'
import { getArmedPrefix } from './config/keymap.js'
import { useChords } from './shell/useChords.js'
import { dispatchExplorerAction, liveContinuations } from './shell/explorerChords.js'
import { prefixContinuations, registeredPrefixes } from './ui/actions.js'
import { WhichKey } from './ui/WhichKey.jsx'
import { loadConfig, CONFIG_PATH } from './config.js'
import { ConfigProvider } from './config/index.js'
import { takeUnknownActionIds } from './config/loader.js'
import { setConfigWriteNotifier } from './config/writer.js'
import { migrateStateJsonToToml } from './config/migrate.js'
import { useLayout } from './hooks/useLayout.js'
import { useRepaintBlank } from './hooks/useRepaintBlank.js'
import { AppContext } from './context.js'
import { logger } from './utils.js'
import { useIPCBridge } from './ipc-bridge.js'
import { openInEditor } from './editor.js'
import { THEME_NAMES } from './theme.js'
import { matchesAction } from './config/actions.js'
import { writeDebugState } from './debug-state.js'
import { restoreTerminal } from './crash.js'
import { startTimer, recordMeasure, isPerfEnabled } from './perf.js'
import { useGhHealth } from './hooks/useGhHealth.js'
import { useUpdateNotice } from './hooks/useUpdateNotice.js'


import { APP_CONFIG as _config, PANES, digitsJumpPanes } from './app-keys.js'
import { renderAppView } from './app-views.jsx'

// Ctrl+W chords answered by the explorer pane (#788, #790); see shell/explorerChords.js.
const EXPLORER_CHORDS = new Set(['go.explorer-left', 'go.explorer-right', 'go.explorer-shrink', 'go.explorer-grow'])

const PANE_FOR_GO_ACTION = {
  'go.home': 'home',
  'go.prs': 'prs',
  'go.issues': 'issues',
  'go.branches': 'branches',
  'go.actions': 'actions',
  'go.notifications': 'notifications',
}

// ─── Main App ─────────────────────────────────────────────────────────────────

export function App({ repo, onSwitchRepo }) {
  const { t, setTheme } = useTheme()
  const { exit } = useApp()
  const ghHealth = useGhHealth()
  const pendingInputPerf = useRef([])
  // The status bar chip: a text field inside a dialog still reads [DIALOG] (#484).
  const activeScope = useBadgeScope()
  const layout = useLayout()
  const repaintBlank = useRepaintBlank()
  const { cols: columns, rows, sidebarWidth, previewWidth, borderStyle, compactFooter, showSidebar, showPreview, listHeight, tooSmall, minCols, minRows, termRows } = layout

  // ─── Mouse support ────────────────────────────────────────────────────────
  const [mouseEnabled, setMouseEnabled] = useState(
    _config.mouse === true || process.env.LAZYHUB_MOUSE === '1'
  )

  useEffect(() => {
    if (!mouseEnabled) return
    // Enable mouse button + scroll tracking (X10 + SGR mode)
    process.stdout.write('\x1b[?1000h\x1b[?1002h\x1b[?1015h\x1b[?1006h')
    // Parse mouse events from raw stdin data — runs before readline/Ink sees the bytes
    const handleData = (buf) => {
      const str = buf.toString()
      // SGR mouse: ESC [ < Cb ; Cx ; Cy M/m
      const sgr = str.match(/\x1b\[<(\d+);(\d+);(\d+)([Mm])/)
      if (!sgr) return
      const btn = parseInt(sgr[1])
      // Scroll up = btn 64, scroll down = btn 65
      if (btn === 64) { process.stdin.emit('keypress', 'k', { name: 'k', sequence: 'k', ctrl: false, meta: false, shift: false }) }
      if (btn === 65) { process.stdin.emit('keypress', 'j', { name: 'j', sequence: 'j', ctrl: false, meta: false, shift: false }) }
    }
    process.stdin.prependListener('data', handleData)
    return () => {
      process.stdout.write('\x1b[?1000l\x1b[?1002l\x1b[?1015l\x1b[?1006l')
      process.stdin.off('data', handleData)
    }
  }, [mouseEnabled])

  // GHUI_PR / GHUI_VIEW — set by nvim :LazyHubPR (or any external launcher)
  // to deep-link directly to a PR's diff view on startup.
  const _initPRNum  = process.env.GHUI_PR  ? parseInt(process.env.GHUI_PR,  10) : null
  const _initView   = process.env.GHUI_VIEW || 'list'
  const _validViews = ['list', 'detail', 'diff', 'comments']

  // GHUI_ISSUE — `lazyhub owner/repo#N` resolved to an issue (#315)
  const _initIssueNum = !_initPRNum && process.env.GHUI_ISSUE ? parseInt(process.env.GHUI_ISSUE, 10) : null

  // [app].default_pane = "queue" (#177): plain `lazyhub` opens the review queue. A reference, --repo
  // or an in-app repository switch names a repository, so those keep opening its pane.
  const _startQueue = _config.startView === 'queue' && !['flag', 'reference', 'switch'].includes(process.env.GHUI_REPO_SOURCE)

  const [pane, setPane]             = useState(_initPRNum ? 'prs' : _initIssueNum ? 'issues' : _config.defaultPane)
  const [view, setView]             = useState(
    _initPRNum && _validViews.includes(_initView) ? _initView : _initIssueNum ? 'detail' : _startQueue ? 'queue' : 'list'
  )
  const [selectedItem, setSelectedItem] = useState(
    _initPRNum && !isNaN(_initPRNum) ? { number: _initPRNum }
      : _initIssueNum && !isNaN(_initIssueNum) ? { number: _initIssueNum } : null
  )
  const [showHelp, setShowHelp]         = useState(false)
  const [showAI, setShowAI]             = useState(false)
  const [paneState, setPaneState]       = useState({})
  const [appMode, setAppMode]           = useState('NORMAL')
  const [toasts, setToasts]             = useState([])
  const [recentStatus, setRecentStatus] = useState([])
  const [showPalette, setShowPalette]   = useState(false)
  const [showRepoPicker, setShowRepoPicker] = useState(false) // palette: Switch repository (#466)
  // <Space> leader and the which-key prefix (`g`, #312): state and timers live in the shell.
  const { leaderActive, armLeader, clearLeader, prefixPopup, armPrefixChord, clearPrefix } = useChords()
  const toastTimersRef = useRef(new Set())

  const addToast = useCallback(({ message, variant = 'info', durationMs }) => {
    const id = Date.now() + Math.random()
    setRecentStatus(prev => [...prev.slice(-4), { message, variant, at: new Date().toISOString() }])
    setToasts(prev => [...prev.slice(-2), { id, message, variant }])
    if (variant !== 'error') {
      const ttl = durationMs ?? (variant === 'success' ? 2500 : variant === 'warning' ? 4000 : 3000)
      const timer = setTimeout(() => { toastTimersRef.current.delete(timer); setToasts(prev => prev.filter(t => t.id !== id)) }, ttl)
      toastTimersRef.current.add(timer)
    }
  }, [])

  // A repository switch remounts App: no timer of the old instance may fire into the new one (#466).
  useEffect(() => () => {
    for (const timer of toastTimersRef.current) clearTimeout(timer)
    toastTimersRef.current.clear()
  }, [])

  // Unknown action ids in the user's keymaps used to land only in debug.log (#475).
  useEffect(() => {
    const ids = takeUnknownActionIds()
    if (ids.length > 0) {
      addToast({ message: `lazyhub.toml: unknown action id${ids.length > 1 ? 's' : ''} ignored: ${ids.join(', ')}`, variant: 'warning', durationMs: 8000 })
    }
  }, [addToast])

  // A new release is announced once, after the first frame, at most one gh read a day (#892).
  useUpdateNotice(addToast, _config.toml)

  // A failed config save (e.g. lazyhub.toml has a syntax error) becomes a visible notice (#435).
  useEffect(() => {
    setConfigWriteNotifier((message) => addToast({ message, variant: 'error' }))
    return () => setConfigWriteNotifier(null)
  }, [addToast])

  const savedListPosition  = useRef({})
  const pendingNavigationRef = useRef(null)
  const paneStateMapRef    = useRef(new Map())
  const openHelp     = useCallback(() => setShowHelp(true), [])
  const openAI       = useCallback(() => setShowAI(true), [])

  // Memoised: every consumer of AppContext re-rendered on each App render (#488).
  const appCtx = useMemo(
    () => ({ openHelp, openAI, setMouseEnabled, addToast, paneStateMap: paneStateMapRef.current }),
    [openHelp, openAI, addToast],
  )

  const dumpDebugState = useCallback(() => {
    try {
      const { path } = writeDebugState({
        activePane: pane,
        view,
        itemNumber: selectedItem?.number ?? null,
        filters: paneState.filters || paneState.filter || {},
        cursors: {
          selectedIndex: paneState.selectedIndex ?? null,
          cursor: paneState.cursor ?? null,
          count: paneState.count ?? null,
        },
        dialog: paneState.dialogHint || (isModalScope(liveScope()) ? 'active' : null),
        mode: appMode,
        recentStatus,
      })
      addToast({ message: `Debug state written: ${path}`, variant: 'success', durationMs: 5000 })
    } catch (err) {
      addToast({ message: `Debug state failed: ${err.message}`, variant: 'error' })
    }
  }, [addToast, appMode, pane, paneState, recentStatus, selectedItem, view])

  // ─── IPC: editors see the repo and the open PR, and can ask the app to open one ─────────────────
  const handleIPCNavigate = useCallback(({ pane: p, view: v, item }) => {
    setShowHelp(false); setShowPalette(false)
    setPane(p); setSelectedItem(item); setView(v)
  }, [])
  useIPCBridge({ repo: repo || process.env.GHUI_REPO || null, pane, view, selectedItem, onNavigate: handleIPCNavigate })

  // ─── Layout (via useLayout hook) ─────────────────────────────────────────
  const showDetailPanel  = false
  const detailPanelWidth = 0

  // ─── AI navigate callback ─────────────────────────────────────────────────
  const handleAINavigate = useCallback(({ pane: tp, view: tv, itemNumber, filter } = {}) => {
    setShowAI(false)
    const validPane = PANES.includes(tp) ? tp : null
    if (validPane) {
      setPane(validPane)
      setActionsTarget({ repo: null, branch: null })
      savedListPosition.current = {}
      pendingNavigationRef.current = { itemNumber, filter }
      // "Go to PR/issue #N" and "open diff" carry a view + item number (B-86).
      const num = Number.isInteger(itemNumber) && itemNumber > 0 ? itemNumber : null
      const canOpen = num != null && (
        (validPane === 'prs' && (tv === 'detail' || tv === 'diff')) ||
        (validPane === 'issues' && tv === 'detail')
      )
      if (canOpen) {
        setSelectedItem({ number: num })
        setView(tv)
      } else {
        setSelectedItem(null)
        setView('list')
      }
    }
  }, [PANES]) // eslint-disable-line react-hooks/exhaustive-deps

  // go.* actions (g p, g i, ...) and the digit keys (app.jump-pane) jump to a pane.
  const goToPane = useCallback((target) => {
    const resolved = target === 'home' ? (PANES.includes('focus') ? 'focus' : PANES[0]) : target
    if (!PANES.includes(resolved)) return
    // Already on that pane: still leave a full-screen view over it (the queue opened from Focus, #750).
    if (resolved === pane && view === 'list') return
    setPane(resolved)
    setSelectedItem(null); setView('list')
    setActionsTarget({ repo: null, branch: null })
  }, [pane, view])// eslint-disable-line react-hooks/exhaustive-deps

  // g q: the review queue (#177) is a view over the current pane; q/Esc returns to the pane.
  const openQueue = useCallback(() => {
    setSelectedItem(null); setView('queue'); setActionsTarget({ repo: null, branch: null })
  }, [])

  // A pending chord prefix (g, Ctrl+W) dies when focus moves: another pane or view, or a different key scope.
  useEffect(() => { clearPrefix() }, [pane, view, activeScope, clearPrefix])

  // ─── Global key handler ───────────────────────────────────────────────────
  useFocusGlobals((input, key) => {
    if (isPerfEnabled()) pendingInputPerf.current.push(startTimer())
    if (process.env.LAZYHUB_CRASH_TEST === '1' && ((key.ctrl && input === '_') || input === '\x1f')) {
      // Thrown outside the handler so key-handler containment (#490) cannot catch it:
      // this hook exists to exercise the process crash handler.
      setImmediate(() => { throw new Error('LAZYHUB_CRASH_TEST crash') })
      return
    }
    // Ctrl+A: open the AI assistant from any scope, except that a focused text box wins: there
    // Ctrl+A is readline start of line, which the field already handled (decided 2026-12-27, #485).
    // Space a (app.leader-ai) still opens the assistant.
    if (!textFieldFocused() && matchesAction('app.ai-assistant', input, key, _config.toml)) { setShowAI(true); return }
    if (matchesAction('debug.dump-state', input, key, _config.toml)) { dumpDebugState(); return }

    // Dismiss sticky error toasts on any key
    if (toasts.some(t => t.variant === 'error')) {
      setToasts(prev => prev.filter(t => t.variant !== 'error'))
      return
    }

    // Global keys run only when nothing above the pane owns the keyboard: an overlay, dialog or
    // input on the focus stack takes every key, and full-screen views keep all but help/palette.
    // The scope is read live from the router (the context copy trails by a microtask).
    const scope = liveScope()
    const inView = isViewScope(scope)
    if (isModalScope(scope)) return

    // Prefix keys (g): the next key picks a continuation from the registry.
    const armed = getArmedPrefix()
    if (armed) {
      clearPrefix()
      if (key.escape) return
      const hit = liveContinuations(prefixContinuations(armed.prefix, pane, view)).find(c => c.global && c.key === input)
      // A chord needs a plain continuation: Ctrl+W Ctrl+H is not Ctrl+W h.
      const plain = !key.ctrl && !key.meta
      if (!plain) return
      if (hit?.actionId === 'go.queue') openQueue()
      else if (hit && EXPLORER_CHORDS.has(hit.actionId)) dispatchExplorerAction(hit.actionId)
      else if (hit) goToPane(PANE_FOR_GO_ACTION[hit.actionId])
      return
    }
    // A plain key (`g`) or a Ctrl+letter (`Ctrl+W`, #788) can start a chord.
    const prefixKey = !input || key.meta ? null : key.ctrl ? `Ctrl+${input.toUpperCase()}` : input
    if (prefixKey && !showHelp && registeredPrefixes(_config.toml).has(prefixKey)) {
      // Ctrl+W only arms where an explorer answers it; with nothing to continue to, the key does nothing.
      const items = liveContinuations(prefixContinuations(prefixKey, pane, view))
      if (items.length > 0) armPrefixChord(prefixKey, items)
      return
    }

    // 1-9: jump straight to the Nth active pane, from list views only (#450), the queue included (#767). Detail,
    // diff, comments and settings keep their own keys, and a digit after the <Space>
    // leader never jumps. Dialogs, inputs and overlays were filtered out above.
    if (!showHelp && !leaderActive && digitsJumpPanes(view) && matchesAction('app.jump-pane', input, key, _config.toml)) {
      const target = PANES[Number(input) - 1]
      if (target) goToPane(target)
      return
    }

    // Inside a full-screen view only help and the palette are global; every
    // other key belongs to the view.
    if (inView) {
      if (matchesAction('app.help', input, key, _config.toml)) { setShowHelp(v => !v); return }
      if (matchesAction('command-palette.open', input, key, _config.toml)) {
        setShowPalette(true)
        setAppMode('COMMAND')
      }
      return
    }

    if (matchesAction('app.back', input, key, _config.toml)) {
      if (showHelp)              { setShowHelp(false); return }
      if (view === 'settings')   { setView('list'); return }
      if (view === 'logs')       { setView('list'); return }
      if (view === 'queue')      { setView('list'); return }
      if (view === 'comments')   { setView('diff'); return }
      if (view === 'conflict')   { setView('detail'); return }
      // Review story opened from a queue row goes back to the queue; from PR detail, to the detail.
      if (view === 'story')      { setStoryNav(null); if (selectedItem?._queueEntry === 'story') setSelectedItem(null); setView(selectedItem?._queueEntry === 'story' ? 'queue' : 'detail'); return }
      if (view === 'diff' && storyNav?.active) { setView('story'); return }
      if (view === 'diff')       { setView(selectedItem?._fromEvidence ? 'evidence' : selectedItem?._fromList ? 'list' : 'detail'); return }
      if (view === 'evidence')   { setSelectedItem(null); setView(selectedItem?._fromQueue ? 'queue' : 'list'); return }
      if (view === 'detail')     { const back = selectedItem?._fromQueue; setSelectedItem(null); setView(back ? 'queue' : 'list'); return }
      // At the root only `q` quits; a stray Esc must never kill the app.
      if (!key.escape) exit()
      return
    }

    if (matchesAction('app.help', input, key, _config.toml)) { setShowHelp(v => !v); return }

    // Help overlay eats everything else
    if (showHelp) { setShowHelp(false); return }

    if (matchesAction('app.next-pane', input, key, _config.toml) || matchesAction('app.prev-pane', input, key, _config.toml)) {
      const idx = PANES.indexOf(pane)
      setPane(PANES[matchesAction('app.prev-pane', input, key, _config.toml)
        ? (idx - 1 + PANES.length) % PANES.length
        : (idx + 1) % PANES.length
      ])
      setSelectedItem(null); setView('list')
      setActionsTarget({ repo: null, branch: null })
      return
    }

    if (matchesAction('app.settings', input, key, _config.toml)) { setView('settings'); setSelectedItem(null); return }
    if (matchesAction('app.open-config', input, key, _config.toml)) { openInEditor(CONFIG_PATH, 1, _config.editor).catch(err => logSwallowed('app.open-config', err)); return }
    if (matchesAction('app.logs', input, key, _config.toml) && process.env.LAZYHUB_DEBUG === '1') { setView('logs'); setSelectedItem(null); return }

    // : — command palette
    if (matchesAction('command-palette.open', input, key, _config.toml)) {
      setShowPalette(true)
      setAppMode('COMMAND')
      return
    }

    // Space — leader key (1500ms window)
    // Second space within the window opens the command palette (<space><space>)
    if (matchesAction('app.leader', input, key, _config.toml)) {
      if (leaderActive) {
        // Double-space: open command palette
        clearLeader()
        setShowPalette(true)
        setAppMode('COMMAND')
        return
      }
      armLeader()
      return
    }

    // Leader chords (only when leaderActive)
    if (leaderActive) {
      clearLeader()
      if (matchesAction('app.leader-theme', input, key, _config.toml)) { setShowPalette(true); setAppMode('COMMAND'); return }
      if (matchesAction('app.leader-ai', input, key, _config.toml)) { setShowAI(true); return }
      if (matchesAction('app.leader-help', input, key, _config.toml)) { setShowHelp(true); return }
      return
    }

  })

  useEffect(() => {
    if (!isPerfEnabled() || pendingInputPerf.current.length === 0) return
    const pending = pendingInputPerf.current.splice(0)
    for (const started of pending) recordMeasure('input', 'keypress-render', started)
  })

  // ─── Navigation callbacks ─────────────────────────────────────────────────
  const goToDetail   = useCallback((item) => {
    setSelectedItem(item); setView('detail')
  }, [])
  // Enter on a PR row goes to the most useful place and says why (#314). Files changed is the diff
  // view (Esc returns to the list); the failed check log and the conflict summary are entered by the
  // detail pane itself, once, from `_entry`.
  const goToPRRow = useCallback((item, entry) => {
    if (entry?.reason) addToast({ message: entry.reason, variant: 'info' })
    if (entry?.target === 'files') {
      setSelectedItem({ ...item, _fromList: true }); setView('diff'); return
    }
    setSelectedItem(entry?.target === 'checks-log' || entry?.target === 'conflict' ? { ...item, _entry: entry.target } : item)
    setView('detail')
  }, [addToast])
  // The detail pane hands back its own fetched PR; keep the dashboard identity (_repo/_kind) of the item (#493).
  const goToDiff       = useCallback((item) => {
    setStoryNav(null)
    setSelectedItem(prev => ({ ...item, _kind: item._kind ?? prev?._kind, _repo: item._repo ?? prev?._repo, _fromQueue: prev?._fromQueue, _fromList: view === 'list', _fromEvidence: view === 'evidence' }))
    setView('diff')
  }, [view])
  // Review story (#362): position and the file the diff should open at survive the round trip.
  const [storyNav, setStoryNav] = useState(null)
  const goToStory      = useCallback(() => { setStoryNav(prev => ({ ...prev, active: false, file: null })); setView('story') }, [])
  const openStoryFile  = useCallback((file, pos) => { setStoryNav({ file, pos, active: true }); setView('diff') }, [])
  const goToComments   = useCallback(() => setView('comments'), [])
  // An item opened from a dashboard section can belong to another repo (#493).
  // Local-git views (conflict resolution, checkout) run in the launch directory, so they
  // are only offered for the launch repo. Moving them onto findLocalCheckout (#471) is
  // part of the services layer (#479).
  const itemIsForeign = !!selectedItem?._repo && String(selectedItem._repo).toLowerCase() !== String(repo || '').toLowerCase()
  const goToConflict   = useCallback(() => {
    if (itemIsForeign) {
      addToast({ message: `Conflict resolution needs a local checkout of ${selectedItem._repo}; open it from that repository's clone`, variant: 'error' })
      return
    }
    setView('conflict')
  }, [itemIsForeign, selectedItem, addToast])
  const [actionsTarget, setActionsTarget] = useState({ repo: null, branch: null })
  const goToActions    = useCallback((branch) => {
    setActionsTarget({ repo: selectedItem?._repo || null, branch: branch || null })
    setPane('actions')
    setSelectedItem(null)
    setView('list')
  }, [selectedItem])
  const actionsBranch = actionsTarget.branch
  const actionsRepo = actionsTarget.repo
  const goBack         = useCallback(() => {
    if (view === 'comments') { setView('diff'); return }
    if (view === 'conflict') { setView('detail'); return }
    if (view === 'story')    { setStoryNav(null); if (selectedItem?._queueEntry === 'story') setSelectedItem(null); setView(selectedItem?._queueEntry === 'story' ? 'queue' : 'detail'); return }
    if (view === 'diff' && storyNav?.active) { setView('story'); return }
    if (view === 'diff')     { setView(selectedItem?._fromEvidence ? 'evidence' : selectedItem?._fromList ? 'list' : 'detail'); return }
    // A PR opened from the review queue returns to the queue, which remembers its group and row (#177).
    const backToQueue = view === 'detail' && selectedItem?._fromQueue
    setSelectedItem(null); setView(backToQueue ? 'queue' : 'list')
  }, [view, selectedItem, storyNav])
  // The queue hands over the focused row's evidence record; Enter opens the read-only evidence view
  // (#127). Esc there returns to the queue, which restores group and row by PR identity (#177).
  // The row keys open Review Story, why-red or Collisions the same way (`view`, #177); those are
  // read-only too, and Esc from them returns to the queue (`_queueEntry`).
  const goToQueueItem = useCallback((evidence, target = 'evidence') => {
    setSelectedItem({
      number: evidence.identity.number, title: evidence.untrusted?.title, _kind: 'prs', _repo: evidence.identity.repo,
      baseRefName: evidence.context?.base?.value === 'unknown' ? undefined : evidence.context?.base?.value,
      _fromQueue: true, _evidence: evidence, _queueEntry: target === 'evidence' ? undefined : target,
    })
    setView(target)
  }, [])

  // Evidence -> full PR detail keeps the queue as the place Esc ends up (existing _fromQueue chain).
  const goToEvidenceDetail = useCallback(() => setView('detail'), [])
  const returnFromEvidence = useCallback((target) => {
    setSelectedItem(null)
    setView(target?.view === 'queue' ? 'queue' : 'list')
  }, [])

  const onPaneState = useCallback((s) => setPaneState(prev => ({ ...prev, ...s })), [])

  const tree = renderAppView({
    actionsBranch, actionsRepo, itemIsForeign, activeScope, appCtx, appMode, borderStyle, columns, compactFooter,
    exit, ghHealth, goBack, goToActions, goToComments, goToConflict, goToDetail, goToPRRow,
    goToDiff, goToQueueItem, goToEvidenceDetail, returnFromEvidence, goToStory, openStoryFile, storyNav, handleAINavigate, leaderActive, listHeight, onPaneState, pane,
    paneState, repo, rows, selectedItem, setAppMode, setPane, setSelectedItem,
    setShowAI, setShowHelp, setShowPalette, setTheme, setView, showAI, showHelp,
    showPalette, showSidebar, sidebarWidth, t, toasts, view, tooSmall, minCols, minRows, termRows,
    showRepoPicker, setShowRepoPicker, onSwitchRepo,
  })

  return (
    <>
      <Box display={repaintBlank ? 'none' : 'flex'} flexDirection="column">{tree}</Box>
      {prefixPopup && (
        <WhichKey
          prefix={prefixPopup.prefix}
          items={prefixPopup.items}
          onClose={clearPrefix}
        />
      )}
    </>
  )
}

/**
 * Owns the repository. Switching sets GHUI_REPO (read by every gh call) and remounts the
 * whole App via `key`, so no pane, cache key or selection from the old repo survives (#466).
 *
 * @param {{initialRepo: string}} props
 * @returns {React.ReactElement}
 */
export function AppRoot({ initialRepo }) {
  const [repo, setRepo] = useState(initialRepo)
  const switchRepo = useCallback((next) => {
    process.env.GHUI_REPO = next
    process.env.GHUI_REPO_SOURCE = 'switch'
    // A launch like `lazyhub a/b#42` must not open #42 in the repo switched to.
    delete process.env.GHUI_PR
    delete process.env.GHUI_ISSUE
    delete process.env.GHUI_VIEW
    setRepo(next)
  }, [])
  return <App key={repo} repo={repo} onSwitchRepo={switchRepo} />
}

/**
 * Draw the app. `onExit` runs once Ink has unmounted (q, Ctrl+C or a fatal render error): the
 * launcher ends the process there, because the editor socket would otherwise keep it alive
 * with the terminal still in the alternate screen and raw mode.
 * @param {{ onExit?: (error?: Error) => void }} [opts]
 */
export function renderApp({ onExit } = {}) {
  const repo = process.env.GHUI_REPO || ''
  migrateStateJsonToToml()

  // Enter alternate screen buffer — terminal restores on exit (like lazygit / vim)
  process.stdout.write('\x1b[?1049h\x1b[H')

  process.on('exit', restoreTerminal)

  const initialTheme = readRawThemeCfg()
  try {
    const { unmount, waitUntilExit } = render(
      <ConfigProvider>
        <ThemeProvider initialTheme={initialTheme}>
          <KeyScopeProvider>
            <AppRoot initialRepo={repo} />
          </KeyScopeProvider>
        </ThemeProvider>
      </ConfigProvider>,
      { stdout: vitals.wrapStdout(terminalStdout()) }
    )

    // When Ink exits (useApp().exit() called), also restore terminal
    // Ink emits its own cleanup; we hook the process 'exit' above which covers it.
    // Store unmount so bootstrap can use it if needed.
    process.env._GHUI_UNMOUNT = '1'
    if (onExit) waitUntilExit().then(() => onExit(), err => onExit(err))
    return unmount
  } catch (err) {
    logger.error('Fatal App Crash', err)
    restoreTerminal()
    process.exit(1)
  }
}
