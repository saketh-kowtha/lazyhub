/**
 * config/schema.js — TOML config schema, defaults, validation, and merge logic.
 *
 * This is the pure (no I/O) core of the V1 user-config layer (issue #130, Phase E1).
 * `loader.js` handles all file/network I/O and calls into here.
 *
 * Exports:
 *   - SCHEMA_VERSION      current schema version string
 *   - BUILTIN_SCOPES      the six built-in permission scopes (ARCHITECT_DECISIONS §7)
 *   - DEFAULT_CONFIG      full JS defaults — emergency fallback + canonical shape.
 *                         Values MUST mirror defaultConfig.toml (enforced by a test).
 *   - validateConfig(raw) → { config, warnings }  type-checks a parsed TOML object,
 *                         drops invalid/unknown keys (never throws), collects warnings.
 *   - mergeConfig(a, b)   deep merge (b wins); plain objects merge, arrays/scalars replace.
 *   - mergePlatformKeymaps(keymaps, platform)  fold [keymaps.ctx.<platform>] onto base.
 *   - expandConfigPaths(config)  expand leading ~ to homedir() for known path fields.
 *
 * Validation philosophy (issue acceptance #2):
 *   - unknown key  → warn, ignore that key (don't crash)
 *   - wrong type   → warn, ignore that key (default fills in via merge)
 *   - valid value  → keep
 */

import { homedir } from 'os'
import { join } from 'path'
import { checkPaneFilter } from './tab-filter.js'
import { BUILTIN_THEME_NAMES } from '../themes/names.js'

export const SCHEMA_VERSION = '1.0'

const PLATFORMS = ['darwin', 'linux', 'win32']

const SCOPE_BOOL_KEYS = ['allow_reads', 'allow_writes', 'allow_approvals', 'allow_merges', 'allow_comments']
const SCOPE_ARRAY_KEYS = ['repo_allowlist', 'branch_denylist']

// ─── Built-in permission scopes (ARCHITECT_DECISIONS §7) ────────────────────────

/** @typedef {{allow_reads:boolean,allow_writes:boolean,allow_approvals:boolean,allow_merges:boolean,allow_comments:boolean}} Scope */

function scope(/** @type {any} */ reads, /** @type {any} */ writes, /** @type {any} */ approvals, /** @type {any} */ merges, /** @type {any} */ comments) {
  return {
    allow_reads: reads,
    allow_writes: writes,
    allow_approvals: approvals,
    allow_merges: merges,
    allow_comments: comments,
  }
}

export const BUILTIN_SCOPE_NAMES = ['full', 'read-only', 'review-only', 'comment-only', 'no-merge', 'triage-only']

export const BUILTIN_SCOPES = {
  'full':         scope(true,  true,  true,  true,  true),
  'read-only':    scope(true,  false, false, false, false),
  'review-only':  scope(true,  false, true,  false, true),
  'comment-only': scope(true,  false, false, false, true),
  'no-merge':     scope(true,  true,  true,  false, true),
  'triage-only':  scope(true,  false, false, false, true), // comments on issues only — enforced in L3 #148
}

// ─── Canonical JS defaults (mirror of defaultConfig.toml) ───────────────────────

const REPO_SLUG_RE = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9._-]{1,100}$/

/**
 * Whether text is a well-formed GitHub owner/name: no leading "-" (never a gh
 * flag), no "." or ".." name (never a path segment), GitHub's length limits.
 *
 * @param {string} text
 * @returns {boolean}
 */
export function isOwnerName(text) {
  return REPO_SLUG_RE.test(text) && !text.endsWith('.')
}

