/**
 * keymap-registry.test.js -- guards for the action registry (#312).
 *
 * The TOML action table is the single source of key bindings. These tests keep
 * it honest: one verb per key within a context, no orphan action ids in views,
 * and rebinding through [keymaps.*] reaches every consumer.
 */

import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { DEFAULT_CONFIG } from './schema.js'
import { actionScopeMatches, buildEffectiveActionKeys, createKeymap, normalizeKeyToken } from './keymap.js'
import { contextFooterHints, contextHelpRows, contextScopes, prefixContinuations, registeredPrefixes } from '../ui/actions.js'

const config = DEFAULT_CONFIG

// Contexts whose handlers dispatch through the registry. `global` keys apply in
// every one of them, so they join each scope when checking for collisions.
const CONTEXTS = ['pr-list', 'issue-list', 'branch-list', 'workflow-list', 'notification-list',
  'pr-detail', 'pr-checks', 'diff', 'pr-comments', 'issue-detail']

// Known pre-existing collisions, each a separate follow-up. Do not add to this
// list: fix the binding instead.
// The one exception is chosen by the maintainer in docs/mockups/review-mode.md (explorer layout A, #790):
// inside the diff the explorer owns Tab (switch side) and Space (fold) before the global pane-cycle and
// leader keys. The generated guard below proves they never compete: a full-screen view's global handler
// keeps only help, the palette and the always-on keys.
const KNOWN_COLLISIONS = {
  diff: {
    Tab: ['app.next-pane', 'diff.explorer-focus'],
    Space: ['app.leader', 'diff.tree-toggle'],
  },
}

function bindingsFor(scope) {
  const byToken = new Map()
  for (const [id, action] of Object.entries(config.actions)) {
    // Checks mode is modal: its keys replace the view's, global keys do not apply.
    if (!actionScopeMatches(action.scope, scope) && !(action.scope === 'global' && scope !== 'pr-checks')) continue
    for (const key of action.keys) {
      const token = normalizeKeyToken(key)
      if (!token) continue
      byToken.set(token, [...(byToken.get(token) || []), id])
    }
  }
  return byToken
}

describe('duplicate-binding guard', () => {
  for (const scope of CONTEXTS) {
    it(`binds each key to one action in ${scope}`, () => {
      const dupes = {}
      for (const [token, ids] of bindingsFor(scope)) {
        if (ids.length > 1) dupes[token] = ids
      }
      expect(dupes).toEqual(KNOWN_COLLISIONS[scope] || {})
    })
  }

  it('keeps every key chord ("g p") unique across the table', () => {
    const seen = new Map()
    for (const [id, action] of Object.entries(config.actions)) {
      for (const key of action.keys) {
        if (!/^\S \S$/.test(key)) continue
        const scopes = String(action.scope).split(',')
        for (const scope of scopes) {
          const slot = `${scope}:${key}`
          expect(seen.get(slot), `${slot} bound to ${seen.get(slot)} and ${id}`).toBeUndefined()
          seen.set(slot, id)
        }
      }
    }
  })
})

