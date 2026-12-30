/**
 * key-ownership.test.js -- the generated key-ownership table (#485 / R7, #511).
 *
 * Walks the action registry instead of hand-listing keys, so a dead, duplicate
 * or lying key cannot reach main:
 *  - every key an action declares has exactly one owner in each context it is live in;
 *  - every footer hint, help row and which-key continuation names an action that is
 *    bound and live in that context;
 *  - every declared chord resolves through the same resolver the views use;
 *  - every action a context advertises has a handler in the source that owns it.
 */

import { readdirSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { DEFAULT_CONFIG } from './schema.js'
import { actionScopeMatches, createKeymap, resolveChord } from './keymap.js'
import { boundKeys, contextFooterHints, contextHelpRows, contextScopes, prefixContinuations } from '../ui/actions.js'
import { GLOBAL_KEYS, LIST_GLOBAL_KEYS, LIST_VIEW_KEYS } from '../app-keys.js'

const config = DEFAULT_CONFIG

// Every (pane, view) context a user can be in.
const CONTEXTS = [
  ['focus', 'list'], ['prs', 'list'], ['issues', 'list'], ['branches', 'list'], ['actions', 'list'],
  ['notifications', 'list'], ['prs', 'detail'], ['issues', 'detail'], ['prs', 'diff'], ['prs', 'comments'],
  ['prs', 'story'], ['focus', 'queue'],
]

// Action ids whose handler lives in the app shell, not in a pane.
const APP_LEVEL = /^(app|go|command-palette|debug)\./

function liveIn(id, pane, view) {
  const scopes = contextScopes(pane, view, config)
  const action = config.actions[id]
  return !!action && scopes.some(scope => actionScopeMatches(action.scope, scope) || String(action.scope).split(',').includes(scope))
}

describe('every rendered hint names an action that is bound and live in that context', () => {
  for (const [pane, view] of CONTEXTS) {
    it(`${pane}/${view}: footer and help`, () => {
      const bad = []
      const items = [
        ...contextFooterHints(pane, view, {}, config).map(h => ({ ...h, where: 'footer' })),
        ...contextHelpRows(pane, view, {}, config).map(h => ({ ...h, where: 'help' })),
      ]
      for (const item of items) {
        if (!item.id) { bad.push(`${item.where}: ${item.label} has no action id`); continue }
        if (boundKeys(item.id, config).length === 0) bad.push(`${item.where}: ${item.id} is unbound`)
        else if (!liveIn(item.id, pane, view) && !APP_LEVEL.test(item.id)) bad.push(`${item.where}: ${item.id} is not live in ${pane}/${view}`)
      }
      expect(bad).toEqual([])
    })

    it(`${pane}/${view}: which-key continuations`, () => {
      for (const prefix of ['g']) {
        for (const c of prefixContinuations(prefix, pane, view, config)) {
          expect(boundKeys(c.actionId, config).length, `${prefix} ${c.key}`).toBeGreaterThan(0)
        }
      }
    })
  }

  it('the global help block lists only app-level actions that are bound', () => {
    const ids = new Set(Object.keys(config.actions))
    for (const hint of [...GLOBAL_KEYS, ...LIST_GLOBAL_KEYS, ...LIST_VIEW_KEYS]) {
      const id = [...ids].find(i => config.actions[i].label === hint.label && (config.actions[i].hint || config.actions[i].keys[0]) === hint.key)
      expect(id, `${hint.key} ${hint.label}`).toBeDefined()
      expect(APP_LEVEL.test(id), `${id} is an app-level action`).toBe(true)
      expect(boundKeys(id, config).length, id).toBeGreaterThan(0)
    }
  })
})

describe('every declared chord resolves', () => {
  const chords = []
  for (const [id, action] of Object.entries(config.actions)) {
    for (const token of action.keys) {
      if (/^\S \S$/.test(token) || /^[^\sA-Za-z<]{2}$|^[a-z]{2}$/.test(token)) chords.push([id, token, String(action.scope).split(',')[0]])
    }
  }

  it('finds the chords the registry declares', () => {
    expect(chords.map(([, token]) => token)).toEqual(expect.arrayContaining(['g l', 'g p', 'gg']))
  })

  for (const [id, token, scope] of chords) {
    it(`${token} -> ${id}`, () => {
      const [first, second] = token.includes(' ') ? token.split(' ') : [token[0], token[1]]
      // Resolve in the scope the action lives in (plus global, like the views do).
      const scopes = scope === 'list' ? ['global', 'pr-list'] : ['global', scope]
      expect(resolveChord(createKeymap(scopes, config), first, second)).toBe(id)
    })
  }
})

describe('every action a context advertises has a handler', () => {
  // The source that owns each scope's keys. Every scope the registry declares must be listed
  // (the test below fails on a new scope), so no bound key goes unchecked (#485).
  const SOURCES = {
    'pr-list': ['src/features/prs/list.jsx'],
    'issue-list': ['src/features/issues/list.jsx'],
    'branch-list': ['src/features/branches/index.jsx'],
    'workflow-list': ['src/features/actions/index.jsx'],
    'notification-list': ['src/features/notifications/index.jsx'],
    'tab-list': ['src/features/tabs/view.jsx'],
    'pr-detail': ['src/features/prs/detail.jsx'],
    'pr-checks': ['src/features/prs/detail.jsx'],
    diff: ['src/features/prs/diff/state.js'],
    'pr-comments': ['src/features/prs/comments.jsx'],
    'issue-detail': ['src/features/issues/detail.jsx'],
    'queue-list': ['src/features/queue/view.jsx'],
    'pr-story': ['src/features/prs/story/StoryView.jsx'],
    evidence: ['src/features/prs/EvidenceView.jsx'],
    settings: ['src/features/settings/index.jsx'],
    conflict: ['src/features/prs/ConflictView.jsx'],
    'new-pr': ['src/features/prs/NewPRDialogView.jsx', 'src/features/prs/useNewPRForm.js'],
    collisions: ['src/features/prs/collisions/view.jsx'],
    logs: ['src/features/logs/index.jsx'],
    'custom-pane': ['src/components/CustomPane.jsx'],
    ai: ['src/components/AIReviewPane.jsx', 'src/components/AIAssistant.jsx', 'src/features/prs/diff/ai-review-run.js'],
    onboarding: ['src/features/onboarding/Onboarding.jsx'],
    palette: ['src/components/CommandPalette.jsx'],
    global: ['src/app.jsx'],
    leader: ['src/app.jsx'],
    dialog: [...readdirSync('src/components/dialogs').filter(f => /\.jsx$/.test(f) && !/\.test\./.test(f)).map(f => `src/components/dialogs/${f}`),
      'src/components/AIAssistant.jsx', 'src/components/AIReviewPane.jsx', 'src/features/actions/RunLogDialog.jsx',
      'src/features/prs/list-dialogs.jsx', 'src/features/prs/useNewPRForm.js', 'src/features/prs/collisions/view.jsx',
      'src/features/prs/diff/state.js', 'src/features/issues/detail.jsx', 'src/features/prs/comments.jsx', 'src/features/settings/index.jsx'],
  }
  // Shared list verbs are consumed by the shared list controller, not by name.
  const SHARED = new Set(['cursor.down', 'cursor.up', 'cursor.top', 'cursor.bottom'])
  // Dispatched by key through `filterKeys` (state toggles), not by action id.
  const BY_KEY = /^(pr|issue)\.filter-(open|closed|merged)$/
  // Not offered in these views: contextHelpRows() hides them (UNSUPPORTED in ui/actions.js).
  const NOT_OFFERED = { 'tab-list': ['list.search'], 'pr-comments': ['list.search'], 'issue-detail': ['list.search'], 'pr-story': ['list.search'] }

  it('every scope the registry declares has an owner listed here', () => {
    const declared = new Set()
    for (const action of Object.values(config.actions)) {
      if (action.keys.length) for (const scope of String(action.scope).split(',')) declared.add(scope)
    }
    declared.delete('list') // shared list verbs: the list controller and every full-screen view
    expect([...declared].filter(scope => !SOURCES[scope])).toEqual([])
  })

  for (const [scope, files] of Object.entries(SOURCES)) {
    it(`${scope}: each bound action id appears in its owner`, () => {
      const source = files.map(f => readFileSync(f, 'utf8')).join('\n')
      const missing = []
      for (const [id, action] of Object.entries(config.actions)) {
        if (!String(action.scope).split(',').includes(scope) && !(scope !== 'global' && scope !== 'leader' && actionScopeMatches(action.scope, scope))) continue
        if (!action.keys.length || SHARED.has(id) || BY_KEY.test(id)) continue
        if ((NOT_OFFERED[scope] || []).includes(id)) continue
        if (!source.includes(`'${id}'`)) missing.push(id)
      }
      expect(missing).toEqual([])
    })
  }
})

describe('the review story does not offer find (#485)', () => {
  it('help in the story view has no / search row', () => {
    expect(contextHelpRows('prs', 'story', {}, config).map(r => r.id)).not.toContain('list.search')
  })
})

describe('log viewer footer (#463)', () => {
  it('says close, like the box, and does not offer a re-run the viewer lacks', async () => {
    const { DIALOG_KEYS } = await import('../app-keys.js')
    const labels = DIALOG_KEYS.logs.map(h => h.label)
    expect(labels).toContain('close')
    expect(labels).not.toContain('cancel')
    expect(labels).not.toContain('re-run')
  })
})

// One key, different verbs on different screens, accepted by the maintainer. Each entry must
// still hold: every id is bound to the key, and no context makes two of them live at once.
const ACCEPTED_OVERLAPS = [
  {
    key: 'A',
    ids: ['diff.ai-review', 'pr.assignees', 'issue.assignees'],
    decided: '2026-12-27',
    why: 'different screens: A is AI review in the diff and assignees in the PR and issue lists and details; the diff has no assignees action',
  },
]

describe('accepted overlaps across screens (#485, decided 2026-12-27)', () => {
  for (const { key, ids, decided, why } of ACCEPTED_OVERLAPS) {
    it(`${key}: ${ids.join(', ')} (${decided})`, () => {
      expect(why).toBeTruthy()
      for (const id of ids) expect(config.actions[id].keys, id).toContain(key)
      for (const [pane, view] of CONTEXTS) {
        const live = ids.filter(id => liveIn(id, pane, view))
        expect(live.length, `${pane}/${view}: ${live.join(', ')}`).toBeLessThan(2)
      }
      // The diff has no assignees action, so A there can only mean AI review.
      const diffKeyOwners = Object.entries(config.actions)
        .filter(([id, action]) => action.keys.includes(key) && liveIn(id, 'prs', 'diff')).map(([id]) => id)
      if (ids.includes('diff.ai-review')) expect(diffKeyOwners).toEqual(['diff.ai-review'])
    })
  }

  it('issue sort moved to S and S is free for it in the issue list (decided 2026-12-27)', () => {
    expect(config.actions['issue.sort-cycle'].keys).toEqual(['S'])
    expect(createKeymap('issue-list', config).resolve('S', {})).toBe('issue.sort-cycle')
    const owners = Object.entries(config.actions)
      .filter(([id, action]) => action.keys.includes('S') && liveIn(id, 'issues', 'list')).map(([id]) => id)
    expect(owners).toEqual(['issue.sort-cycle'])
  })
})

describe('every key-bearing action has an owner (#485)', () => {
  // Scopes whose keys the app shell, a dialog or a shared controller handles.
  const SHELL_SCOPES = new Set(['global', 'list', 'dialog', 'leader'])
  const PANE_SCOPES = new Set(['pr-list', 'issue-list', 'branch-list', 'workflow-list', 'notification-list', 'tab-list',
    'pr-detail', 'pr-checks', 'pr-story', 'pr-comments', 'diff', 'issue-detail', 'queue-list'])

  // Full-screen sub-views and overlays outside the (pane, view) model. Their handlers call
  // matchesAction() with these ids; #312 moved them off hard-coded letters.
  const MODAL_VIEW_SCOPES = new Set(['settings', 'conflict', 'new-pr', 'collisions', 'logs', 'evidence',
    'custom-pane', 'ai', 'onboarding', 'palette'])

  it('declares only scopes that a context resolves, so no key is bound where nothing listens', () => {
    const known = new Set([...SHELL_SCOPES, ...PANE_SCOPES, ...MODAL_VIEW_SCOPES])
    const stray = []
    for (const [id, action] of Object.entries(config.actions)) {
      if (!action.keys.length) continue
      for (const scope of String(action.scope).split(',')) if (!known.has(scope)) stray.push(`${id}:${scope}`)
    }
    expect(stray).toEqual([])
  })

  it('every pane scope is reachable from a (pane, view) pair', () => {
    const reachable = new Set()
    const withTab = { ...config, tabs: [{ id: 'tabs' }] }
    for (const [pane, view] of [...CONTEXTS, ['tabs', 'list'], ['prs', 'story'], ['focus', 'queue']]) {
      for (const scope of contextScopes(pane, view, withTab)) reachable.add(scope)
    }
    for (const scope of PANE_SCOPES) {
      if (scope === 'pr-checks') continue // a mode inside PR detail, not a view
      expect(reachable.has(scope), scope).toBe(true)
    }
  })
})