export const DEFAULT_CONFIG = {
  meta: {
    schema_version: SCHEMA_VERSION,
    config_url: '',
  },
  theme: {
    name: 'lazyhub-dark',
    overrides: {},
  },
  defaults: {
    repo: '',
    repo_host: '',
  },
  app: {
    active_panes: ['focus', 'prs', 'issues', 'branches', 'actions', 'notifications'],
    default_pane: 'focus',
    mouse: false,
    ai_review_enabled: true,
  },
  panes: {
    prs:           { label: 'Pull Requests', icon: '⎇', description: 'Review and manage pull requests' },
    issues:        { label: 'Issues', icon: '⚑', description: 'Triage repository issues' },
    branches:      { label: 'Branches', icon: '⌥', description: 'Inspect and checkout branches' },
    actions:       { label: 'Actions', icon: '↯', description: 'Inspect workflow runs' },
    notifications: { label: 'Notifications', icon: '✦', description: 'Review GitHub notifications' },
  },
  features: {
    prs:     { default_filter: 'open', default_scope: 'mine', page_size: 100, generated_files: /** @type {string[]} */ ([]) },
    issues:  { default_filter: 'open', page_size: 50, refresh_seconds: 30 },
    actions: { page_size: 30 },
  },
  layout: {
    sidebar_width: 24,
    sidebar: true,
    preview_panel: true,
    preview_width: 40,
    border_style: 'round',
    compact_footer: false,
  },
  diff: {
    default_view: 'unified',
    syntax_highlight: true,
    explorer: 'auto',
  },
  editor: {
    command: 'auto',
    custom_command: '',
  },
  ipc: {
    enabled: true,
    allow_writes: false,
  },
  // Once-a-day read of GitHub's latest lazyhub release through your gh login (#892).
  updates: {
    check: true,
  },
  ui: {
    show_hints: true,
    no_color: false,
    icons: 'auto',
  },
  // Review queue scope filters (#177): organisations to offer, and named repository sets.
  // stale_days: "Start here" moves a PR with no update for more days than this to Stale.
  queue: {
    stale_days: 14,
    orgs: /** @type {string[]} */ ([]),
    sets: /** @type {Record<string, string[]>} */ ({}),
  },
  keymaps: {
    global: {
      ':': 'command-palette.open',
      '<space><space>': 'command-palette.open',
      ',': 'app.settings',
      'q': 'app.back',
      '?': 'app.help',
      'Ctrl+D': 'debug.dump-state',
    },
    'pr-list': {
      'j': 'cursor.down',
      'k': 'cursor.up',
      'enter': 'pr.open-selected',
      'a': 'pr.approve',
      'm': 'pr.merge',
      'r': 'list.refresh',
    },
  },
  tabs: [{
    id: 'focus',
    label: 'Focus',
    order: 0,
    key: '<space>0',
    panes: [
      { kind: 'prs', filter: { reviewer: '@me', state: 'open' }, title: 'Review requested', limit: 25 },
      { kind: 'prs', filter: { author: '@me', state: 'open' }, title: 'My open PRs', limit: 25 },
      { kind: 'issues', filter: { assignee: '@me', state: 'open' }, title: 'Assigned issues', limit: 25 },
    ],
  }],
  actions: {
    'app.ai-assistant':      { keys: ['Ctrl+A'], hint: 'Ctrl+A', label: 'AI assistant', description: 'Open the AI assistant overlay (in a focused text field Ctrl+A is start of line)', scope: 'global', group: 'global' },
    'app.next-pane':         { keys: ['Tab'], hint: 'Tab', label: 'pane', description: 'Cycle panes forward', scope: 'global', group: 'nav' },
    'app.prev-pane':         { keys: ['Shift+Tab'], hint: 'Shift+Tab', label: 'previous pane', description: 'Cycle panes backward', scope: 'global', group: 'nav' },
    'app.jump-pane':         { keys: ['1', '2', '3', '4', '5', '6', '7', '8', '9'], hint: '1-9', label: 'jump to pane', description: 'Jump to the Nth active pane (list views only)', scope: 'global', group: 'nav' },
    'app.help':              { keys: ['?'], hint: '?', label: 'help', description: 'Toggle contextual help', scope: 'global', group: 'meta' },
    'app.settings':          { keys: [','], hint: ',', label: 'settings', description: 'Open settings', scope: 'global', group: 'meta' },
    'app.open-config':       { keys: /** @type {string[]} */ ([]), hint: 'palette', label: 'edit config', description: 'Open lazyhub.toml in the editor (command palette)', scope: 'global', group: 'meta' },
    'app.back':              { keys: ['q', 'Esc'], hint: 'q / Esc', label: 'back', description: 'Back one level; q quits at the root, Esc never does', scope: 'global', group: 'global' },
    'command-palette.open':  { keys: [':', '<space><space>'], hint: ':', label: 'command palette', description: 'Open the command palette', scope: 'global', group: 'global' },
    'app.logs':              { keys: ['L'], hint: 'L', label: 'logs', description: 'Open debug logs when LAZYHUB_DEBUG=1', scope: 'global', group: 'debug' },
    'debug.dump-state':      { keys: ['Ctrl+D'], hint: 'Ctrl+D', label: 'debug state', description: 'Write a local debug-state dump', scope: 'global', group: 'debug' },
    'app.leader':            { keys: ['Space'], hint: '<Space>', label: 'leader', description: 'Start a leader-key chord', scope: 'global', group: 'global' },
    'app.leader-theme':      { keys: ['t'], hint: 't', label: 'theme', description: 'Open theme controls from leader mode', scope: 'leader', group: 'leader' },
    'app.leader-ai':         { keys: ['a'], hint: 'a', label: 'AI', description: 'Open AI assistant from leader mode', scope: 'leader', group: 'leader' },
    'app.leader-help':       { keys: ['?'], hint: '?', label: 'help', description: 'Open help from leader mode', scope: 'leader', group: 'leader' },
    'cursor.down':           { keys: ['j', 'Down'], hint: 'j/k', label: 'nav', description: 'Move the cursor down', scope: 'list', group: 'nav' },
    'cursor.up':             { keys: ['k', 'Up'], hint: 'j/k', label: 'nav', description: 'Move the cursor up', scope: 'list', group: 'nav' },
    'cursor.top':            { keys: ['gg'], hint: 'gg / G', label: 'top/bottom', description: 'Jump to the top', scope: 'list', group: 'nav' },
    'cursor.bottom':         { keys: ['G'], hint: 'gg / G', label: 'top/bottom', description: 'Jump to the bottom', scope: 'list', group: 'nav' },
    'list.refresh':          { keys: ['r'], hint: 'r', label: 'refresh', description: 'Refresh the active list', scope: 'list', group: 'meta' },
    'list.search':           { keys: ['/'], hint: '/', label: 'search', description: 'Search the active list', scope: 'list', group: 'meta' },
    'log.filter':            { keys: ['/'], hint: '/', label: 'filter', description: 'Filter log output', scope: 'dialog', group: 'filter' },
    'log.excerpt':           { keys: ['f'], hint: 'f', label: 'excerpt', description: 'Switch between the failure excerpt and the full log', scope: 'dialog', group: 'filter' },
    'dialog.cancel':         { keys: ['Esc'], hint: 'Esc', label: 'cancel', description: 'Cancel or close the active dialog', scope: 'dialog', group: 'dialog' },
    'dialog.confirm':        { keys: ['Enter'], hint: 'Enter', label: 'confirm', description: 'Confirm the current dialog action', scope: 'dialog', group: 'dialog' },
    'dialog.down':           { keys: ['j', 'Down'], hint: 'j/k', label: 'navigate', description: 'Move down in a dialog list', scope: 'dialog', group: 'nav' },
    'dialog.up':             { keys: ['k', 'Up'], hint: 'j/k', label: 'navigate', description: 'Move up in a dialog list', scope: 'dialog', group: 'nav' },
    'dialog.top':            { keys: ['g'], hint: 'g', label: 'top', description: 'Jump to the top of a dialog list', scope: 'dialog', group: 'nav' },
    'dialog.bottom':         { keys: ['G'], hint: 'G', label: 'bottom', description: 'Jump to the bottom of a dialog list', scope: 'dialog', group: 'nav' },
    'dialog.toggle':         { keys: ['Space'], hint: 'Space', label: 'toggle', description: 'Toggle current selection', scope: 'dialog', group: 'dialog' },
    'dialog.submit':         { keys: ['Ctrl+G'], hint: 'Ctrl+G', label: 'submit', description: 'Submit composed form content', scope: 'dialog', group: 'dialog' },
    'dialog.editor':         { keys: ['Ctrl+E'], hint: 'Ctrl+E', label: 'editor', description: 'Open the current field in $EDITOR', scope: 'dialog', group: 'dialog' },
    'dialog.type':           { keys: ['type'], hint: 'type', label: 'filter', description: 'Type to filter in real time', scope: 'dialog', group: 'dialog' },
    'dialog.next-field':     { keys: ['Tab'], hint: 'Tab', label: 'next field', description: 'Move to the next form field', scope: 'dialog', group: 'dialog' },
    'dialog.prev-field':     { keys: ['Shift+Tab'], hint: 'Shift+Tab', label: 'previous field', description: 'Move to the previous form field', scope: 'dialog', group: 'dialog' },
    'dialog.yes':            { keys: ['y'], hint: 'y', label: 'confirm', description: 'Confirm a prompt', scope: 'dialog', group: 'dialog' },
    'dialog.no':             { keys: ['n', 'Esc'], hint: 'n / Esc', label: 'cancel', description: 'Cancel a prompt', scope: 'dialog', group: 'dialog' },
    'dialog.filter-up':      { keys: ['Up', 'Ctrl+K'], hint: '↑ / Ctrl+K', label: 'navigate', description: 'Move up while typing in a filter dialog', scope: 'dialog', group: 'nav' },
    'dialog.filter-down':    { keys: ['Down', 'Ctrl+J'], hint: '↓ / Ctrl+J', label: 'navigate', description: 'Move down while typing in a filter dialog', scope: 'dialog', group: 'nav' },
    'dialog.filter-top':     { keys: ['Ctrl+T'], hint: 'Ctrl+T', label: 'top', description: 'Jump to top while typing in a filter dialog', scope: 'dialog', group: 'nav' },
    'dialog.filter-bottom':  { keys: ['Ctrl+B'], hint: 'Ctrl+B', label: 'bottom', description: 'Jump to bottom while typing in a filter dialog', scope: 'dialog', group: 'nav' },
    'pr.open-selected':      { keys: ['Enter'], hint: 'Enter', label: 'open', description: 'Open PR detail', scope: 'pr-list', group: 'action' },
    'pr.diff':               { keys: ['d'], hint: 'd', label: 'diff', description: 'Open PR diff', scope: 'pr-list,pr-detail', group: 'action' },
    'pr.merge':              { keys: ['m'], hint: 'm', label: 'merge', description: 'Merge selected PR', scope: 'pr-list,pr-detail,diff', group: 'action' },
    'pr.auto-merge':         { keys: /** @type {string[]} */ ([]), hint: 'palette', label: 'auto-merge', description: 'Toggle auto-merge for selected PR (merge picker m, or command palette)', scope: 'pr-list,pr-detail', group: 'action' },
    'pr.approve':            { keys: ['a'], hint: 'a', label: 'approve', description: 'Approve selected PR', scope: 'pr-list,pr-detail,diff', group: 'action' },
    'pr.request-changes':    { keys: ['x'], hint: 'x', label: 'request changes', description: 'Request changes on selected PR', scope: 'pr-list,pr-detail,diff', group: 'action' },
    'pr.comment':            { keys: ['c'], hint: 'c', label: 'comment', description: 'Comment on the selected PR without opening it', scope: 'pr-list', group: 'action' },
    'pr.close':              { keys: ['X'], hint: 'X', label: 'close', description: 'Close selected PR', scope: 'pr-list,pr-detail', group: 'action' },
    'pr.labels':             { keys: ['l'], hint: 'l', label: 'labels', description: 'Edit PR labels', scope: 'pr-list,pr-detail', group: 'action' },
    'pr.assignees':          { keys: ['A'], hint: 'A', label: 'assignees', description: 'Edit PR assignees', scope: 'pr-list,pr-detail', group: 'action' },
    'pr.reviewers':          { keys: ['R'], hint: 'R', label: 'reviewers', description: 'Request PR reviewers', scope: 'pr-list,pr-detail', group: 'action' },
    'pr.checkout':           { keys: ['b'], hint: 'b', label: 'checkout', description: 'Checkout PR branch locally', scope: 'pr-list', group: 'action' },
    'pr.copy-url':           { keys: ['y'], hint: 'y', label: 'copy URL', description: 'Copy PR URL to clipboard', scope: 'pr-list', group: 'action' },
    'pr.mark':               { keys: ['v'], hint: 'v', label: 'mark', description: 'Mark or unmark the selected PR; y then copies the links of every marked PR', scope: 'pr-list', group: 'action' },
    'pr.open-browser':       { keys: ['o'], hint: 'o', label: 'browser', description: 'Open PR in browser', scope: 'pr-list,pr-detail,diff', group: 'action' },
    'pr.filter-cycle':       { keys: ['f'], hint: 'f', label: 'filter', description: 'Cycle PR filter state', scope: 'pr-list', group: 'filter' },
    'pr.filter-open':        { keys: ['O'], hint: 'O', label: 'open', description: 'Toggle open PRs', scope: 'pr-list', group: 'filter' },
    'pr.filter-closed':      { keys: ['C'], hint: 'C', label: 'closed', description: 'Toggle closed PRs', scope: 'pr-list', group: 'filter' },
    'pr.filter-merged':      { keys: ['M'], hint: 'M', label: 'merged', description: 'Toggle merged PRs', scope: 'pr-list', group: 'filter' },
    'pr.scope-cycle':        { keys: ['s'], hint: 's', label: 'scope', description: 'Cycle PR list scope', scope: 'pr-list', group: 'filter' },
    'pr.author-filter':      { keys: ['@'], hint: '@', label: 'author', description: 'Filter PRs by author', scope: 'pr-list', group: 'filter' },
    'pr.preview':            { keys: ['p'], hint: 'p', label: 'preview', description: 'Show or hide the PR preview panel', scope: 'pr-list', group: 'action' },
    'pr.new':                { keys: ['n'], hint: 'n', label: 'new PR', description: 'Create a new PR', scope: 'pr-list', group: 'action' },
    'issue.open-selected':   { keys: ['Enter'], hint: 'Enter', label: 'open', description: 'Open issue detail', scope: 'issue-list', group: 'action' },
    'issue.new':             { keys: ['n'], hint: 'n', label: 'new', description: 'Create an issue', scope: 'issue-list', group: 'action' },
    'issue.close':           { keys: ['X'], hint: 'X', label: 'close', description: 'Close selected issue', scope: 'issue-list', group: 'action' },
    'issue.labels':          { keys: ['l'], hint: 'l', label: 'labels', description: 'Edit issue labels', scope: 'issue-list,issue-detail', group: 'action' },
    'issue.assignees':       { keys: ['A'], hint: 'A', label: 'assignees', description: 'Edit issue assignees', scope: 'issue-list,issue-detail', group: 'action' },
    'issue.copy-url':        { keys: ['y'], hint: 'y', label: 'copy URL', description: 'Copy issue URL', scope: 'issue-list', group: 'action' },
    'issue.mark':            { keys: ['v'], hint: 'v', label: 'mark', description: 'Mark or unmark the selected issue; y then copies the links of every marked issue', scope: 'issue-list', group: 'action' },
    'issue.open-browser':    { keys: ['o'], hint: 'o', label: 'browser', description: 'Open issue in browser', scope: 'issue-list,issue-detail', group: 'action' },
    'tab.open-selected':     { keys: ['Enter'], hint: 'Enter', label: 'open', description: 'Open the selected item', scope: 'tab-list', group: 'action' },
    'tab.open-browser':      { keys: ['o'], hint: 'o', label: 'browser', description: 'Open the selected item in the browser', scope: 'tab-list', group: 'action' },
    'tab.next-section':      { keys: [']'], hint: ']/[', label: 'section', description: 'Next section', scope: 'tab-list', group: 'nav' },
    'tab.prev-section':      { keys: ['['], hint: ']/[', label: 'section', description: 'Previous section', scope: 'tab-list', group: 'nav' },
    'issue.filter-cycle':    { keys: ['f'], hint: 'f', label: 'filter', description: 'Cycle issue filter state', scope: 'issue-list', group: 'filter' },
    'issue.filter-open':     { keys: ['O'], hint: 'O', label: 'open', description: 'Toggle open issues', scope: 'issue-list', group: 'filter' },
    'issue.filter-closed':   { keys: ['C'], hint: 'C', label: 'closed', description: 'Toggle closed issues', scope: 'issue-list', group: 'filter' },
    'issue.sort-cycle':      { keys: ['S'], hint: 'S', label: 'sort', description: 'Cycle issue sort order', scope: 'issue-list', group: 'filter' },
    'branch.checkout':       { keys: ['Enter'], hint: 'Enter', label: 'checkout', description: 'Checkout selected branch', scope: 'branch-list', group: 'action' },
    'branch.new':            { keys: ['n'], hint: 'n', label: 'new', description: 'Create a new branch', scope: 'branch-list', group: 'action' },
    'branch.delete':         { keys: ['Ctrl+X'], hint: 'Ctrl+X', label: 'delete', description: 'Delete selected branch', scope: 'branch-list', group: 'action' },
    'branch.push':           { keys: ['p'], hint: 'p', label: 'push', description: 'Push current branch', scope: 'branch-list', group: 'action' },
    'workflow.logs':         { keys: ['Enter', 'l'], hint: 'Enter / l', label: 'logs', description: 'Open workflow run logs', scope: 'workflow-list', group: 'action' },
    'workflow.rerun':        { keys: ['Ctrl+R'], hint: 'Ctrl+R', label: 're-run', description: 'Re-run selected workflow run', scope: 'workflow-list', group: 'action' },
    'workflow.cancel':       { keys: ['X'], hint: 'X', label: 'cancel', description: 'Cancel selected workflow run', scope: 'workflow-list', group: 'action' },
    'workflow.clear-filter': { keys: ['F'], hint: 'F', label: 'clear filter', description: 'Clear workflow branch filter', scope: 'workflow-list', group: 'filter' },
    'notification.open':     { keys: ['Enter'], hint: 'Enter', label: 'open', description: 'Open selected notification target', scope: 'notification-list', group: 'action' },
    'notification.mark-read': { keys: ['u'], hint: 'u', label: 'mark read', description: 'Mark selected notification as read', scope: 'notification-list', group: 'action' },
    'notification.mark-all': { keys: ['U'], hint: 'U', label: 'mark all', description: 'Mark all notifications as read', scope: 'notification-list', group: 'action' },
    'go.home':               { keys: ['g h'], hint: 'g h', label: 'home', description: 'Go to the Home (Focus) pane', scope: 'global', group: 'go' },
    'go.prs':                { keys: ['g p'], hint: 'g p', label: 'PRs', description: 'Go to Pull Requests', scope: 'global', group: 'go' },
    'go.issues':             { keys: ['g i'], hint: 'g i', label: 'issues', description: 'Go to Issues', scope: 'global', group: 'go' },
    'go.branches':           { keys: ['g b'], hint: 'g b', label: 'branches', description: 'Go to Branches', scope: 'global', group: 'go' },
    'go.actions':            { keys: ['g a'], hint: 'g a', label: 'actions', description: 'Go to Actions', scope: 'global', group: 'go' },
    'go.notifications':      { keys: ['g n'], hint: 'g n', label: 'inbox', description: 'Go to Notifications', scope: 'global', group: 'go' },
    'go.queue':              { keys: ['g q'], hint: 'g q', label: 'queue', description: 'Open the review queue: PRs that need your attention, each with why', scope: 'global', group: 'go' },
    'go.explorer-left':      { keys: ['Ctrl+W h'], hint: 'Ctrl+W h', label: 'explorer left', description: "Move focus to the explorer's left column", scope: 'global', group: 'go' },
    'go.explorer-right':     { keys: ['Ctrl+W l'], hint: 'Ctrl+W l', label: 'explorer right', description: "Move focus to the explorer's right column", scope: 'global', group: 'go' },
    'go.explorer-shrink':    { keys: ['Ctrl+W <'], hint: 'Ctrl+W <', label: 'explorer narrower', description: 'Shrink the explorer column', scope: 'global', group: 'go' },
    'go.explorer-grow':      { keys: ['Ctrl+W >'], hint: 'Ctrl+W >', label: 'explorer wider', description: 'Grow the explorer column', scope: 'global', group: 'go' },
    'queue.open':            { keys: ['Enter'], hint: 'Enter', label: 'open', description: 'Open the selected pull request', scope: 'queue-list', group: 'action' },
    'queue.browser':         { keys: ['o'], hint: 'o', label: 'browser', description: 'Open the selected pull request in the browser', scope: 'queue-list', group: 'action' },
    'queue.story':           { keys: ['S'], hint: 'S', label: 'story', description: 'Review story of the selected pull request: a guided walkthrough of the diff', scope: 'queue-list', group: 'action' },
    'queue.next-group':      { keys: [']'], hint: ']/[', label: 'group', description: 'Next status group', scope: 'queue-list', group: 'nav' },
    'queue.prev-group':      { keys: ['['], hint: ']/[', label: 'group', description: 'Previous status group', scope: 'queue-list', group: 'nav' },
    'queue.scope':           { keys: ['s'], hint: 's', label: 'scope', description: 'Cycle the queue scope: this repo, account, an org, a repository set', scope: 'queue-list', group: 'nav' },
    'queue.more':            { keys: ['+'], hint: '+', label: 'more', description: 'Load the next page of review requests and your PRs', scope: 'queue-list', group: 'action' },
    'pr.checks':             { keys: ['c'], hint: 'c', label: 'checks', description: 'Enter checks navigation mode', scope: 'pr-detail', group: 'action' },
    'pr.why-red':            { keys: ['f'], hint: 'f', label: 'why red', description: 'Why is CI red? Failing check, log excerpt and the PR lines that likely caused it', scope: 'pr-detail,pr-checks,queue-list', group: 'action' },
    'pr.conflicts':          { keys: ['C'], hint: 'C', label: 'conflicts / CI', description: 'Resolve conflicts, or open Actions for this branch', scope: 'pr-detail', group: 'action' },
    'pr.draft':              { keys: ['D'], hint: 'D', label: 'draft', description: 'Toggle draft / ready for review', scope: 'pr-detail', group: 'action' },
    'pr.collisions':         { keys: ['K'], hint: 'K', label: 'collisions', description: 'Show open PRs that overlap this one and a suggested merge order', scope: 'pr-detail,queue-list', group: 'action' },
    'pr.base':               { keys: ['B'], hint: 'B', label: 'base', description: 'Change the base branch', scope: 'pr-detail', group: 'action' },
    'pr.comments':           { keys: ['v'], hint: 'v', label: 'comments', description: 'Open the comments view', scope: 'pr-detail,diff', group: 'action' },
    'pr.claims':             { keys: ['V'], hint: 'V', label: 'claims', description: 'Check the claims in the PR description against the diff', scope: 'pr-detail', group: 'action' },
    'pr.evidence':           { keys: ['e'], hint: 'e', label: 'evidence', description: 'Read-only review evidence: facts, sources, freshness and the inspected head', scope: 'pr-detail', group: 'action' },
    'pr.blockers':           { keys: ['w'], hint: 'w', label: 'blockers', description: 'Expand or fold the list of what blocks this PR from merging', scope: 'pr-detail', group: 'action' },
    'evidence.section':      { keys: ['1', '2', '3', '4'], hint: '1-4', label: 'section', description: 'Jump to an evidence section: 1 Conversation, 2 Commits, 3 Checks, 4 Files changed', scope: 'evidence', group: 'nav' },
    'pr.open-editor':        { keys: ['E'], hint: 'E', label: 'editor', description: 'Open the first changed file, or the cursor line in the diff, in $EDITOR', scope: 'pr-detail,diff', group: 'action' },
    'pr.story':              { keys: ['s'], hint: 's', label: 'story', description: 'Review story: a guided step-by-step walkthrough of the diff', scope: 'pr-detail', group: 'action' },
    'story.next':            { keys: ['n'], hint: 'n / p', label: 'next step', description: 'Next step of the review story', scope: 'pr-story', group: 'nav' },
    'story.prev':            { keys: ['p'], hint: 'n / p', label: 'prev step', description: 'Previous step of the review story', scope: 'pr-story', group: 'nav' },
    'story.open':            { keys: ['Enter'], hint: 'Enter', label: 'open diff', description: 'Open the diff at the selected file', scope: 'pr-story', group: 'action' },
    'story.toggle':          { keys: ['Space'], hint: 'Space', label: 'expand', description: 'Expand or collapse the noise step', scope: 'pr-story', group: 'action' },
    'check.log':             { keys: ['Enter'], hint: 'Enter', label: 'log', description: 'Show the selected check log', scope: 'pr-checks', group: 'action' },
    'check.open-browser':    { keys: ['o'], hint: 'o', label: 'browser', description: 'Open the selected check in the browser', scope: 'pr-checks', group: 'action' },
    'check.rerun':           { keys: ['Ctrl+R'], hint: 'Ctrl+R', label: 're-run', description: 'Re-run the selected check', scope: 'pr-checks', group: 'action' },
    'check.exit':            { keys: ['Esc'], hint: 'Esc', label: 'back', description: 'Leave checks mode', scope: 'pr-checks', group: 'nav' },
    'diff.file-jump':        { keys: ['t'], hint: 't', label: 'find file', description: 'Jump to a file in the diff', scope: 'diff', group: 'nav' },
    'diff.tree':             { keys: ['T'], hint: 'T', label: 'tree', description: 'Toggle the file tree', scope: 'diff', group: 'nav' },
    'diff.explorer-focus':    { keys: ['Tab'], hint: 'Tab', label: 'switch side', description: 'Switch focus between the file tree and the patch', scope: 'diff', group: 'nav' },
    'diff.tree-open':         { keys: ['Enter', 'l'], hint: 'Enter / l', label: 'open', description: 'In the tree: open the file, or expand the folder', scope: 'diff', group: 'nav' },
    'diff.tree-close':        { keys: ['h'], hint: 'h', label: 'fold', description: 'In the tree: fold the folder, or move to its parent', scope: 'diff', group: 'nav' },
    'diff.tree-toggle':       { keys: ['Space'], hint: 'Space', label: 'toggle folder', description: 'In the tree: fold or unfold the folder', scope: 'diff', group: 'nav' },
    'diff.tree-collapse-all': { keys: ['z'], hint: 'z', label: 'fold all', description: 'In the tree: fold every folder', scope: 'diff', group: 'nav' },
    'diff.tree-expand-all':   { keys: ['Z'], hint: 'Z', label: 'unfold all', description: 'In the tree: unfold every folder', scope: 'diff', group: 'nav' },
    'diff.next-file':        { keys: [']'], hint: '[ ]', label: 'next file', description: 'Jump to the next file', scope: 'diff', group: 'nav' },
    'diff.prev-file':        { keys: ['['], hint: '[ ]', label: 'prev file', description: 'Jump to the previous file', scope: 'diff', group: 'nav' },
    'diff.next-annotation':  { keys: [']e'], label: 'next CI', description: 'Jump to the next CI annotation', scope: 'diff', group: 'nav' },
    'diff.prev-annotation':  { keys: ['[e'], label: 'prev CI', description: 'Jump to the previous CI annotation', scope: 'diff', group: 'nav' },
    'diff.next-thread':      { keys: ['}'], hint: '{ }', label: 'next thread', description: 'Jump to the next comment thread', scope: 'diff', group: 'nav' },
    'diff.prev-thread':      { keys: ['{'], hint: '{ }', label: 'prev thread', description: 'Jump to the previous comment thread', scope: 'diff', group: 'nav' },
    'diff.find-next':        { keys: ['n'], hint: 'n/N', label: 'next match', description: 'Next search match', scope: 'diff', group: 'nav' },
    'diff.find-prev':        { keys: ['N'], hint: 'n/N', label: 'prev match', description: 'Previous search match', scope: 'diff', group: 'nav' },
    'diff.split':            { keys: ['w'], hint: 'w', label: 'split', description: 'Toggle split / unified view', scope: 'diff', group: 'action' },
    'diff.goto-line':        { keys: ['g l'], hint: 'g l', label: 'go to line', description: 'Jump to a line number', scope: 'diff', group: 'nav' },
    'diff.viewed':           { keys: ['g v'], hint: 'g v', label: 'viewed', description: 'Mark the file viewed or not viewed on GitHub (private to you; works in the read-only review diff)', scope: 'diff', group: 'action' },
    'diff.comment':          { keys: ['c'], hint: 'c', label: 'draft', description: 'Add a local review draft on the cursor line (nothing is sent to GitHub)', scope: 'diff', group: 'action' },
    'diff.post-comment':     { keys: ['g c'], hint: 'g c', label: 'post comment', description: 'Post a comment on the cursor line now, or reply when the line has a thread', scope: 'diff', group: 'action' },
    'diff.drafts':           { keys: ['g d'], hint: 'g d', label: 'drafts', description: 'List the local review drafts of this PR: jump, edit, delete', scope: 'diff', group: 'action' },
    'diff.edit-comment':     { keys: ['e'], hint: 'e', label: 'edit', description: 'Edit your comment on the cursor line', scope: 'diff', group: 'action' },
    'diff.delete-comment':   { keys: ['Ctrl+X'], hint: 'Ctrl+X', label: 'delete', description: 'Delete your comment on the cursor line (confirms)', scope: 'diff', group: 'action' },
    'diff.ai-review':        { keys: ['A'], hint: 'A', label: 'AI review', description: 'Run an AI code review of the diff', scope: 'diff', group: 'action' },
    'comment.reply':         { keys: ['c'], hint: 'c', label: 'reply', description: 'Reply to the selected comment', scope: 'pr-comments', group: 'action' },
    'comment.edit':          { keys: ['e'], hint: 'e', label: 'edit', description: 'Edit the selected comment', scope: 'pr-comments', group: 'action' },
    'comment.delete':        { keys: ['Ctrl+X'], hint: 'Ctrl+X', label: 'delete', description: 'Delete the selected comment (confirms)', scope: 'pr-comments', group: 'action' },
    'comment.resolve':       { keys: ['z'], hint: 'z', label: 'resolve', description: 'Resolve the selected thread', scope: 'pr-comments', group: 'action' },
    'comment.filter':        { keys: ['f'], hint: 'f', label: 'filter', description: 'Cycle all / open / resolved', scope: 'pr-comments', group: 'filter' },
    'comment.jump':          { keys: ['J'], hint: 'J', label: 'jump to diff', description: 'Jump to this line in the diff', scope: 'pr-comments', group: 'nav' },
    'issue.reply':           { keys: ['c'], hint: 'c', label: 'reply', description: 'Comment on the issue', scope: 'issue-detail', group: 'action' },
    'issue.quote':           { keys: ['Q'], hint: 'Q', label: 'quote', description: 'Quote-reply to the selected comment', scope: 'issue-detail', group: 'action' },
    'issue.comment-edit':    { keys: ['e'], hint: 'e', label: 'edit', description: 'Edit your selected comment', scope: 'issue-detail', group: 'action' },
    'issue.comment-delete':  { keys: ['Ctrl+X'], hint: 'Ctrl+X', label: 'delete', description: 'Delete your selected comment (confirms)', scope: 'issue-detail', group: 'action' },
    'issue.show-new':        { keys: ['n'], hint: 'n', label: 'show new', description: 'Load comments that arrived while you were reading', scope: 'issue-detail', group: 'nav' },
    'settings.reset': { keys: ['r'], hint: 'r', label: 'reset', description: 'Reset the selected setting to its default (removes it from lazyhub.toml)', scope: 'settings', group: 'action' },
    'settings.edit-file': { keys: ['e'], hint: 'e', label: 'edit file', description: 'Open lazyhub.toml in your editor at the selected setting', scope: 'settings', group: 'action' },
    'settings.search': { keys: ['/'], hint: '/', label: 'search', description: 'Filter the settings list', scope: 'settings', group: 'filter' },
    'settings.next-group': { keys: ['n'], hint: 'n', label: 'next group', description: 'Jump to the first setting of the next group', scope: 'settings', group: 'nav' },
    'settings.prev-group': { keys: ['p'], hint: 'p', label: 'previous group', description: 'Jump to the first setting of the previous group', scope: 'settings', group: 'nav' },
    'conflict.setup': { keys: ['s'], hint: 's', label: 'set up', description: 'Prepare the local merge so conflicts can be resolved', scope: 'conflict', group: 'action' },
    'conflict.edit': { keys: ['e'], hint: 'e', label: 'edit', description: 'Open the selected conflicted file in the editor', scope: 'conflict', group: 'action' },
    'conflict.stage': { keys: ['Space'], hint: 'Space', label: 'stage', description: 'Stage or unstage the selected file', scope: 'conflict', group: 'action' },
    'conflict.commit': { keys: ['c'], hint: 'c', label: 'commit', description: 'Commit and push once every file is staged', scope: 'conflict', group: 'action' },
    'conflict.abort': { keys: ['X'], hint: 'X', label: 'abort', description: 'Abort the merge (confirms)', scope: 'conflict', group: 'action' },
    'new-pr.push': { keys: ['p'], hint: 'p', label: 'push', description: 'Push the head branch to origin', scope: 'new-pr', group: 'action' },
    'collisions.switch-tab': { keys: ['Tab', 'Shift+Tab', 'K'], hint: 'Tab / K', label: 'switch view', description: 'Switch between this PR and the whole repo', scope: 'collisions', group: 'nav' },
    'logs.copy': { keys: ['y'], hint: 'y', label: 'copy', description: 'Copy the selected log entry', scope: 'logs', group: 'action' },
    'logs.level': { keys: ['f'], hint: 'f', label: 'level', description: 'Cycle the log level filter', scope: 'logs', group: 'filter' },
    'custom.copy-url': { keys: ['y'], hint: 'y', label: 'copy URL', description: 'Copy the selected item URL in a custom pane', scope: 'custom-pane', group: 'action' },
    'ai-review.post': { keys: ['s'], hint: 's', label: 'post', description: 'Post this AI review comment', scope: 'ai', group: 'action' },
    'ai-review.skip': { keys: ['n', 'Space'], hint: 'n', label: 'skip', description: 'Skip this AI review comment', scope: 'ai', group: 'action' },
    'ai-review.edit-inline': { keys: ['i'], hint: 'i', label: 'edit', description: 'Edit the comment inline', scope: 'ai', group: 'action' },
    'ai-review.edit-editor': { keys: ['e'], hint: 'e', label: 'editor', description: 'Edit the comment in $EDITOR', scope: 'ai', group: 'action' },
    'ai-review.use-once': { keys: ['1', '2', '3', '4'], hint: '1', label: 'use once', description: 'On the review error panel, run this review once with the numbered ready provider (the config is not changed)', scope: 'ai', group: 'action' },
    'ai-review.settings': { keys: [','], hint: ',', label: 'settings', description: 'On the review error panel, open settings to set up [ai.review]', scope: 'ai', group: 'action' },
    'assistant.scroll-top': { keys: ['PageUp'], hint: 'PageUp', label: 'scroll to top', description: 'Scroll the assistant transcript to the top', scope: 'ai', group: 'nav' },
    'assistant.scroll-end': { keys: ['PageDown', 'Ctrl+Shift+G'], hint: 'PageDown', label: 'scroll to end', description: 'Scroll the assistant transcript to the end', scope: 'ai', group: 'nav' },
    'onboarding.quit': { keys: ['q'], hint: 'q', label: 'quit', description: 'Leave first-run setup without writing anything', scope: 'onboarding', group: 'global' },
    'onboarding.retry': { keys: ['r'], hint: 'r', label: 'retry', description: 'Retry loading your repositories', scope: 'onboarding', group: 'action' },
    'palette.up': { keys: ['Up', 'Ctrl+P'], hint: '↑ / Ctrl+P', label: 'previous', description: 'Move up in the command palette', scope: 'palette', group: 'nav' },
    'palette.down': { keys: ['Down', 'Ctrl+N'], hint: '↓ / Ctrl+N', label: 'next', description: 'Move down in the command palette', scope: 'palette', group: 'nav' },
    'palette.complete': { keys: ['Tab'], hint: 'Tab', label: 'fill', description: 'Fill the query with the highlighted action', scope: 'palette', group: 'action' },
  },
  agent: {
    auto_spawn_daemon: true,
    mcp_auto_register: false,
    default_scope: 'read-only',
    require_confirm: false,
    audit_log_path: '~/.config/lazyhub/audit.log',
  },
  daemon: {
    idle_timeout_minutes: 30,
    socket_path: '~/.config/lazyhub/daemon.sock',
    pid_file: '~/.config/lazyhub/daemon.pid',
  },
  scopes: { ...BUILTIN_SCOPES },
  ai: {
    provider: 'anthropic',
    model: '',
    anthropic_api_key: '',
    openai_api_key: '',
    openai_base_url: '',
    openai_compatible: {
      base_url: 'http://localhost:11434/v1',
      api_key: '',
      model: 'qwen2.5-coder:32b',
      timeout_ms: 60000,
    },
    second_opinion: {
      enabled: true,
      map: {
        copilot: 'anthropic-api',
        claude: 'codex',
        codex: 'anthropic-api',
        gemini: 'anthropic-api',
      },
    },
    review: { provider: 'auto', timeout_ms: 120000, fallback: false },
    login: { codex: false, gemini_cli: false, agy: false },
    budget: {
      monthly_usd_cap: 0,
      per_call_usd_cap: 0,
      on_cap_exceeded: 'warn',
    },
  },
  state: {},
}