// ── Generated over every scope the registry declares (#485 / R7) ──────────────
// How the app's global handler treats each scope, from the focus claim its owner makes:
//  pane   nothing modal is on top: every global key also fires (list panes, settings, logs, custom panes,
//         and the leader, whose chord keys app.jsx reads after the other global keys);
//  view   a full-screen view: the global handler keeps only help, the palette and the always-on keys;
//  modal  a dialog, overlay or the leader: only the always-on keys (Ctrl+A, the debug dump).
// A scope added to the registry without a class here fails, so a new scope is never unchecked.
const SCOPE_CLASS = {
  'pr-list': 'pane', 'issue-list': 'pane', 'branch-list': 'pane', 'workflow-list': 'pane',
  'notification-list': 'pane', 'tab-list': 'pane', 'queue-list': 'pane', settings: 'pane', logs: 'pane',
  'custom-pane': 'pane', leader: 'pane',
  'pr-detail': 'view', 'pr-checks': 'view', 'pr-story': 'view', diff: 'view', 'pr-comments': 'view',
  'issue-detail': 'view', conflict: 'view',
  dialog: 'modal', palette: 'modal', evidence: 'modal', collisions: 'modal',
  'new-pr': 'modal', ai: 'modal', onboarding: 'modal',
}
// Scopes that are not a place keys are typed in on their own: `global` joins the others, `list`
// is shared by every list pane and full-screen view (actionScopeMatches).
const JOINED = new Set(['global', 'list'])
const ALWAYS = new Set(['app.ai-assistant', 'debug.dump-state'])
const IN_VIEW = new Set([...ALWAYS, 'app.help', 'command-palette.open'])
// Two actions on one key in one scope that never compete: the same verb under two names, or
// two screens of one scope. Each entry must still collide (no stale entries).
const SHARED_KEY = {
  'dialog:Esc': { ids: ['dialog.cancel', 'dialog.no'], why: 'same verb: Esc cancels a picker and answers no to a prompt' },
  'dialog:Down': { ids: ['dialog.down', 'dialog.filter-down'], why: 'same verb: a list dialog and a typing filter dialog both move down' },
  'dialog:Up': { ids: ['dialog.up', 'dialog.filter-up'], why: 'same verb: a list dialog and a typing filter dialog both move up' },
  'leader:?': { ids: ['app.help', 'app.leader-help'], why: 'same verb: ? opens help, with or without the Space leader first' },
}

function declaredScopes() {
  const scopes = new Set()
  for (const action of Object.values(config.actions)) for (const s of String(action.scope).split(',')) scopes.add(s)
  return [...scopes].filter(s => !JOINED.has(s))
}

function bindingsIn(scope) {
  const cls = SCOPE_CLASS[scope]
  const byToken = new Map()
  for (const [id, action] of Object.entries(config.actions)) {
    const own = actionScopeMatches(action.scope, scope)
    const global = action.scope === 'global' && (cls === 'pane' || (cls === 'view' ? IN_VIEW.has(id) : ALWAYS.has(id)))
    if (!own && !global) continue
    for (const key of action.keys) {
      const token = normalizeKeyToken(key)
      if (token) byToken.set(token, [...(byToken.get(token) || []), id])
    }
  }
  return byToken
}

describe('duplicate-binding guard, generated from the registry (#485)', () => {
  it('every declared scope has a focus class', () => {
    expect(declaredScopes().filter(s => !SCOPE_CLASS[s])).toEqual([])
    expect(Object.keys(SCOPE_CLASS).filter(s => !declaredScopes().includes(s))).toEqual([])
  })

  for (const scope of Object.keys(SCOPE_CLASS)) {
    it(`no two actions share a key in ${scope}`, () => {
      const dupes = {}
      for (const [token, ids] of bindingsIn(scope)) {
        if (ids.length < 2) continue
        const shared = SHARED_KEY[`${scope}:${token}`]
        if (shared && [...ids].sort().join() === [...shared.ids].sort().join()) continue
        dupes[token] = ids
      }
      expect(dupes).toEqual({})
    })
  }

  it('every shared-key entry is still a real overlap', () => {
    for (const [slot, { ids }] of Object.entries(SHARED_KEY)) {
      const [scope, token] = slot.split(':')
      expect(bindingsIn(scope).get(token), slot).toEqual(ids)
    }
  })
})

describe('Ctrl+G', () => {
  it('means submit and nothing else', () => {
    const owners = Object.entries(config.actions)
      .filter(([, action]) => action.keys.includes('Ctrl+G'))
      .map(([id]) => id)
    expect(owners).toEqual(['dialog.submit'])
  })
})

