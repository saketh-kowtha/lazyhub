/**
 * src/ui/actions.js — Central action registry for the command palette.
 *
 * Each action shape:
 * {
 *   id:       string          — unique identifier (e.g. 'pr.approve')
 *   label:    string          — human label shown in palette (e.g. 'Approve PR')
 *   hint:     string          — optional one-liner description
 *   category: string          — grouping label (e.g. 'pr', 'global')
 *   context:  string|string[] — 'global' | 'pr-list' | 'pr-detail' | 'diff' | ...
 *                               '*' means always visible regardless of context
 *   keys:     string[]        — bindings that also trigger it (display only)
 *   run:      (ctx) => void|Promise
 *                             — executes the action; receives current app context:
 *                               { pane, selectedItem, repo, onNavigate, onTheme,
 *                                 onClose, onQuit, themes }
 * }
 *
 * Context values that match panes/views:
 *   'global'    — always visible
 *   'pr-list'   — visible when pane === 'prs' and view === 'list'
 *   'pr-detail' — visible when pane === 'prs' and view === 'detail'
 *   'diff'      — visible when view === 'diff'
 *   'issues'    — visible when pane === 'issues'
 *
 * The palette resolves context via resolveContext(pane, view).
 *
 * Key bindings are NOT defined here. They live in the TOML action table
 * (`[actions.*]` in defaultConfig.toml, rebindable through `[keymaps.*]`); this
 * module reads the effective bindings so the footer, `?` help, the palette and
 * the which-key popup all show what the keyboard really does (#312).
 */

import { checkoutBranch, getRepoInfo } from '../executor.js'
// Writes are declared (R3 #481): each refreshes exactly the reads it changes.
import { mergePRDeclared, closePRDeclared, reviewPRDeclared, enableAutoMergeDeclared, disableAutoMergeDeclared } from '../data/mutations/prs.js'
import { getActionConfig } from '../config/actions.js'
import { EXPLORER_ACTIONS, dispatchExplorerAction, explorerAvailable } from '../shell/explorerChords.js'
import { copyToClipboard } from '../services/platform.js'
import { sanitize } from '../utils.js'
import { actionScopeMatches, buildEffectiveActionKeys, normalizeKeyToken } from '../config/keymap.js'
import { focusRouter } from '../focus/router.js'

// ─── Effective bindings (single source: TOML action table) ───────────────────

/**
 * Effective keys for a registry action id, after `[keymaps.*]` rebinds/unbinds.
 * @param {string} id registry action id (e.g. 'pr.approve')
 * @param {object} [config] effective config
 * @returns {string[]} key tokens, e.g. ['a'] or ['g p']
 */
export function boundKeys(id, config = getActionConfig()) {
  return effectiveKeys(config)[id] || []
}

// buildEffectiveActionKeys walks every action; key handlers call this per press.
const effectiveKeysCache = new WeakMap()
function effectiveKeys(config) {
  let keys = effectiveKeysCache.get(config)
  if (!keys) {
    keys = buildEffectiveActionKeys(config)
    effectiveKeysCache.set(config, keys)
  }
  return keys
}

/**
 * Keymap scopes live for a (pane, view) pair, most general first.
 * @param {string} pane pane id
 * @param {string} view 'list' | 'detail' | 'diff' | 'comments'
 * @param {object} [config] effective config; lets a TOML-declared dashboard tab resolve to 'tab-list'
 * @returns {string[]} keymap scopes live in that context
 */
export function contextScopes(pane, view = 'list', config = undefined) {
  if (view === 'diff') return ['global', 'diff']
  if (view === 'story') return ['global', 'pr-story']
  if (view === 'comments') return ['global', 'pr-comments']
  if (view === 'queue') return ['global', 'queue-list']
  if (view === 'detail') return ['global', pane === 'issues' ? 'issue-detail' : 'pr-detail']
  const listScope = {
    prs: 'pr-list', issues: 'issue-list', branches: 'branch-list',
    actions: 'workflow-list', notifications: 'notification-list',
  }[pane]
  if (listScope) return ['global', listScope]
  const isTab = Array.isArray(config?.tabs) && config.tabs.some(tab => tab?.id === pane)
  return isTab ? ['global', 'tab-list'] : ['global']
}

// Preconditions that hide an action from footer/help when it cannot run. `ctx`
// is what the active view reports (onPaneState({ actionCtx })); a missing field
// means "unknown", which keeps the action visible.
const WHEN = {
  'pr.merge':            c => c.prOpen !== false,
  'pr.approve':          c => c.prOpen !== false,
  'pr.request-changes':  c => c.prOpen !== false,
  'pr.close':            c => c.prOpen !== false,
  'pr.reviewers':        c => c.prOpen !== false,
  'pr.draft':            c => c.prOpen !== false,
  'pr.base':             c => c.prOpen !== false,
  'pr.auto-merge':       c => c.prOpen !== false && c.isDraft !== true,
  'pr.checks':           c => c.hasChecks !== false,
  'pr.why-red':          c => c.hasFailingChecks === true,
  'diff.edit-comment':   c => c.lineHasThread !== false,
  'diff.delete-comment': c => c.lineHasThread !== false,
}