// ─── Type helpers ───────────────────────────────────────────────────────────────

/**
 * True for a plain (non-array, non-null) object.
 * @param {*} v value to test
 * @returns {boolean} whether v is a plain object
 */
export function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v)
}

function checkType(/** @type {any} */ val, /** @type {any} */ type) {
  switch (type) {
    case 'array':   return Array.isArray(val)
    case 'object':  return isPlainObject(val)
    case 'integer': return typeof val === 'number' && Number.isInteger(val)
    case 'number':  return typeof val === 'number' && Number.isFinite(val)
    default:        return typeof val === type
  }
}

/**
 * Validate a flat table of typed scalar fields against a field-spec map.
 * Unknown keys and type/enum/validate violations are dropped with a warning.
 * @param {*} val       raw value (expected to be a table)
 * @param {Record<string, any>} spec map of key → { type, enum?, validate? }
 * @param {string[]} warnings sink for warning strings
 * @param {string} path dotted section path for messages
 * @returns {Record<string, any>|undefined} cleaned object, or undefined if `val` isn't a table
 */
/** Spec marker for an option that was removed because nothing read it: old files keep loading without a warning. */
const RETIRED = Object.freeze({ retired: true })

function validateFlat(/** @type {any} */ val, /** @type {any} */ spec, /** @type {any} */ warnings, /** @type {any} */ path) {
  if (!isPlainObject(val)) {
    warnings.push(`[${path}] must be a table — section ignored`)
    return undefined
  }
  /** @type {Record<string, any>} */ const out = {}
  for (const [k, v] of Object.entries(val)) {
    const fs = spec[k]
    if (fs === RETIRED) continue
    if (!fs) {
      warnings.push(`unknown key "${k}" in [${path}] — ignored`)
      continue
    }
    if (!checkType(v, fs.type)) {
      warnings.push(`[${path}].${k} expected ${fs.type} — ignored`)
      continue
    }
    if (fs.enum && !fs.enum.includes(v)) {
      warnings.push(`[${path}].${k} = ${JSON.stringify(v)} not one of ${fs.enum.join(' | ')} — ignored`)
      continue
    }
    if (fs.validate) {
      const err = fs.validate(v)
      if (err) {
        warnings.push(`[${path}].${k}: ${err} — ignored`)
        continue
      }
    }
    out[k] = v
  }
  return out
}