describe('registry coverage', () => {
  const VIEW_SOURCES = [
    'src/features/prs/detail.jsx',
    'src/features/prs/diff/state.js',
    'src/features/prs/comments.jsx',
    'src/features/issues/detail.jsx',
  ]

  it('every action id a migrated view dispatches on exists in the registry', () => {
    const missing = []
    for (const file of VIEW_SOURCES) {
      const source = readFileSync(file, 'utf8')
      for (const match of source.matchAll(/(?<![.\w])id === '([\w.-]+)'/g)) {
        if (!config.actions[match[1]]) missing.push(`${file}: ${match[1]}`)
      }
    }
    expect(missing).toEqual([])
  })

  it('every key a view advertises in help has a handler in that view', () => {
    const NOT_IMPLEMENTED = { 'pr-comments': ['list.search'], 'issue-detail': ['list.search'] }
    const orphans = []
    for (const [scope, file] of [['pr-detail', VIEW_SOURCES[0]], ['diff', VIEW_SOURCES[1]],
      ['pr-comments', VIEW_SOURCES[2]], ['issue-detail', VIEW_SOURCES[3]]]) {
      const source = readFileSync(file, 'utf8')
      for (const [id, action] of Object.entries(config.actions)) {
        if (!actionScopeMatches(action.scope, scope) || !action.keys.length) continue
        if ((NOT_IMPLEMENTED[scope] || []).includes(id)) continue
        if (!source.includes(`id === '${id}'`)) orphans.push(`${scope}: ${id}`)
      }
    }
    expect(orphans).toEqual([])
  })

  it('no migrated view branches on a literal key for an action', () => {
    const literal = []
    for (const file of VIEW_SOURCES) {
      const source = readFileSync(file, 'utf8')
      if (/input === '/.test(source)) literal.push(file)
    }
    expect(literal).toEqual([])
  })

  it('footer ids all resolve to registry actions that have a key', () => {
    for (const [pane, view] of [['prs', 'list'], ['issues', 'list'], ['branches', 'list'], ['actions', 'list'],
      ['notifications', 'list'], ['prs', 'detail'], ['issues', 'detail'], ['prs', 'diff'], ['prs', 'comments']]) {
      const hints = contextFooterHints(pane, view, {}, config)
      expect(hints.length, `${pane}/${view}`).toBeGreaterThan(2)
      for (const hint of hints) expect(hint.key).toBeTruthy()
    }
  })
})

describe('registry-generated footer and help', () => {
  it('hides write actions that cannot run on a closed PR', () => {
    const open = contextFooterHints('prs', 'detail', { prOpen: true }, config).map(h => h.label)
    const closed = contextFooterHints('prs', 'detail', { prOpen: false }, config).map(h => h.label)
    expect(open).toContain('approve')
    expect(open).toContain('merge')
    expect(closed).not.toContain('approve')
    expect(closed).not.toContain('merge')
    expect(contextHelpRows('prs', 'detail', { prOpen: false }, config).map(r => r.key)).not.toContain('a')
  })

  it('does not offer diff keys in the PR list', () => {
    const labels = contextFooterHints('prs', 'list', {}, config).map(h => h.label)
    expect(labels).not.toContain('next file')
  })

  it('follows user rebinds', () => {
    const rebound = { ...config, keymaps: { ...config.keymaps, 'pr-detail': { Y: 'pr.approve', unbind: { a: true } } } }
    const keys = contextHelpRows('prs', 'detail', {}, rebound).filter(r => r.label.startsWith('Approve')).map(r => r.key)
    expect(keys).toEqual(['Y'])
    expect(buildEffectiveActionKeys(rebound)['pr.approve']).not.toContain('a')
  })
})

describe('prefix keys', () => {
  it('registers g as the go-to prefix with a continuation per pane', () => {
    expect([...registeredPrefixes(config)]).toContain('g')
    const keys = prefixContinuations('g', 'prs', 'list', config).map(c => c.key)
    expect(keys).toEqual(expect.arrayContaining(['h', 'p', 'i', 'b', 'a', 'n']))
  })

  it('adds go-to-line only inside the diff', () => {
    expect(prefixContinuations('g', 'prs', 'list', config).map(c => c.key)).not.toContain('l')
    expect(prefixContinuations('g', 'prs', 'diff', config).map(c => c.key)).toContain('l')
  })

  it('binds digits only to the pane-jump action, and to section jumps in a modal view', () => {
    // Digits jump panes from list views only. Inside the full-screen evidence view (a modal scope,
    // where the global handler stands down) 1-4 pick GitHub's sections: maintainer decision on
    // #201 (2026-10-22), "digits 1-4 switch PR detail sections".
    const SECTION_JUMPS = new Set(['evidence.section'])
    // The AI review error panel (a dialog scope that owns every key) numbers its "use X once" choices.
    const NUMBERED_CHOICES = new Set(['ai-review.use-once'])
    for (const [id, action] of Object.entries(config.actions)) {
      if (id === 'app.jump-pane') continue
      if (NUMBERED_CHOICES.has(id)) { expect(action.scope).toBe('ai'); expect(action.keys).toEqual(['1', '2', '3', '4']); continue }
      if (SECTION_JUMPS.has(id)) { expect(action.scope).toBe('evidence'); expect(action.keys).toEqual(['1', '2', '3', '4']); continue }
      for (const key of action.keys) expect(key).not.toMatch(/^[0-9]$/)
    }
  })
})

describe('createKeymap with shared scopes', () => {
  it('shares scroll/refresh verbs with full-screen views and PR verbs with the diff', () => {
    const diff = createKeymap(['global', 'diff'], config)
    expect(diff.resolve('j', {})).toBe('cursor.down')
    expect(diff.resolve('r', {})).toBe('list.refresh')
    expect(diff.resolve('a', {})).toBe('pr.approve')
    expect(diff.resolveToken('gg')).toBe('cursor.top')
    expect(diff.resolveToken('g l')).toBe('diff.goto-line')
  })

  it('does not read Ctrl+R as bare r', () => {
    const checks = createKeymap(['pr-checks'], config)
    expect(checks.resolve('r', { ctrl: true })).toBe('check.rerun')
    expect(checks.resolve('r', {})).toBe('list.refresh')
  })

  it('treats a comma list of scopes as live in each', () => {
    expect(actionScopeMatches('pr-list,pr-detail', 'pr-detail')).toBe(true)
    expect(actionScopeMatches('pr-list,pr-detail', 'diff')).toBe(false)
  })

  it('exposes every scope the resolver uses', () => {
    for (const [pane, view] of [['prs', 'diff'], ['prs', 'comments'], ['prs', 'detail'], ['issues', 'detail']]) {
      expect(contextScopes(pane, view)[0]).toBe('global')
    }
  })
})

describe('modal-view actions moved off hard-coded letters (#312)', () => {
  const key = (extra = {}) => ({ ctrl: false, meta: false, shift: false, ...extra })

  it('keep their default keys', async () => {
    const { matchesAction } = await import('./actions.js')
    const cases = [
      ['settings.reset', 'r', key()], ['conflict.stage', ' ', key()],
      ['conflict.abort', 'X', key()], ['conflict.commit', 'c', key()], ['new-pr.push', 'p', key()],
      ['collisions.switch-tab', 'K', key()], ['collisions.switch-tab', '', key({ tab: true })],
      ['logs.level', 'f', key()], ['ai-review.skip', ' ', key()], ['assistant.scroll-top', '', key({ pageUp: true })],
      ['assistant.scroll-end', '', key({ pageDown: true })], ['onboarding.quit', 'q', key()],
    ]
    for (const [id, input, k] of cases) expect(matchesAction(id, input, k, config), id).toBe(true)
    expect(matchesAction('conflict.commit', 'c', key({ ctrl: true }), config)).toBe(false)
    // Decided 2026-12-27 (#485): abort left A for X; settings.configure and settings.save were retired with the old provider editor (#900); Ctrl+G stays the submit key.
    expect(matchesAction('conflict.abort', 'A', key(), config)).toBe(false)
    expect(matchesAction('settings.save', 's', key(), config)).toBe(false) // retired: no such action
    expect(matchesAction('dialog.submit', 'g', key({ ctrl: true }), config)).toBe(true)
  })

  it('follow a [keymaps.*] rebind', async () => {
    const { matchesAction } = await import('./actions.js')
    const rebound = { ...config, keymaps: { conflict: { x: 'conflict.commit' } } }
    expect(matchesAction('conflict.commit', 'x', key(), rebound)).toBe(true)
  })
})