// Footer priority per scope: ids only. Keys and labels come from the registry.
const FOOTER_IDS = {
  'pr-list': ['cursor.down', 'pr.open-selected', 'pr.diff', 'pr.approve', 'pr.merge', 'pr.filter-cycle', 'list.search'],
  'issue-list': ['cursor.down', 'issue.open-selected', 'issue.new', 'issue.filter-cycle', 'list.search'],
  'branch-list': ['cursor.down', 'branch.checkout', 'branch.new', 'branch.delete', 'branch.push'],
  'workflow-list': ['cursor.down', 'workflow.logs', 'workflow.rerun', 'workflow.cancel', 'list.search'],
  'notification-list': ['cursor.down', 'notification.open', 'notification.mark-read', 'notification.mark-all'],
  'tab-list': ['cursor.down', 'tab.open-selected', 'tab.open-browser', 'tab.next-section'],
  'queue-list': ['cursor.down', 'queue.open', 'queue.browser', 'queue.next-group', 'queue.scope', 'list.search', 'queue.more', 'list.refresh', 'app.back', 'queue.story', 'pr.why-red', 'pr.collisions'],
  'pr-detail': ['cursor.down', 'pr.diff', 'pr.checks', 'pr.approve', 'pr.merge', 'pr.comments', 'pr.open-browser', 'app.back', 'pr.why-red'],
  'issue-detail': ['cursor.down', 'issue.reply', 'issue.quote', 'issue.labels', 'issue.assignees', 'issue.open-browser', 'app.back'],
  'diff': ['cursor.down', 'diff.next-file', 'diff.next-thread', 'diff.tree', 'diff.file-jump', 'diff.split', 'list.search', 'diff.comment', 'app.back', 'diff.next-annotation'],
  global: ['cursor.down'],
  'pr-comments': ['cursor.down', 'comment.reply', 'comment.resolve', 'comment.jump', 'comment.filter', 'app.back'],
}

// The diff footer while the file tree has focus: the keys that act on the tree, not the patch.
const DIFF_TREE_FOOTER_IDS = ['cursor.down', 'diff.tree-open', 'diff.tree-close', 'diff.viewed', 'diff.explorer-focus', 'diff.tree', 'app.back']

const FOOTER_GROUP = { nav: 1, meta: 3 }

// Extra footer ids for one pane, inserted after a given id. Focus names the review queue (first-run
// transition T2, docs/mockups/review-journey.md section 2): the screen every first run lands on shows
// where the queue is.
const FOOTER_EXTRA = { focus: { after: 'tab.open-browser', ids: ['go.queue'] } }

// Hints dropped before the rest when the footer is narrow, the LAST one first; any other hint is
// dropped from the end of the row after these (FooterKeys). On Focus: settings and refresh, then
// `o browser`, then `g q queue` (T2).
const FOOTER_SHED = { focus: ['go.queue', 'tab.open-browser', 'list.refresh', 'app.settings'] }
// The diff footer keeps `q back` and the navigation keys longest; these go first, last-listed first.
// `c draft` is not shed at all: it goes only after every hint listed here, so it outlives `/ find` and `t find file`.
const DIFF_SHED = ['diff.tree', 'diff.split', 'diff.file-jump', 'diff.next-thread', 'list.search', 'diff.next-annotation']

// Shared 'list' verbs a full-screen view does not implement (kept out of its help).
const UNSUPPORTED = {
  'tab-list': new Set(['list.search']),
  'pr-comments': new Set(['list.search']),
  'issue-detail': new Set(['list.search']),
  // The review story has no find (#485: the generated owner table caught help offering `/` there).
  'pr-story': new Set(['list.search']),
}

/**
 * Actions a read-only review-context view (the diff opened from the review evidence, #127) never
 * runs: GitHub writes, the AI review, and the comments view that can write. Its footer and the
 * `?` help leave them out, so no hint offers a key the view refuses.
 */
export const REVIEW_READ_ONLY_BLOCKED = Object.freeze(new Set([
  'pr.merge', 'pr.approve', 'pr.request-changes',
  'diff.comment', 'diff.post-comment', 'diff.drafts', 'diff.edit-comment', 'diff.delete-comment',
  'diff.ai-review', 'pr.comments',
]))

function visibleIn(id, ctx) {
  if (ctx?.readOnly === true && REVIEW_READ_ONLY_BLOCKED.has(id)) return false
  const when = WHEN[id]
  return !when || when(ctx || {})
}

function describeAction(id, config) {
  const action = config?.actions?.[id]
  const keys = boundKeys(id, config)
  if (!action || keys.length === 0) return null
  return { id, key: action.hint && keys.length > 1 ? action.hint : keys[0], label: action.label || id, group: action.group || '' }
}

/**
 * Footer hints for a context, generated from the registry. Actions whose
 * precondition fails, or that have no key, are left out. `?` is last. A hint with `shed` is dropped
 * before the others when the row is too narrow (highest `shed` first).
 * @param {string} pane pane id
 * @param {string} view view id
 * @param {object} [ctx] view-reported state used by action preconditions
 * @param {object} [config] effective config
 * @returns {{key: string, label: string}[]} footer items
 */
export function contextFooterHints(pane, view, ctx = {}, config = getActionConfig()) {
  const scope = contextScopes(pane, view, config).at(-1)
  const isList = view === 'list'
  const ids = [
    ...(scope === 'diff' && ctx.treeFocus ? DIFF_TREE_FOOTER_IDS : FOOTER_IDS[scope] || ['cursor.down']),
    ...(isList ? ['app.next-pane', 'list.refresh', 'app.settings'] : []),
  ]
  const extra = isList && scope === 'tab-list' ? FOOTER_EXTRA[pane] : null
  if (extra) ids.splice(ids.indexOf(extra.after) + 1, 0, ...extra.ids)
  const shed = isList && scope === 'tab-list' ? FOOTER_SHED[pane] || [] : scope === 'diff' ? DIFF_SHED : []
  const seen = new Set()
  const hints = []
  for (const id of ids) {
    if (!visibleIn(id, ctx)) continue
    const hint = describeAction(id, config)
    if (!hint) continue
    const sig = `${hint.key}:${hint.label}`
    if (seen.has(sig)) continue
    seen.add(sig)
    // List footers are grouped: navigation | actions | meta (FooterKeys draws the separators).
    const item = { id, key: hint.key, label: hint.label }
    if (isList) item.group = FOOTER_GROUP[hint.group] ?? 2
    if (shed.includes(id)) item.shed = shed.indexOf(id) + 1
    hints.push(item)
  }
  const help = describeAction('app.help', config)
  if (help) hints.push({ id: help.id, key: help.key, label: help.label })
  return hints
}