/**
 * Check one value against a field spec, with the same rules validateFlat applies to the file.
 * @param {Record<string, any>} spec field spec ({ type, enum?, validate? })
 * @param {any} v the value
 * @returns {string|null} why the value is not allowed, or null when it is
 */
export function fieldError(spec, v) {
  if (!checkType(v, spec.type)) return `must be ${spec.type === 'integer' ? 'a whole number' : `a ${spec.type}`}`
  if (spec.enum && !spec.enum.includes(v)) return `must be one of ${spec.enum.join(' | ')}`
  if (spec.validate) return spec.validate(v) || null
  return null
}

// ─── Per-section field specs ────────────────────────────────────────────────────

const META_SPEC = {
  schema_version: { type: 'string' },
  config_url: {
    type: 'string',
    validate: (/** @type {any} */ v) => (v === '' || /^https:\/\//i.test(v) ? null : 'must be an HTTPS URL'),
  },
}

const DEFAULTS_SPEC = {
  repo:        { type: 'string', validate: (/** @type {any} */ v) => (v === '' || isOwnerName(v) ? null : 'must be owner/name') },
  repo_host:   { type: 'string', validate: (/** @type {any} */ v) => (v === '' || /^[A-Za-z0-9]([A-Za-z0-9.-]{0,251}[A-Za-z0-9])?(:\d{1,5})?$/.test(v) ? null : 'must be a host name') },
  // Legacy alias of [features.prs].default_scope (used only while that key is still at its default).
  pr_scope:    { type: 'string', enum: ['mine', 'reviewing', 'all'] },
  ai_provider: { type: 'string', enum: ['claude-code', 'codex', 'gemini-cli', 'anthropic-api', 'openai-compatible'] },
}

const APP_SPEC = {
  active_panes:      { type: 'array' },
  // A pane id (built-in, a [[tabs]] id or a custom pane), or "queue": start on the review queue (#177).
  default_pane:      { type: 'string', validate: (/** @type {any} */ v) => (v.trim() !== '' ? null : 'must be a pane id or "queue"') },
  mouse:             { type: 'boolean' },
  ai_review_enabled: { type: 'boolean' },
}

const LAYOUT_SPEC = {
  sidebar_width:  { type: 'integer', validate: (/** @type {any} */ v) => (v >= 16 && v <= 40 ? null : 'must be between 16 and 40') },
  sidebar:        { type: 'boolean' },
  preview_panel:  { type: 'boolean' },
  preview_width:  { type: 'integer', validate: (/** @type {any} */ v) => (v >= 24 && v <= 80 ? null : 'must be between 24 and 80') },
  border_style:   { type: 'string', enum: ['round', 'single', 'double', 'bold', 'classic', 'none'] },
  compact_footer: { type: 'boolean' },
}

const PRS_FEATURE_SPEC = {
  default_filter: { type: 'string', enum: ['open', 'closed', 'merged'] },
  default_scope:  { type: 'string', enum: ['mine', 'own', 'reviewing', 'all'] },
  page_size:      { type: 'integer', validate: (/** @type {any} */ v) => (v > 0 ? null : 'must be positive') },
  generated_files: { type: 'array', validate: (/** @type {any} */ v) => (v.every((/** @type {any} */ x) => typeof x === 'string') ? null : 'must be a list of strings') },
}

const ISSUES_FEATURE_SPEC = {
  default_filter: { type: 'string', enum: ['open', 'closed'] },
  page_size:      { type: 'integer', validate: (/** @type {any} */ v) => (v > 0 ? null : 'must be positive') },
  // How often an open issue refreshes its first timeline page in the background (#565).
  refresh_seconds: { type: 'integer', validate: (/** @type {any} */ v) => (v >= 15 ? null : 'must be at least 15') },
}

const ACTIONS_FEATURE_SPEC = {
  page_size: { type: 'integer', validate: (/** @type {any} */ v) => (v > 0 ? null : 'must be positive') },
}

const DIFF_SPEC = {
  default_view:     { type: 'string', enum: ['unified', 'split'] },
  syntax_highlight: { type: 'boolean' },
  explorer:         { type: 'string', enum: ['auto', 'open', 'closed'] },
  max_lines:        RETIRED, // diffs are never capped (D16: no silent truncation)
}

const EDITOR_SPEC = {
  command:        { type: 'string' },
  custom_command: { type: 'string' },
}

const IPC_SPEC = {
  enabled:      { type: 'boolean' },
  allow_writes: { type: 'boolean' },
  // Optional allow-list that narrows the write methods once allow_writes is true (absent = all of them).
  write_methods: { type: 'array', validate: (/** @type {any} */ v) => (v.every((/** @type {any} */ x) => typeof x === 'string' && /^[a-z]+(-[a-z]+)*$/.test(x)) ? null : 'must be a list of method names such as "review-submit"') },
}

const UPDATES_SPEC = {
  check: { type: 'boolean' },
}

const UI_SPEC = {
  density:       RETIRED, // never had a consumer (#465)
  show_hints:    { type: 'boolean' },
  no_color:      { type: 'boolean' },
  icons:         { type: 'string', enum: ['auto', 'unicode', 'ascii'] },
  high_contrast: RETIRED, // no high-contrast theme ships; see BUILTIN_THEME_NAMES
}

const AGENT_SPEC = {
  auto_spawn_daemon: { type: 'boolean' },
  mcp_auto_register: { type: 'boolean' },
  default_scope:     { type: 'string' },
  require_confirm:   { type: 'boolean' },
  audit_log_path:    { type: 'string' },
}

const DAEMON_SPEC = {
  idle_timeout_minutes: { type: 'integer', validate: (/** @type {any} */ v) => (v > 0 ? null : 'must be a positive integer') },
  socket_path:          { type: 'string' },
  pid_file:             { type: 'string' },
}

const BUDGET_SPEC = {
  monthly_usd_cap:  { type: 'number', validate: (/** @type {any} */ v) => (v >= 0 ? null : 'must be >= 0') },
  per_call_usd_cap: { type: 'number', validate: (/** @type {any} */ v) => (v >= 0 ? null : 'must be >= 0') },
  on_cap_exceeded:  { type: 'string', enum: ['warn', 'block'] },
}

/** @type {Record<string, any>} */ const AI_SPEC = {
  provider:          { type: 'string', enum: ['anthropic', 'openai', 'ollama', 'openai-compatible'] },
  model:             { type: 'string' },
  anthropic_api_key: { type: 'string' },
  openai_api_key:    { type: 'string' },
  openai_base_url:   { type: 'string' },
}

// #900: which provider reviews a PR, how long it may take, and whether an unavailable choice may
// fall back to the auto order. Chat keeps using [ai].provider.
const AI_REVIEW_SPEC = {
  provider:   { type: 'string', enum: ['auto', 'claude-code', 'codex', 'agy', 'gemini-cli', 'anthropic-api', 'openai-compatible'] },
  timeout_ms: { type: 'integer', validate: (/** @type {any} */ v) => (v >= 10000 && v <= 300000 ? null : 'must be between 10000 and 300000') },
  fallback:   { type: 'boolean' },
}

// #364: per-CLI consent to use the CLI's own subscription login in place (default off).
const AI_LOGIN_SPEC = {
  codex:      { type: 'boolean' },
  gemini_cli: { type: 'boolean' },
  agy:        { type: 'boolean' },
}

const OPENAI_COMPATIBLE_SPEC = {
  base_url:   { type: 'string', validate: (/** @type {any} */ v) => (v.trim() ? null : 'must not be empty') },
  api_key:    { type: 'string' },
  model:      { type: 'string', validate: (/** @type {any} */ v) => (v.trim() ? null : 'must not be empty') },
  timeout_ms: { type: 'integer', validate: (/** @type {any} */ v) => (v > 0 ? null : 'must be positive') },
}

const SECOND_OPINION_SPEC = {
  enabled: { type: 'boolean' },
  map:     { type: 'object' },
}

/**
 * The field specs the loader validates against, by dotted section path. The settings page reads the
 * same specs to validate an edit, so there is no second rule set. Sections with bespoke validators
 * ([theme], [queue], [keymaps], [actions], [scopes], [[tabs]], [panes]) are not listed here.
 * @type {Record<string, Record<string, any>>}
 */
export const FIELD_SPECS = {
  meta: META_SPEC,
  defaults: DEFAULTS_SPEC,
  app: APP_SPEC,
  layout: LAYOUT_SPEC,
  'features.prs': PRS_FEATURE_SPEC,
  'features.issues': ISSUES_FEATURE_SPEC,
  'features.actions': ACTIONS_FEATURE_SPEC,
  diff: DIFF_SPEC,
  editor: EDITOR_SPEC,
  ipc: IPC_SPEC,
  updates: UPDATES_SPEC,
  ui: UI_SPEC,
  agent: AGENT_SPEC,
  daemon: DAEMON_SPEC,
  ai: AI_SPEC,
  'ai.review': AI_REVIEW_SPEC,
  'ai.login': AI_LOGIN_SPEC,
  'ai.openai_compatible': OPENAI_COMPATIBLE_SPEC,
  'ai.budget': BUDGET_SPEC,
  'ai.second_opinion': SECOND_OPINION_SPEC,
}

// ─── Section validators with bespoke shapes ─────────────────────────────────────

function validateTheme(/** @type {any} */ val, /** @type {any} */ warnings) {
  if (!isPlainObject(val)) {
    warnings.push('[theme] must be a table — section ignored')
    return undefined
  }
  const out = {}
  if ('name' in val) {
    if (typeof val.name === 'string') {
      out.name = val.name
      // An unknown name used to fall back to the terminal theme without a word (#753).
      if (val.name !== 'auto' && !BUILTIN_THEME_NAMES.includes(val.name)) {
        warnings.push(`[theme].name "${val.name}" is not a built-in theme, so the terminal theme is used. Built-in themes: auto, ${BUILTIN_THEME_NAMES.join(', ')}`)
      }
    } else warnings.push('[theme].name expected string — ignored')
  }
  if ('overrides' in val) {
    if (!isPlainObject(val.overrides)) {
      warnings.push('[theme.overrides] must be a table — ignored')
    } else {
      /** @type {Record<string, any>} */ const ov = {}
      for (const [token, def] of Object.entries(val.overrides)) {
        // A token value is either a hex/color string or a { fg?, bg? } table.
        if (typeof def === 'string') {
          ov[token] = def
        } else if (isPlainObject(def)) {
          const pair = {}
          if (typeof def.fg === 'string') pair.fg = def.fg
          if (typeof def.bg === 'string') pair.bg = def.bg
          if ('fg' in def && typeof def.fg !== 'string') warnings.push(`[theme.overrides]."${token}".fg expected string — ignored`)
          if ('bg' in def && typeof def.bg !== 'string') warnings.push(`[theme.overrides]."${token}".bg expected string — ignored`)
          ov[token] = pair
        } else {
          warnings.push(`[theme.overrides]."${token}" expected string or { fg, bg } — ignored`)
        }
      }
      out.overrides = ov
    }
  }
  // unknown keys
  for (const k of Object.keys(val)) {
    if (k !== 'name' && k !== 'overrides') warnings.push(`unknown key "${k}" in [theme] — ignored`)
  }
  return out
}

function validateKeymaps(/** @type {any} */ val, /** @type {any} */ warnings) {
  if (!isPlainObject(val)) {
    warnings.push('[keymaps] must be a table — section ignored')
    return undefined
  }
  /** @type {Record<string, any>} */ const out = {}
  for (const [ctx, bindings] of Object.entries(val)) {
    if (!isPlainObject(bindings)) {
      warnings.push(`[keymaps.${ctx}] must be a table — ignored`)
      continue
    }
    /** @type {Record<string, any>} */ const cleaned = {}
    const seen = new Map()
    const remember = (/** @type {any} */ key) => {
      const normalized = normalizeKeyForValidation(key)
      const prior = seen.get(normalized)
      if (prior && prior !== key) {
        warnings.push(`[keymaps.${ctx}] duplicate binding "${key}" conflicts with "${prior}" after normalization`)
      }
      seen.set(normalized, key)
      return normalized
    }
    for (const [key, action] of Object.entries(bindings)) {
      if (typeof action === 'string') {
        remember(key)
        cleaned[key] = action
      } else if (isPlainObject(action) && PLATFORMS.includes(key)) {
        // Platform sub-section, e.g. [keymaps.pr-list.darwin]. Keep its string bindings;
        // mergePlatformKeymaps() folds it onto the base at load time.
        /** @type {Record<string, any>} */ const sub = {}
        const platformSeen = new Map()
        for (const [pk, pv] of Object.entries(action)) {
          if (typeof pv === 'string') {
            const normalized = normalizeKeyForValidation(pk)
            const prior = platformSeen.get(normalized)
            if (prior && prior !== pk) {
              warnings.push(`[keymaps.${ctx}.${key}] duplicate binding "${pk}" conflicts with "${prior}" after normalization`)
            }
            platformSeen.set(normalized, pk)
            sub[pk] = pv
          } else warnings.push(`[keymaps.${ctx}.${key}].${pk} expected string action — ignored`)
        }
        cleaned[key] = sub
      } else if (key === 'unbind' && isPlainObject(action)) {
        /** @type {Record<string, any>} */ const sub = {}
        for (const [pk, pv] of Object.entries(action)) {
          if (typeof pv === 'boolean') sub[pk] = pv
          else warnings.push(`[keymaps.${ctx}.unbind].${pk} expected boolean — ignored`)
        }
        cleaned[key] = sub
      } else {
        warnings.push(`[keymaps.${ctx}].${key} expected string action — ignored`)
      }
    }
    out[ctx] = cleaned
  }
  return out
}

function normalizeKeyForValidation(/** @type {any} */ key) {
  const raw = String(key || '').trim()
  const angle = raw.match(/^<(.+)>$/)
  const rawBody = angle ? angle[1] : raw
  // A single character is case-sensitive at runtime (`a` approves, `A` edits assignees).
  if (rawBody.length === 1) return rawBody
  const body = rawBody.toLowerCase()
  if (body === 'return') return 'enter'
  if (body === 'escape') return 'esc'
  if (body.startsWith('c-')) return `ctrl+${body.slice(2)}`
  if (body.startsWith('s-')) return `shift+${body.slice(2)}`
  if (body.startsWith('m-')) return `meta+${body.slice(2)}`
  return body
}

function actionScopeMatchesKeymap(/** @type {any} */ actionScope, /** @type {any} */ keymapScope) {
  return String(actionScope || '').split(',').some(declared => {
    if (declared === keymapScope) return true
    return declared === 'list' && (keymapScope.endsWith('-list') || ['pr-detail', 'pr-checks', 'pr-story', 'diff', 'pr-comments', 'issue-detail'].includes(keymapScope))
  })
}

function validateKeymapReferences(/** @type {any} */ config, /** @type {any} */ warnings) {
  const actions = config?.actions || {}
  const keymaps = config?.keymaps || {}
  for (const [scope, bindings] of Object.entries(keymaps)) {
    if (!isPlainObject(bindings)) continue
    const defaultsByKey = new Map()
    for (const [actionId, action] of Object.entries(actions)) {
      if (!actionScopeMatchesKeymap(action.scope, scope)) continue
      for (const key of action.keys || []) {
        defaultsByKey.set(normalizeKeyForValidation(key), actionId)
      }
    }
    for (const [key, actionId] of Object.entries(bindings)) {
      if (key === 'unbind' || typeof actionId !== 'string') continue
      if (!actions[actionId]) {
        warnings.push(`[keymaps.${scope}].${key} points to unknown action "${actionId}"`)
        continue
      }
      const defaultAction = defaultsByKey.get(normalizeKeyForValidation(key))
      if (defaultAction && defaultAction !== actionId) {
        warnings.push(`[keymaps.${scope}].${key} maps to "${actionId}" but also matches "${defaultAction}"`)
      }
    }
  }
}

const TAB_KEYS = ['id', 'label', 'key', 'panes', 'order']

function validateTabs(/** @type {any} */ val, /** @type {any} */ warnings) {
  if (!Array.isArray(val)) {
    warnings.push('[[tabs]] must be an array of tables — ignored')
    return undefined
  }
  /** @type {any[]} */
  const out = []
  val.forEach((tab, i) => {
    if (!isPlainObject(tab)) {
      warnings.push(`[[tabs]] entry #${i} must be a table — ignored`)
      return
    }
    /** @type {Record<string, any>} */ const cleaned = {}
    for (const f of ['id', 'label', 'key']) {
      if (f in tab) {
        if (typeof tab[f] === 'string') cleaned[f] = tab[f]
        else warnings.push(`[[tabs]] entry #${i} .${f} expected string — ignored`)
      }
    }
    if ('panes' in tab) {
      if (Array.isArray(tab.panes)) {
        // Index j is the position in the file, so a dropped pane never shifts the numbering of the rest (#759).
        cleaned.panes = []
        tab.panes.forEach((/** @type {any} */ pane, /** @type {number} */ j) => {
          if (!isPlainObject(pane)) {
            warnings.push(`[[tabs]] entry #${i} pane #${j} must be a table — ignored`)
            return
          }
          if (!('filter' in pane)) { cleaned.panes.push(pane); return }
          // A filter key that cannot reach the GitHub query is dropped here, never silently ignored (#749).
          const { filter, warnings: bad } = checkPaneFilter(pane.filter, pane.kind === 'issues' ? 'issues' : 'prs')
          for (const w of bad) warnings.push(`[[tabs]] entry #${i} pane #${j} ${w}`)
          cleaned.panes.push({ ...pane, filter })
        })
      }
      else warnings.push(`[[tabs]] entry #${i} .panes expected array — ignored`)
    }
    for (const k of Object.keys(tab)) {
      if (!TAB_KEYS.includes(k)) warnings.push(`[[tabs]] entry #${i} unknown key "${k}" — ignored`)
    }
    if ('order' in tab) {
      if (Number.isInteger(tab.order)) cleaned.order = tab.order
      else warnings.push(`[[tabs]] entry #${i} .order expected integer — ignored`)
    }
    if (!cleaned.id) {
      warnings.push(`[[tabs]] entry #${i} missing required string "id" — ignored`)
      return
    }
    out.push(cleaned)
  })
  return out
}

function validatePanes(/** @type {any} */ val, /** @type {any} */ warnings) {
  if (!isPlainObject(val)) {
    warnings.push('[panes] must be a table — section ignored')
    return undefined
  }
  /** @type {Record<string, any>} */ const out = {}
  for (const [id, pane] of Object.entries(val)) {
    if (!isPlainObject(pane)) {
      warnings.push(`[panes.${id}] must be a table — ignored`)
      continue
    }
    /** @type {Record<string, any>} */ const cleaned = {}
    for (const [k, v] of Object.entries(pane)) {
      if (['label', 'icon', 'description', 'command'].includes(k)) {
        if (typeof v === 'string') cleaned[k] = v
        else warnings.push(`[panes.${id}].${k} expected string — ignored`)
      } else if (k === 'actions') {
        if (isPlainObject(v)) cleaned.actions = v
        else warnings.push(`[panes.${id}].actions expected table — ignored`)
      } else {
        warnings.push(`unknown key "${k}" in [panes.${id}] — ignored`)
      }
    }
    out[id] = cleaned
  }
  return out
}

function validateFeatures(/** @type {any} */ val, /** @type {any} */ warnings) {
  if (!isPlainObject(val)) {
    warnings.push('[features] must be a table — section ignored')
    return undefined
  }
  const out = {}
  for (const [key, section] of Object.entries(val)) {
    if (key === 'prs') out.prs = validateFlat(section, PRS_FEATURE_SPEC, warnings, 'features.prs')
    else if (key === 'issues') out.issues = validateFlat(section, ISSUES_FEATURE_SPEC, warnings, 'features.issues')
    else if (key === 'actions') out.actions = validateFlat(section, ACTIONS_FEATURE_SPEC, warnings, 'features.actions')
    else warnings.push(`unknown key "${key}" in [features] — ignored`)
  }
  return out
}

function validateActions(/** @type {any} */ val, /** @type {any} */ warnings) {
  if (!isPlainObject(val)) {
    warnings.push('[actions] must be a table — section ignored')
    return undefined
  }
  /** @type {Record<string, any>} */ const out = {}
  for (const [id, action] of Object.entries(val)) {
    if (!isPlainObject(action)) {
      warnings.push(`[actions.${id}] must be a table — ignored`)
      continue
    }
    /** @type {Record<string, any>} */ const cleaned = {}
    for (const [k, v] of Object.entries(action)) {
      if (k === 'keys') {
        if (Array.isArray(v) && v.every(key => typeof key === 'string')) cleaned.keys = v
        else warnings.push(`[actions.${id}].keys expected array of strings — ignored`)
      } else if (['hint', 'label', 'description', 'scope', 'group'].includes(k)) {
        if (typeof v === 'string') cleaned[k] = v
        else warnings.push(`[actions.${id}].${k} expected string — ignored`)
      } else {
        warnings.push(`unknown key "${k}" in [actions.${id}] — ignored`)
      }
    }
    out[id] = cleaned
  }
  return out
}

function validateScopes(/** @type {any} */ val, /** @type {any} */ warnings) {
  if (!isPlainObject(val)) {
    warnings.push('[scopes] must be a table — section ignored')
    return undefined
  }
  /** @type {Record<string, any>} */ const out = {}
  for (const [name, def] of Object.entries(val)) {
    if (!isPlainObject(def)) {
      warnings.push(`[scopes.${name}] must be a table — ignored`)
      continue
    }
    /** @type {Record<string, any>} */ const cleaned = {}
    for (const [k, v] of Object.entries(def)) {
      if (SCOPE_BOOL_KEYS.includes(k)) {
        if (typeof v === 'boolean') cleaned[k] = v
        else warnings.push(`[scopes.${name}].${k} expected boolean — ignored`)
      } else if (SCOPE_ARRAY_KEYS.includes(k)) {
        if (Array.isArray(v) && v.every((s) => typeof s === 'string')) cleaned[k] = v
        else warnings.push(`[scopes.${name}].${k} expected array of strings — ignored`)
      } else {
        warnings.push(`unknown key "${k}" in [scopes.${name}] — ignored`)
      }
    }
    out[name] = cleaned
  }
  return out
}

// Queue scope filters (#177). Every value becomes a search qualifier, so each must be a
// well-formed owner or owner/name (isOwnerName); a set is capped so the search text stays short.
export const QUEUE_SET_MAX_REPOS = 20
const QUEUE_SET_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9 ._-]{0,31}$/

function validateQueue(/** @type {any} */ val, /** @type {any} */ warnings) {
  if (!isPlainObject(val)) {
    warnings.push('[queue] must be a table — section ignored')
    return undefined
  }
  /** @type {Record<string, any>} */ const out = {}
  for (const [k, v] of Object.entries(val)) {
    if (k === 'stale_days') {
      if (!Number.isInteger(v) || v < 1 || v > 365) warnings.push('[queue].stale_days expected a whole number of days from 1 to 365 — ignored')
      else out.stale_days = v
    } else if (k === 'orgs') {
      if (!Array.isArray(v) || !v.every((s) => typeof s === 'string')) {
        warnings.push('[queue].orgs expected array of strings — ignored')
        continue
      }
      out.orgs = []
      for (const org of v) {
        if (isOwnerName(`${org}/x`)) out.orgs.push(org)
        else warnings.push(`[queue].orgs: "${org}" is not an organisation name — ignored`)
      }
    } else if (k === 'sets') {
      if (!isPlainObject(v)) {
        warnings.push('[queue.sets] must be a table — ignored')
        continue
      }
      /** @type {Record<string, string[]>} */ const sets = {}
      for (const [name, repos] of Object.entries(v)) {
        if (!QUEUE_SET_NAME_RE.test(name)) { warnings.push(`[queue.sets].${name}: name must be 1-32 letters, digits, space, . _ - — ignored`); continue }
        if (!Array.isArray(repos) || !repos.every((s) => typeof s === 'string')) { warnings.push(`[queue.sets].${name} expected array of owner/name strings — ignored`); continue }
        const good = repos.filter((r) => {
          const ok = isOwnerName(r)
          if (!ok) warnings.push(`[queue.sets].${name}: "${r}" is not owner/name — ignored`)
          return ok
        })
        if (good.length > QUEUE_SET_MAX_REPOS) warnings.push(`[queue.sets].${name}: only the first ${QUEUE_SET_MAX_REPOS} repositories are used`)
        if (good.length) sets[name] = good.slice(0, QUEUE_SET_MAX_REPOS)
        else warnings.push(`[queue.sets].${name} has no valid repositories — ignored`)
      }
      out.sets = sets
    } else {
      warnings.push(`unknown key "${k}" in [queue] — ignored`)
    }
  }
  return out
}