/**
 * Every key valid in a context (for the `?` overlay), generated from the registry.
 * @param {string} pane pane id
 * @param {string} view view id
 * @param {object} [ctx] view-reported state used by action preconditions
 * @param {object} [config] effective config
 * @returns {{key: string, label: string, group: string}[]} help rows
 */
export function contextHelpRows(pane, view, ctx = {}, config = getActionConfig()) {
  const scopes = contextScopes(pane, view, config).filter(s => s !== 'global')
  const rows = []
  const seen = new Set()
  for (const [id, action] of Object.entries(config?.actions || {})) {
    if (!scopes.some(s => actionScopeMatches(action.scope, s))) continue
    if (scopes.some(s => UNSUPPORTED[s]?.has(id))) continue
    if (!visibleIn(id, ctx)) continue
    const hint = describeAction(id, config)
    if (!hint) continue
    const sig = `${hint.key}:${hint.label}`
    if (seen.has(sig)) continue
    seen.add(sig)
    rows.push({ id, key: hint.key, label: action.description || hint.label, group: hint.group, own: ownsScope(action.scope, scopes), only: String(action.scope).split(',').every(d => scopes.includes(d)) })
  }
  // The view's own keys first, then the verbs it shares with other lists: a short help overlay
  // clips the end, and must never hide the keys only this view has (matches the footer).
  // Keys only this view has come before the verbs it shares with the PR list or the detail (`g v` before `m`).
  return [...rows.filter(r => r.only), ...rows.filter(r => r.own && !r.only), ...rows.filter(r => !r.own)]
}

/**
 * True when an action is declared for one of the view's own scopes, not only the shared `list` one.
 * @param {string} actionScope declared scope(s), comma separated
 * @param {string[]} scopes the view's scopes
 * @returns {boolean}
 */
function ownsScope(actionScope, scopes) {
  return String(actionScope || '').split(',').some(declared => declared !== 'list' && scopes.includes(declared))
}

// A two-key chord: a prefix (`g`, or a modified key such as `Ctrl+W`, #788) and one plain key.
const CHORD_RE = /^(Ctrl\+\S|\S) (\S)$/

/**
 * Continuations of a prefix key (e.g. `g`) valid in a context, for the which-key popup.
 * @param {string} prefix prefix key
 * @param {string} pane pane id
 * @param {string} view view id
 * @param {object} [config] effective config
 * @returns {{key: string, label: string, actionId: string, global: boolean}[]} continuations
 */
export function prefixContinuations(prefix, pane, view, config = getActionConfig()) {
  const scopes = contextScopes(pane, view, config)
  const out = []
  for (const [id, action] of Object.entries(config?.actions || {})) {
    if (!scopes.some(s => actionScopeMatches(action.scope, s))) continue
    for (const token of boundKeys(id, config)) {
      const m = token.match(CHORD_RE)
      if (m && m[1] === prefix) {
        out.push({ key: m[2], label: action.label || id, actionId: id, global: action.scope === 'global' })
      }
    }
  }
  if (boundKeys('cursor.top', config).includes(`${prefix}${prefix}`)) {
    out.unshift({ key: prefix, label: 'top of list', actionId: 'cursor.top', global: false })
  }
  return out
}

/**
 * Prefix keys in use by the registry (first half of any two-key `x y` binding).
 * @param {object} [config] effective config
 * @returns {Set<string>} prefix keys
 */
export function registeredPrefixes(config = getActionConfig()) {
  let prefixes = prefixCache.get(config)
  if (!prefixes) {
    prefixes = new Set()
    for (const id of Object.keys(config?.actions || {})) {
      for (const token of boundKeys(id, config)) {
        const m = token.match(CHORD_RE)
        if (m) prefixes.add(m[1])
      }
    }
    prefixCache.set(config, prefixes)
  }
  return prefixes
}

const prefixCache = new WeakMap()

// ─── Recent use (session scope) ──────────────────────────────────────────────

const recentUse = new Map()
let useCounter = 0

/**
 * Remember that an action ran, so the palette ranks it higher next time.
 * @param {string} id action id
 */
export function recordActionUse(id) {
  recentUse.set(id, ++useCounter)
}

/** Forget recent use (tests). */
export function resetActionUse() {
  recentUse.clear()
  useCounter = 0
}

// Bonus 9 for the most recent action, one less per later action, floor 1.
function recencyBonus(id) {
  const at = recentUse.get(id)
  return at == null ? 0 : Math.max(1, 9 - (useCounter - at))
}

// ─── Fuzzy match algorithm ────────────────────────────────────────────────────

/**
 * Score a label against a query string using subsequence / initials matching.
 *
 * Algorithm:
 *   1. Exact substring match → score 100 (highest relevance)
 *   2. Word prefix match (every query word is a prefix of some label word) → score 70
 *   3. Initials match (query chars match first char of consecutive label words) → score 50
 *   4. Subsequence match (all query chars appear in order in label) → score 10–30
 *   5. No match → score -1
 *
 * Returns -1 if no match at all; higher scores = better match.
 *
 * @param {string} label   — action label to test
 * @param {string} query   — user query string
 * @returns {number}
 */