function validateAi(/** @type {any} */ val, /** @type {any} */ warnings) {
  if (!isPlainObject(val)) {
    warnings.push('[ai] must be a table — section ignored')
    return undefined
  }
  /** @type {Record<string, any>} */ const out = {}
  for (const [k, v] of Object.entries(val)) {
    if (k === 'budget') {
      const budget = validateFlat(v, BUDGET_SPEC, warnings, 'ai.budget')
      if (budget !== undefined) out.budget = budget
    } else if (k === 'openai_compatible') {
      const cfg = validateFlat(v, OPENAI_COMPATIBLE_SPEC, warnings, 'ai.openai_compatible')
      if (cfg !== undefined) out.openai_compatible = cfg
    } else if (k === 'review') {
      const cfg = validateFlat(v, AI_REVIEW_SPEC, warnings, 'ai.review')
      if (cfg !== undefined) out.review = cfg
    } else if (k === 'login') {
      const cfg = validateFlat(v, AI_LOGIN_SPEC, warnings, 'ai.login')
      if (cfg !== undefined) out.login = cfg
    } else if (k === 'second_opinion') {
      const cfg = validateFlat(v, SECOND_OPINION_SPEC, warnings, 'ai.second_opinion')
      if (cfg?.map) {
        /** @type {Record<string, any>} */ const cleaned = {}
        for (const [family, providerId] of Object.entries(cfg.map)) {
          if (typeof providerId === 'string' && ['claude-code', 'codex', 'gemini-cli', 'anthropic-api', 'openai-compatible'].includes(providerId)) {
            cleaned[family] = providerId
          } else {
            warnings.push(`[ai.second_opinion.map].${family} expected known provider id — ignored`)
          }
        }
        cfg.map = cleaned
      }
      if (cfg !== undefined) out.second_opinion = cfg
    } else if (AI_SPEC[k]) {
      const partial = validateFlat({ [k]: v }, { [k]: AI_SPEC[k] }, warnings, 'ai')
      if (partial !== undefined && k in partial) out[k] = partial[k]
    } else {
      warnings.push(`unknown key "${k}" in [ai] — ignored`)
    }
  }
  return out
}

function validateState(/** @type {any} */ val, /** @type {any} */ warnings) {
  if (!isPlainObject(val)) {
    warnings.push('[state] must be a table — section ignored')
    return undefined
  }
  return structuredClone(val)
}

// ─── Top-level validator ─────────────────────────────────────────────────────────

/**
 * Validate a parsed TOML config object. Never throws: invalid/unknown keys are
 * dropped and recorded in `warnings`. The returned `config` is a partial — only
 * the user-supplied valid keys — meant to be merged onto DEFAULT_CONFIG.
 * @param {*} raw parsed TOML object
 * @returns {{ config: Object, warnings: string[] }}
 */
export function validateConfig(raw) {
  const warnings = []
  if (!isPlainObject(raw)) {
    warnings.push('config root is not a table — using defaults')
    return { config: {}, warnings }
  }
  /** @type {Record<string, any>} */ const out = {}
  const set = (/** @type {any} */ key, /** @type {any} */ value) => { if (value !== undefined) out[key] = value }

  for (const [key, val] of Object.entries(raw)) {
    switch (key) {
      case 'meta':     set('meta',     validateFlat(val, META_SPEC,     warnings, 'meta')); break
      case 'theme':    set('theme',    validateTheme(val, warnings)); break
      case 'defaults': set('defaults', validateFlat(val, DEFAULTS_SPEC, warnings, 'defaults')); break
      case 'app':      set('app',      validateFlat(val, APP_SPEC,      warnings, 'app')); break
      case 'panes':    set('panes',    validatePanes(val, warnings)); break
      case 'features': set('features', validateFeatures(val, warnings)); break
      case 'layout':   set('layout',   validateFlat(val, LAYOUT_SPEC,   warnings, 'layout')); break
      case 'diff':     set('diff',     validateFlat(val, DIFF_SPEC,     warnings, 'diff')); break
      case 'editor':   set('editor',   validateFlat(val, EDITOR_SPEC,   warnings, 'editor')); break
      case 'ipc':      set('ipc',      validateFlat(val, IPC_SPEC,      warnings, 'ipc')); break
      case 'ui':       set('ui',       validateFlat(val, UI_SPEC,       warnings, 'ui')); break
      case 'updates':  set('updates',  validateFlat(val, UPDATES_SPEC,  warnings, 'updates')); break
      case 'keymaps':  set('keymaps',  validateKeymaps(val, warnings)); break
      case 'tabs':     set('tabs',     validateTabs(val, warnings)); break
      case 'actions':  set('actions',  validateActions(val, warnings)); break
      case 'agent':    set('agent',    validateFlat(val, AGENT_SPEC,    warnings, 'agent')); break
      case 'daemon':   set('daemon',   validateFlat(val, DAEMON_SPEC,   warnings, 'daemon')); break
      case 'scopes':   set('scopes',   validateScopes(val, warnings)); break
      case 'queue':    set('queue',    validateQueue(val, warnings)); break
      case 'ai':       set('ai',       validateAi(val, warnings)); break
      case 'state':    set('state',    validateState(val, warnings)); break
      default:         warnings.push(`unknown config section [${key}] — ignored`)
    }
  }
  if (out.agent?.default_scope !== undefined && out.agent.default_scope !== 'read-only') {
    warnings.push(`[agent].default_scope "${out.agent.default_scope}" does not grant agent write authority — agent mutations stay disabled (effective scope: read-only)`)
  }
  const selectedAiProvider = out.ai?.review?.provider !== undefined && out.ai.review.provider !== 'auto'
    ? out.ai.review.provider
    : (out.defaults?.ai_provider || out.ai?.provider)
  if (selectedAiProvider === 'openai-compatible') {
    const openaiCompatible = out.ai?.openai_compatible
    if (!openaiCompatible?.base_url) {
      warnings.push('[ai.openai_compatible].base_url is required when provider is "openai-compatible"')
    }
    if (!openaiCompatible?.model) {
      warnings.push('[ai.openai_compatible].model is required when provider is "openai-compatible"')
    }
  }
  if (out.keymaps) {
    const mergedForActions = mergeConfig(DEFAULT_CONFIG, out)
    validateKeymapReferences({ actions: mergedForActions.actions, keymaps: out.keymaps }, warnings)
  }
  return { config: out, warnings }
}