export function fuzzyScore(label, query) {
  if (!query) return 100
  const l = label.toLowerCase()
  const q = query.toLowerCase().trim()
  if (!q) return 100

  // 1. Exact substring
  if (l.includes(q)) return 100

  const queryWords = q.split(/\s+/).filter(Boolean)
  const labelWords = l.split(/[\s\-_()/]+/).filter(Boolean)

  // 2. All query words are prefixes of some label word (in order or any order)
  const allWordPrefixes = queryWords.every(qw =>
    labelWords.some(lw => lw.startsWith(qw))
  )
  if (allWordPrefixes) return 70

  // 3. Initials match — query chars match the first letter of consecutive label words
  //    e.g. "mrsq" → "Merge PR (squash)" — m=merge, r=pr? No. Let's try label initials.
  //    initials: m, p, s from "merge pr squash" → "mps"; query "mrsq" would not match.
  //    But "mr sq" split → ["mr","sq"] and we do word-prefix check (handled above).
  const initials = labelWords.map(w => w[0]).join('')
  if (q.length <= initials.length && initials.startsWith(q)) return 50
  if (initials.includes(q)) return 45

  // 4. Subsequence match — every char in query appears in label in order
  let qi = 0
  for (let i = 0; i < l.length && qi < q.length; i++) {
    if (l[i] === q[qi]) qi++
  }
  if (qi === q.length) {
    // Score by coverage: shorter label relative to query = better
    return Math.max(10, 30 - Math.floor((l.length - q.length) / 3))
  }

  return -1
}

// Palette context -> keymap scope, for the contexts that have their own bindings.
const PALETTE_SCOPE = {
  'pr-list': 'pr-list', 'pr-detail': 'pr-detail', diff: 'diff', issues: 'issue-list',
  'issues-detail': 'issue-detail', branches: 'branch-list', actions: 'workflow-list',
  notifications: 'notification-list', queue: 'queue-list',
}

function keyLiveIn(action, context) {
  const scope = action.registryScope
  const keymapScope = PALETTE_SCOPE[context]
  if (!scope || !keymapScope) return true
  return String(scope).split(',').includes('global') || actionScopeMatches(scope, keymapScope)
}

/**
 * Split a trailing number off the query: "go to pr 15474" -> { text: 'go to pr', number: 15474 }.
 * @param {string} query user query
 * @returns {{ text: string, number: number|null }} the words and the number (null when none is typed)
 */