// ─── Remote config allowlist ────────────────────────────────────────────────────

// A remote config (`[meta].config_url`, or its cached copy) may only change
// presentation settings. Deny by default: anything not listed here — editor,
// ai, meta, defaults, agent, daemon, ipc, queue, scopes, tabs, keymaps, actions, app,
// features, state — is dropped, as is any pane field other than display text.
const REMOTE_ALLOWED_SECTIONS = ['theme', 'layout', 'ui', 'diff']
const REMOTE_ALLOWED_PANE_FIELDS = ['label', 'icon', 'description']

/**
 * Reduce a raw remote config to the keys a remote source is allowed to set.
 * @param {*} raw parsed (unvalidated) remote TOML object
 * @returns {{ config: Object, dropped: string[] }} filtered raw config + dotted names of dropped keys (never values)
 */
export function restrictRemoteConfig(raw) {
  /** @type {Record<string, any>} */ const config = {}
  /** @type {any[]} */
  const dropped = []
  if (!isPlainObject(raw)) return { config, dropped }
  for (const [key, val] of Object.entries(raw)) {
    if (REMOTE_ALLOWED_SECTIONS.includes(key)) {
      config[key] = val
    } else if (key === 'panes' && isPlainObject(val)) {
      /** @type {Record<string, any>} */ const panes = {}
      for (const [id, pane] of Object.entries(val)) {
        if (!isPlainObject(pane)) { dropped.push(`panes.${id}`); continue }
        panes[id] = {}
        for (const [k, v] of Object.entries(pane)) {
          if (REMOTE_ALLOWED_PANE_FIELDS.includes(k)) panes[id][k] = v
          else dropped.push(`panes.${id}.${k}`)
        }
      }
      config.panes = panes
    } else {
      dropped.push(key)
    }
  }
  return { config, dropped }
}

// ─── Merge ────────────────────────────────────────────────────────────────────

/**
 * Deep-merge `override` onto `base`. Plain objects merge recursively; arrays and
 * scalars are replaced wholesale. Inputs are not mutated.
 * @param {*} base lower-precedence value
 * @param {*} override higher-precedence value
 * @returns {*} merged result
 */
export function mergeConfig(base, override) {
  if (override === undefined) return base
  if (!isPlainObject(base) || !isPlainObject(override)) return override
  const out = { ...base }
  for (const [k, v] of Object.entries(override)) {
    out[k] = (k in base && isPlainObject(base[k]) && isPlainObject(v))
      ? mergeConfig(base[k], v)
      : v
  }
  return out
}

/**
 * Fold platform sub-sections in keymaps onto their base context bindings.
 * e.g. `[keymaps.pr-list.darwin]` overrides `[keymaps.pr-list]` on macOS, and the
 * platform key is removed from the result. Other platforms' blocks are dropped.
 * @param {Record<string, any>} keymaps merged keymaps table
 * @param {string} platform process.platform value (darwin|linux|win32|…)
 * @returns {Record<string, any>} keymaps with platform blocks resolved away
 */
export function mergePlatformKeymaps(keymaps, platform) {
  if (!isPlainObject(keymaps)) return keymaps
  /** @type {Record<string, any>} */ const out = {}
  for (const [ctx, bindings] of Object.entries(keymaps)) {
    if (!isPlainObject(bindings)) { out[ctx] = bindings; continue }
    /** @type {Record<string, any>} */ const base = {}
    let platformOverride = {}
    for (const [key, val] of Object.entries(bindings)) {
      if (PLATFORMS.includes(key) && isPlainObject(val)) {
        if (key === platform) platformOverride = val
      } else {
        base[key] = val
      }
    }
    out[ctx] = { ...base, ...platformOverride }
  }
  return out
}

// ─── Path expansion ─────────────────────────────────────────────────────────────

/**
 * Expand a leading `~` / `~/` to the user's home directory. Never uses a shell.
 * Non-tilde and non-string values pass through unchanged.
 * @param {*} p path-ish value
 * @returns {*} expanded path or original value
 */
export function expandHome(p) {
  if (typeof p !== 'string') return p
  if (p === '~') return homedir()
  if (p.startsWith('~/')) return join(homedir(), p.slice(2))
  return p
}

/**
 * Return a copy of `config` with known path fields (`~`) expanded to homedir().
 * Fields: agent.audit_log_path, daemon.socket_path, daemon.pid_file.
 * @param {Record<string, any>} config merged config
 * @returns {Record<string, any>} config copy with expanded paths
 */
export function expandConfigPaths(config) {
  if (!isPlainObject(config)) return config
  const out = { ...config }
  if (isPlainObject(out.agent)) {
    out.agent = { ...out.agent, audit_log_path: expandHome(out.agent.audit_log_path) }
  }
  if (isPlainObject(out.daemon)) {
    out.daemon = {
      ...out.daemon,
      socket_path: expandHome(out.daemon.socket_path),
      pid_file: expandHome(out.daemon.pid_file),
    }
  }
  return out
}