export function splitNumberArg(query) {
  const m = String(query ?? '').trim().match(/^(.*?)\s*#?(\d+)$/)
  if (!m || !m[1]) return { text: String(query ?? ''), number: null }
  return { text: m[1], number: Number.parseInt(m[2], 10) }
}

/**
 * What Tab puts in the query for an action: the label, without the "#..." placeholder of an
 * action that takes a number, so the number can be typed straight after it.
 * @param {object} action palette action
 * @returns {string} query text
 */
export function completionFor(action) {
  const label = action.numberArg ? action.label.replace(/\s*#….*$/, '') : action.label
  return `${label} `
}

/**
 * The argument text after the action's label in the query (the number of a "Go to" action).
 * @param {object} action palette action
 * @param {string} query user query
 * @returns {string} argument text
 */
export function argsFor(action, query) {
  if (action.numberArg) return String(splitNumberArg(query).number ?? '')
  const q = String(query ?? '').trim()
  return q.toLowerCase().startsWith(action.label.toLowerCase()) ? q.slice(action.label.length).trim() : ''
}

/**
 * Filter and rank actions for the given query and current context.
 *
 * @param {object[]} actions   — full action list
 * @param {string}   query     — user query (may be empty)
 * @param {string}   context   — resolved context string from resolveContext()
 * @param {number}   [limit=8] max results to return
 * @param {object}   [runCtx]  the context run() will get; an action whose `when` says it cannot work there is not listed
 * @returns {object[]}         — scored and sorted actions (score attached as ._score)
 */
export function filterActions(actions, query, context, limit = 8, runCtx = undefined) {
  const results = []
  const { text, number } = splitNumberArg(query)

  for (let action of actions) {
    // An action that needs something this view cannot give is hidden, not listed as a no-op (#709).
    if (runCtx && action.when && !action.when(runCtx)) continue
    // Context gate: skip actions not relevant to current view
    const ctx = Array.isArray(action.context) ? action.context : [action.context]
    if (!ctx.includes('global') && !ctx.includes(context) && !ctx.includes('*')) {
      continue
    }

    // Show a key only where it is bound: `Checkout [b]` is a PR-list key, not a PR-detail one (#449).
    if (action.keys?.length && !keyLiveIn(action, context)) action = { ...action, keys: [] }

    // "Go to PR 15474": the number is the action's argument, so only the words are matched.
    const q = action.numberArg && number != null ? text : query
    const labelScore = fuzzyScore(action.label, q)
    // The hint and the id only count for a real match; a scattered subsequence ("tree" in "Go to Pull
    // Requests") is a label-only fallback, or every word matches everything.
    const strong = (n) => (n >= 45 ? n : -1)
    const hintScore  = action.hint ? strong(fuzzyScore(action.hint, q)) : -1
    const idScore    = strong(fuzzyScore(action.id, q))
    // Typing an action's own short name ('tree', 'viewed') puts it first.
    const exact = q && [action.hint, action.label].some(n => String(n || '').toLowerCase() === q.trim().toLowerCase()) ? 120 : -1
    const score = Math.max(labelScore, hintScore, idScore, exact)

    if (score >= 0) {
      results.push({ ...action, _score: score + recencyBonus(action.id) })
    }
  }

  // Scattered-letter matches (score under 45) are a fallback for a typo, not noise next to real matches:
  // "tree" must not also list "Go to Pull Requests".
  if (results.some(r => r._score >= 45)) {
    for (let i = results.length - 1; i >= 0; i--) if (results[i]._score < 45) results.splice(i, 1)
  }

  // Sort by score descending, then by label alphabetically as tiebreaker
  results.sort((a, b) => {
    if (b._score !== a._score) return b._score - a._score
    // The current view's own actions (live only here) before the ones it shares with other views, then the
    // global ones; inside a group, the registry's order (navigation, then verbs).
    const rank = (x) => {
      const ctx = Array.isArray(x.context) ? x.context : [x.context]
      return ctx.includes('global') ? 2 : ctx.length === 1 ? 0 : 1
    }
    if (rank(a) !== rank(b)) return rank(a) - rank(b)
    if (rank(a) < 2 && a.order != null && b.order != null) return a.order - b.order
    return a.label.localeCompare(b.label)
  })

  return results.slice(0, limit)
}

/**
 * Map (pane, view) to the context string used for action filtering.
 *
 * @param {string} pane  — e.g. 'prs', 'issues', 'branches'
 * @param {string} view  — e.g. 'list', 'detail', 'diff'
 * @returns {string}
 */
export function resolveContext(pane, view) {
  if (view === 'diff')    return 'diff'
  if (view === 'detail')  return pane === 'prs' ? 'pr-detail' : `${pane}-detail`
  if (view === 'list')    return pane === 'prs' ? 'pr-list'   : pane
  return view
}

// ─── Action registry ──────────────────────────────────────────────────────────

/**
 * Build the full action list. Called with app-level callbacks so actions can
 * navigate, change theme, and call executor functions.
 *
 * @param {object} callbacks
 * @param {Function} callbacks.onNavigate  — ({ pane, view, itemNumber, filter })
 * @param {Function} callbacks.onTheme     — (themeName)
 * @param {Function} callbacks.onClose     — close palette
 * @param {Function} callbacks.onQuit      — exit app
 * @param {string[]} callbacks.themes      — available theme names
 * @returns {object[]}
 */
export function buildActions({ onNavigate, onTheme, onClose, onQuit, themes = [] }) {
  const actions = []

  // ── Global actions (always visible) ────────────────────────────────────────

  actions.push({
    id:       'global.quit',
    label:    'Quit',
    hint:     'Exit the application',
    category: 'global',
    context:  'global',
    keys:     ['q'],
    run:      () => { onClose(); onQuit() },
  })

  actions.push({
    id:       'global.help',
    label:    'Show Help',
    hint:     'Toggle keyboard reference overlay',
    category: 'global',
    context:  'global',
    keys:     ['?'],
    when:     ctx => !!ctx.onHelp,
    run:      (ctx) => { onClose(); ctx.onHelp() },
  })

  actions.push({
    id:       'global.switch-repo',
    label:    'Switch repository',
    hint:     'Pick another repository to open in this session',
    category: 'global',
    context:  'global',
    keys:     [],
    when:     ctx => !!ctx.onSwitchRepo,
    run:      (ctx) => { onClose(); ctx.onSwitchRepo() },
  })

  actions.push({
    id:       'global.refresh',
    label:    'Refresh',
    hint:     'Refresh current view, bypass cache',
    category: 'global',
    context:  'global',
    keys:     ['r'],
    // A list lends its own refresh; every other view refreshes through the key it already has.
    run:      (ctx) => { onClose(); if (ctx.onRefresh) ctx.onRefresh(); else pressKeysOf('list.refresh') },
  })

  actions.push({
    id:       'global.theme.cycle',
    label:    'Cycle Theme',
    hint:     'Switch to next available theme',
    category: 'global',
    context:  'global',
    keys:     [],
    run:      (ctx) => {
      const idx = themes.indexOf(ctx.themeName || '')
      const next = themes[(idx + 1) % Math.max(themes.length, 1)]
      if (next) { onTheme(next); onClose() }
    },
  })

  // Theme switchers — one per theme
  for (const name of themes) {
    actions.push({
      id:       `theme.${name}`,
      label:    `Switch theme: ${name}`,
      hint:     `Apply the ${name} colour scheme`,
      category: 'theme',
      context:  'global',
      keys:     [],
      run:      () => { onTheme(name); onClose() },
    })
  }

  // Pane navigation
  for (const p of ['prs', 'issues', 'branches', 'actions', 'notifications']) {
    const label = { prs: 'Pull Requests', issues: 'Issues', branches: 'Branches', actions: 'Actions', notifications: 'Notifications' }[p]
    actions.push({
      id:       `pane.${p}`,
      label:    `Go to ${label}`,
      hint:     `Switch to the ${label} pane`,
      category: 'navigation',
      context:  'global',
      keys:     [],
      run:      () => { onNavigate({ pane: p }); onClose() },
    })
  }

  // Explorer chords (Ctrl+W h/l/</>, #788): listed only while an explorer pane listens (#709).
  const explorerLabels = {
    'go.explorer-left': ['Explorer: focus left', 'Move focus to the explorer\'s left column'],
    'go.explorer-right': ['Explorer: focus right', 'Move focus to the explorer\'s right column'],
    'go.explorer-shrink': ['Explorer: narrower', 'Shrink the explorer column'],
    'go.explorer-grow': ['Explorer: wider', 'Grow the explorer column'],
  }
  for (const id of EXPLORER_ACTIONS) {
    actions.push({
      id,
      label:    explorerLabels[id][0],
      hint:     explorerLabels[id][1],
      category: 'navigation',
      context:  'global',
      keys:     [],
      when:     () => explorerAvailable(),
      run:      () => { onClose(); dispatchExplorerAction(id) },
    })
  }

  // ── PR list context ─────────────────────────────────────────────────────────

  actions.push({
    id:       'pr.open-selected',
    label:    'Open PR Detail',
    hint:     'Open the focused pull request',
    category: 'pr',
    context:  'pr-list',
    keys:     ['Enter'],
    when:     ctx => !!(ctx.openItem || ctx.selectedItem?.number),
    run:      (ctx) => {
      onClose()
      if (ctx.openItem) ctx.openItem('detail')
      else onNavigate({ pane: 'prs', view: 'detail', itemNumber: ctx.selectedItem.number })
    },
  })

  // The queue is read-only: Enter opens the row's evidence view, and so does this.
  actions.push({
    id:       'queue.open',
    label:    'Open PR',
    hint:     'Open the focused pull request of the review queue',
    category: 'pr',
    context:  'queue',
    keys:     ['Enter'],
    when:     ctx => !!ctx.openItem,
    run:      (ctx) => { onClose(); ctx.openItem('detail') },
  })

  actions.push({
    id:       'pr.open-diff',
    label:    'Open PR Diff',
    hint:     'Open diff view for the focused pull request',
    category: 'pr',
    context:  ['pr-list', 'pr-detail'],
    keys:     ['d'],
    when:     ctx => !!(ctx.openItem || ctx.selectedItem?.number),
    run:      (ctx) => {
      onClose()
      if (ctx.openItem) ctx.openItem('diff')
      else onNavigate({ pane: 'prs', view: 'diff', itemNumber: ctx.selectedItem.number })
    },
  })

  actions.push({
    id:       'pr.merge',
    write:    true,
    confirmText: (ctx) => `Merge PR #${ctx.selectedItem?.number} using the default strategy?`,
    label:    'Merge PR',
    hint:     'Merge the focused pull request (default strategy)',
    category: 'pr',
    context:  ['pr-list', 'pr-detail'],
    keys:     ['m'],
    run:      (ctx) => {
      if (ctx.selectedItem?.number && ctx.repo) {
        onClose()
        return mergePRDeclared(ctx.repo, ctx.selectedItem.number, 'merge')
      }
    },
  })

  actions.push({
    id:       'pr.merge.squash',
    write:    true,
    confirmText: (ctx) => `Squash-merge PR #${ctx.selectedItem?.number}?`,
    label:    'Merge PR (squash)',
    hint:     'Squash-merge the focused pull request',
    category: 'pr',
    context:  ['pr-list', 'pr-detail'],
    keys:     [],
    run:      (ctx) => {
      if (ctx.selectedItem?.number && ctx.repo) {
        onClose()
        return mergePRDeclared(ctx.repo, ctx.selectedItem.number, 'squash')
      }
    },
  })

  actions.push({
    id:       'pr.merge.rebase',
    write:    true,
    confirmText: (ctx) => `Rebase-merge PR #${ctx.selectedItem?.number}?`,
    label:    'Merge PR (rebase)',
    hint:     'Rebase-merge the focused pull request',
    category: 'pr',
    context:  ['pr-list', 'pr-detail'],
    keys:     [],
    run:      (ctx) => {
      if (ctx.selectedItem?.number && ctx.repo) {
        onClose()
        return mergePRDeclared(ctx.repo, ctx.selectedItem.number, 'rebase')
      }
    },
  })

  // Auto-merge has no default key (M is the merged filter, #448); it lives in the
  // merge picker (m) and here. Enable uses the repo's preferred allowed method.
  actions.push({
    id:       'pr.auto-merge',
    write:    true,
    confirmText: (ctx) => `${ctx.selectedItem?.autoMergeRequest ? 'Disable' : 'Enable'} auto-merge on PR #${ctx.selectedItem?.number}?`,
    label:    'Toggle auto-merge',
    hint:     'Enable or disable auto-merge on the focused pull request',
    category: 'pr',
    context:  ['pr-list', 'pr-detail'],
    keys:     [],
    run:      async (ctx) => {
      if (!ctx.selectedItem?.number || !ctx.repo) return undefined
      onClose()
      if (ctx.selectedItem.autoMergeRequest) return disableAutoMergeDeclared(ctx.repo, ctx.selectedItem.number)
      const info = await getRepoInfo(ctx.repo)
      const method = info?.squashMergeAllowed ? 'squash' : info?.mergeCommitAllowed === false && info?.rebaseMergeAllowed ? 'rebase' : 'merge'
      return enableAutoMergeDeclared(ctx.repo, ctx.selectedItem.number, method)
    },
  })

  actions.push({
    id:       'pr.approve',
    write:    true,
    confirmText: (ctx) => `Approve PR #${ctx.selectedItem?.number}?`,
    label:    'Approve PR',
    hint:     'Submit an approving review for the focused pull request',
    category: 'pr',
    context:  ['pr-list', 'pr-detail'],
    keys:     ['a'],
    run:      (ctx) => {
      if (ctx.selectedItem?.number && ctx.repo) {
        onClose()
        return reviewPRDeclared(ctx.repo, ctx.selectedItem.number, 'approve')
      }
    },
  })

  actions.push({
    id:       'pr.request-changes',
    write:    true,
    confirmText: (ctx) => `Request changes on PR #${ctx.selectedItem?.number}?`,
    label:    'Request Changes on PR',
    hint:     'Submit a request-changes review for the focused pull request',
    category: 'pr',
    context:  ['pr-list', 'pr-detail'],
    keys:     ['x'],
    run:      (ctx) => {
      if (ctx.selectedItem?.number && ctx.repo) {
        onClose()
        return reviewPRDeclared(ctx.repo, ctx.selectedItem.number, 'request-changes')
      }
    },
  })

  actions.push({
    id:       'pr.checkout',
    write:    true,
    confirmText: (ctx) => `Check out the branch of PR #${ctx.selectedItem?.number} in the current directory?`,
    label:    'Checkout PR Branch',
    hint:     'Checkout the pull request branch locally',
    category: 'pr',
    context:  ['pr-list', 'pr-detail'],
    keys:     ['c'],
    run:      (ctx) => {
      if (ctx.localGit === false) {
        throw new Error(`No local checkout of ${ctx.repo} here; run lazyhub inside a clone to check out its PRs`)
      }
      if (ctx.selectedItem?.number && ctx.repo) {
        onClose()
        return checkoutBranch(ctx.repo, ctx.selectedItem.number)
      }
    },
  })

  actions.push({
    id:       'pr.copy-url',
    label:    'Copy PR URL',
    hint:     'Copy the pull request URL to clipboard',
    category: 'pr',
    context:  ['pr-list', 'pr-detail'],
    keys:     ['y'],
    when:     ctx => !!ctx.selectedItem?.url,
    run:      (ctx) => {
      onClose()
      return copyToClipboard(ctx.selectedItem.url)
    },
  })

  // ── Issue list context ──────────────────────────────────────────────────────

  actions.push({
    id:       'issue.open-selected',
    label:    'Open Issue',
    hint:     'Open the focused issue',
    category: 'issue',
    context:  'issues',
    keys:     ['Enter'],
    when:     ctx => !!ctx.openItem,
    run:      (ctx) => { onClose(); ctx.openItem('detail') },
  })

  actions.push({
    id:       'issue.copy-url',
    label:    'Copy Issue URL',
    hint:     'Copy the issue URL to clipboard',
    category: 'issue',
    context:  'issues',
    keys:     ['y'],
    when:     ctx => !!ctx.selectedItem?.url,
    run:      (ctx) => {
      onClose()
      return copyToClipboard(ctx.selectedItem.url)
    },
  })

  actions.push({
    id:       'pr.close',
    write:    true,
    confirmText: (ctx) => `Close PR #${ctx.selectedItem?.number} without merging?`,
    destructive: true,
    label:    'Close PR',
    hint:     'Close the focused pull request without merging',
    category: 'pr',
    context:  ['pr-list', 'pr-detail'],
    keys:     [],
    run:      (ctx) => {
      if (ctx.selectedItem?.number && ctx.repo) {
        onClose()
        return closePRDeclared(ctx.repo, ctx.selectedItem.number)
      }
    },
  })

  actions.push({
    id:       'pr.scope.cycle',
    label:    'Cycle PR Scope',
    hint:     'Cycle scope: all → own → reviewing → oldest first',
    category: 'pr',
    context:  'pr-list',
    keys:     [],
    when:     ctx => !!ctx.onCycleScope,
    run:      (ctx) => { onClose(); ctx.onCycleScope() },
  })

  // Goto by number
  actions.push({
    id:       'pr.goto',
    label:    'Go to PR #…',
    hint:     'Jump to a specific pull request by number',
    category: 'navigation',
    context:  'global',
    keys:     [],
    numberArg: true,
    run:      (ctx) => {
      // The palette's Tab-complete fills in the action name; the number typed after it is _args.
      const num = parseInt(ctx._args, 10)
      if (!(num > 0)) throw new Error('Type a PR number after "Go to PR"')
      onNavigate({ pane: 'prs', view: 'detail', itemNumber: num })
      onClose()
    },
  })

  actions.push({
    id:       'issue.goto',
    label:    'Go to Issue #…',
    hint:     'Jump to a specific issue by number',
    category: 'navigation',
    context:  'global',
    keys:     [],
    numberArg: true,
    run:      (ctx) => {
      const num = parseInt(ctx._args, 10)
      if (!(num > 0)) throw new Error('Type an issue number after "Go to Issue"')
      onNavigate({ pane: 'issues', view: 'detail', itemNumber: num })
      onClose()
    },
  })

  const handWritten = actions.map(withRegistryKeys)
  const covered = new Set(handWritten.map(a => a.registryId).filter(Boolean))
  const fromRegistry = registryActions(covered, onClose)
  return [...handWritten, ...fromRegistry].map(withWriteTarget).map(guardWrite)
}

/**
 * Confirmation is a property of the action: every write-classified action
 * (`write: true`) needs the user's yes before it runs, whatever invoked it.
 * The palette asks via confirmationFor(); guardWrite() makes run() fail closed
 * for any caller that skipped the question.
 * @param {object} action palette action
 * @param {object} ctx run context ({ selectedItem, ... })
 * @returns {{ message: string, destructive: boolean }|null} null when no confirmation is needed
 */
export function confirmationFor(action, ctx = {}) {
  if (!action?.write) return null
  const title = ctx.selectedItem?.title ? ` (${sanitize(String(ctx.selectedItem.title))})` : ''
  const message = typeof action.confirmText === 'function' ? action.confirmText(ctx) : `${action.label}?`
  return { message: `${message}${title}`, destructive: !!action.destructive }
}

// A write on a PR needs the PR and its repository; without them the action is not listed (#709).
function withWriteTarget(action) {
  if (!action.write || action.when) return action
  return { ...action, when: ctx => !!(ctx.selectedItem?.number && ctx.repo) }
}

function guardWrite(action) {
  if (!action.write) return action
  const run = action.run
  return {
    ...action,
    run: (ctx = {}) => {
      if (ctx._confirmed !== true) throw new Error(`${action.label} needs confirmation`)
      return run(ctx)
    },
  }
}

// Palette ids that stand for a registry action under a different id.
const REGISTRY_ID = {
  'global.help': 'app.help',
  'global.refresh': 'list.refresh',
  'global.quit': 'app.back',
  'pr.open-diff': 'pr.diff',
  'pr.scope.cycle': 'pr.scope-cycle',
  'pane.prs': 'go.prs',
  'pane.issues': 'go.issues',
  'pane.branches': 'go.branches',
  'pane.actions': 'go.actions',
  'pane.notifications': 'go.notifications',
}

// Show the bindings the keyboard really has (rebinds included), not literals. A hand-written action
// is also offered wherever its registry action is live (`m` merges from the diff too).
function withRegistryKeys(action) {
  const config = getActionConfig()
  const id = REGISTRY_ID[action.id] || action.id
  if (!config?.actions?.[id]) return action
  const own = Array.isArray(action.context) ? action.context : [action.context]
  // A write is not offered in the diff by the palette (#127 audit: the review diff is read-only); its key still works there.
  const context = own.includes('global') || action.write ? own : [...new Set([...own, ...paletteContextsFor(id, config.actions[id].scope)])]
  return { ...action, context, keys: boundKeys(id, config), registryId: id, registryScope: config.actions[id].scope, order: Object.keys(config.actions).indexOf(id) }
}

// ─── Registry actions in the palette ─────────────────────────────────────────
// Every action of the TOML registry that has a key is a palette entry, so a new action needs no second
// list (QA 27.0.5 #8). Running one presses its key through the focus router, after the palette has closed:
// the view that owns the key does exactly what the key does. Hand-written entries above stay for the
// actions that need more than a key (the write confirmations, "Go to PR #...", themes).

/** Registry ids that are not palette entries, with the reason. Mirrored, with the same reasons, by the contract test. */
const PALETTE_EXCLUDED = new Set([
  'cursor.down', 'cursor.up', 'cursor.top', 'cursor.bottom', // motion keys are not commands
  'app.jump-pane', // nine digits; the palette has "Go to <pane>"
  'app.leader', // a prefix key
  'command-palette.open', // already open
  'app.logs', // LAZYHUB_DEBUG=1 only
])
// Global keys that only a list view (or the queue) listens to.
const LIST_ONLY = new Set(['app.next-pane', 'app.prev-pane', 'app.settings'])
const LIST_CONTEXTS = ['pr-list', 'issues', 'branches', 'actions', 'notifications', 'queue', 'focus']
const ALL_VIEWS = [
  ['prs', 'list'], ['prs', 'detail'], ['prs', 'diff'], ['prs', 'comments'], ['prs', 'story'], ['focus', 'queue'],
  ['issues', 'list'], ['issues', 'detail'], ['branches', 'list'], ['actions', 'list'], ['notifications', 'list'],
]

/**
 * The palette contexts (see resolveContext) where a registry action's scope is live.
 * @param {string} id registry id
 * @param {string} scope declared scope(s)
 * @returns {string[]} contexts; ['global'] for a global key
 */
function paletteContextsFor(id, scope) {
  const declared = String(scope || '').split(',')
  if (declared.includes('global')) return LIST_ONLY.has(id) ? LIST_CONTEXTS : ['global']
  const out = new Set()
  for (const [pane, view] of ALL_VIEWS) {
    if (contextScopes(pane, view).some(s => actionScopeMatches(scope, s))) out.add(resolveContext(pane, view))
  }
  if (declared.includes('tab-list')) out.add('focus')
  return [...out]
}

const NAMED_KEYS = {
  Enter: { return: true }, Esc: { escape: true }, Tab: { tab: true }, 'Shift+Tab': { tab: true, shift: true },
  Up: { upArrow: true }, Down: { downArrow: true }, Left: { leftArrow: true }, Right: { rightArrow: true },
  PageUp: { pageUp: true }, PageDown: { pageDown: true },
}

/**
 * The key events that type one binding token: `g v` is two presses, `]e` is two, `Ctrl+W h` is two.
 * @param {string} token normalised binding token
 * @returns {{ input: string, key: object }[]} events, in order
 */
export function eventsForToken(token) {
  const events = []
  const press = (t) => {
    if (NAMED_KEYS[t]) return events.push({ input: '', key: { ...NAMED_KEYS[t] } })
    if (t === 'Space') return events.push({ input: ' ', key: {} })
    const mod = t.match(/^(Ctrl|Meta|Shift)\+(.+)$/)
    if (mod) return events.push({ input: mod[1] === 'Shift' ? mod[2] : mod[2].toLowerCase(), key: mod[1] === 'Ctrl' ? { ctrl: true } : mod[1] === 'Meta' ? { meta: true } : { shift: true } })
    return events.push({ input: t, key: {} })
  }
  const parts = String(token).split(/\s+/).filter(Boolean)
  for (const part of parts) {
    // `]e` and `gg` are written without a space but are two presses.
    if (parts.length === 1 && part.length > 1 && !NAMED_KEYS[part] && part !== 'Space' && !/^(Ctrl|Meta|Shift)\+/.test(part)) {
      for (const ch of part) press(ch)
    } else press(part)
  }
  return events
}

/**
 * Press a registry action's first key, as if typed. Used after the palette closed, so the view that
 * owns the key receives it; the short delay lets the palette's keyboard claim go first.
 * @param {string} id registry id
 */
function pressKeysOf(id) {
  const token = boundKeys(id)[0]
  if (!token) return
  const events = eventsForToken(normalizeKeyToken(token))
  setTimeout(() => { for (const e of events) focusRouter.dispatch(e.input, e.key) }, 40)
}

// First clause of a description: what the palette shows as the label.
function labelOf(action) {
  const text = String(action.description || action.label || '').replace(/\s*\(.*$/, '').replace(/;.*$/, '').trim()
  return text ? text[0].toUpperCase() + text.slice(1) : action.label
}

function registryActions(covered, onClose) {
  const config = getActionConfig()
  const out = []
  for (const [id, def] of Object.entries(config?.actions || {})) {
    if (covered.has(id) || PALETTE_EXCLUDED.has(id)) continue
    if (boundKeys(id, config).length === 0) continue
    const context = paletteContextsFor(id, def.scope)
    if (context.length === 0) continue
    const isExplorer = EXPLORER_ACTIONS.includes(id)
    out.push({
      id,
      registryId: id,
      registryScope: def.scope,
      order: Object.keys(config.actions).indexOf(id),
      label: labelOf(def),
      hint: def.label || '',
      category: String(def.scope).split(',')[0],
      context,
      keys: boundKeys(id, config),
      when: isExplorer ? () => explorerAvailable() : undefined,
      run: () => {
        onClose()
        if (isExplorer) dispatchExplorerAction(id)
        else pressKeysOf(id)
      },
    })
  }
  return out
}
