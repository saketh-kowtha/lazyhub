/**
 * action-coverage.contract.test.jsx -- every action of the registry is reachable by a person (27.0.5 QA items 3 and 8).
 *
 * For every view, each action of `[actions.*]` in defaultConfig.toml whose scope is live there must be
 *   1. reachable in the `?` help (the overlay scrolls: nothing hides behind "+N more"), and
 *   2. offered by the command palette with its label and key.
 * A new action that is in neither fails here. An action that deliberately is not offered must be listed
 * in HELP_EXCLUDED / PALETTE_EXCLUDED below, with the reason.
 */
import React from 'react'
import { afterEach, describe, expect, it } from 'vitest'
import { HelpOverlay } from '../app-panels.jsx'
import { getActionConfig } from '../config/actions.js'
import { actionScopeMatches } from '../config/keymap.js'
import { boundKeys, buildActions, contextScopes, filterActions, resolveContext } from './actions.js'
import { cleanup, renderWithProviders, waitForInputReady, waitForExpectation } from '../test/test-helpers.jsx'

afterEach(() => cleanup())

// (pane, view) pairs the app can show, with the palette context each resolves to.
const VIEWS = [
  ['prs', 'list'], ['prs', 'detail'], ['prs', 'diff'], ['prs', 'comments'], ['prs', 'story'],
  ['focus', 'queue'], ['issues', 'list'], ['issues', 'detail'], ['branches', 'list'], ['actions', 'list'], ['notifications', 'list'],
]

/** Registry ids the `?` help does not list, with the reason. */
const HELP_EXCLUDED = {
  'app.leader': 'Space opens its own which-key popup, which is the help for the leader keys',
  'app.logs': 'only exists with LAZYHUB_DEBUG=1',
  'app.prev-pane': 'Shift+Tab, the mirror of Tab (listed as "pane")',
  'go.explorer-left': 'listed only while an explorer pane listens (explorerAvailable); none is mounted here',
  'go.explorer-right': 'same as go.explorer-left',
  'go.explorer-shrink': 'same as go.explorer-left',
  'go.explorer-grow': 'same as go.explorer-left',
  'cursor.up': 'one row "j/k" with cursor.down (same hint and label)',
}
/** Registry ids the palette does not list, with the reason. */
const PALETTE_EXCLUDED = {
  'cursor.down': 'motion keys are not commands; typing them in a palette is worse than pressing them',
  'cursor.up': 'motion key',
  'cursor.top': 'motion key',
  'cursor.bottom': 'motion key',
  'app.jump-pane': 'nine digit keys; the palette has "Go to <pane>"',
  'app.leader': 'a prefix key, not a command',
  'command-palette.open': 'the palette is already open',
  'app.logs': 'only exists with LAZYHUB_DEBUG=1',
  'go.explorer-left': 'listed only while an explorer pane listens (explorerAvailable); none is mounted here',
  'go.explorer-right': 'same as go.explorer-left',
  'go.explorer-shrink': 'same as go.explorer-left',
  'go.explorer-grow': 'same as go.explorer-left',
}
/** Writes the palette does not offer in the diff (#127 audit: a diff opened from the review evidence is read-only; the keys still work there). */
const PALETTE_NO_WRITE_IN_DIFF = new Set(['pr.merge', 'pr.approve', 'pr.request-changes'])
/** Global keys that only work from a list (or the queue): digits, Tab, settings. */
const LIST_ONLY = new Set(['app.next-pane', 'app.prev-pane', 'app.settings', 'app.jump-pane'])
/** Shared verbs a view does not implement (see UNSUPPORTED in actions.js). */
const NO_SEARCH = new Set(['pr-story', 'pr-comments', 'issue-detail', 'tab-list'])

function expectedFor(pane, view) {
  const config = getActionConfig()
  const scopes = contextScopes(pane, view, config)
  const isList = view === 'list' || view === 'queue'
  const out = []
  for (const [id, action] of Object.entries(config.actions)) {
    if (!scopes.some(s => actionScopeMatches(action.scope, s))) continue
    if (boundKeys(id, config).length === 0) continue
    if (LIST_ONLY.has(id) && !isList) continue
    if (id === 'list.search' && scopes.some(s => NO_SEARCH.has(s))) continue
    out.push({ id, action, keys: boundKeys(id, config) })
  }
  return out
}

const runCtx = {
  pane: 'prs', selectedItem: { number: 7, url: 'https://example.test/7', title: 't' }, repo: 'o/r', localGit: true,
  openItem() {}, onHelp() {}, onRefresh() {}, onCycleScope() {}, onSwitchRepo() {},
}
const palette = () => buildActions({ onNavigate() {}, onTheme() {}, onClose() {}, onQuit() {}, themes: ['a', 'b'] })

describe('every registry action is in the command palette', () => {
  for (const [pane, view] of VIEWS) {
    const context = resolveContext(pane, view)
    it(`${context}: label and key for each action`, () => {
      const listed = filterActions(palette(), '', context, 10_000, runCtx)
      const byRegistry = new Map(listed.filter(a => a.registryId).map(a => [a.registryId, a]))
      const missing = []
      for (const { id, keys } of expectedFor(pane, view)) {
        if (PALETTE_EXCLUDED[id] || (context === 'diff' && PALETTE_NO_WRITE_IN_DIFF.has(id))) continue
        const item = byRegistry.get(id)
        if (!item) { missing.push(id); continue }
        expect(item.label, id).toBeTruthy()
        // The key shown is a key the action has (a chord key is still shown where it is live).
        if (item.keys.length) expect(keys, id).toContain(item.keys[0])
      }
      expect(missing, `not in the palette at ${context}`).toEqual([])
    })
  }

  it('finds the diff actions by what a person would type', () => {
    const top = (q, context) => filterActions(palette(), q, context, 5, runCtx).map(a => a.registryId)
    expect(top('viewed', 'diff')).toContain('diff.viewed')
    expect(top('draft', 'diff')).toContain('diff.comment')
    expect(top('drafts', 'diff')).toContain('diff.drafts')
    expect(top('blocker', 'pr-detail')).toContain('pr.blockers')
    expect(top('annot', 'diff')[0]).toMatch(/^diff\.(next|prev)-annotation$/)
  })

  it('ranks the file tree first for "tree" and drops unrelated scattered matches', () => {
    const found = filterActions(palette(), 'tree', 'diff', 50, runCtx)
    expect(found[0].registryId).toBe('diff.tree')
    expect(found.some(a => a.id === 'pane.prs')).toBe(false)
  })

  it('lists the actions of the current view before the global ones when nothing is typed', () => {
    const listed = filterActions(palette(), '', 'diff', 10_000, runCtx)
    const firstGlobal = listed.findIndex(a => a.category === 'global' || a.category === 'theme' || a.category === 'navigation')
    const lastOwn = listed.map(a => a.registryId).lastIndexOf('diff.viewed')
    expect(lastOwn).toBeGreaterThan(-1)
    expect(lastOwn).toBeLessThan(firstGlobal)
  })
})

// ─── Help ────────────────────────────────────────────────────────────────────

// Every precondition true: help hides an action that cannot run (why-red needs failing checks), the contract is about the ones that can.
const ALL_CTX = { prOpen: true, isDraft: false, hasChecks: true, hasFailingChecks: true, lineHasThread: true }
const PAGE_DOWN = '\u001B[6~'
const SIZES = [[80, 24], [120, 40]]

async function everyHelpFrame(pane, view, cols, rows) {
  const ui = <HelpOverlay pane={pane} view={view} actionCtx={ALL_CTX} onClose={() => {}} availableWidth={cols - 4} availableHeight={rows - 3} />
  const screen = renderWithProviders(ui)
  Object.defineProperty(screen.stdout, 'columns', { value: cols, configurable: true })
  Object.defineProperty(screen.stdout, 'rows', { value: rows, configurable: true })
  screen.rerender(ui)
  await waitForInputReady(screen)
  const frames = [screen.lastFrame()]
  for (let i = 0; i < 60; i += 1) {
    const before = screen.lastFrame()
    screen.stdin.write(PAGE_DOWN)
    try {
      await waitForExpectation(() => { if (screen.lastFrame() === before) throw new Error('unchanged') }, { timeout: 100, interval: 10 })
    } catch { break }
    frames.push(screen.lastFrame())
  }
  return frames
}

describe('every registry action is reachable in the ? help', () => {
  for (const [cols, rows] of SIZES) {
    for (const [pane, view] of VIEWS) {
      it(`${pane} ${view} at ${cols}x${rows}: scrolling shows each action with its key`, async () => {
        const frames = await everyHelpFrame(pane, view, cols, rows)
        const lines = frames.flatMap(f => f.split('\n'))
        const missing = []
        for (const { id, action, keys } of expectedFor(pane, view)) {
          if (HELP_EXCLUDED[id]) continue
          const shown = keys.length > 1 && action.hint ? action.hint : keys[0]
          // Context rows carry the description, the global block the short label.
          const texts = [String(action.description || '').slice(0, 14), action.label].filter(Boolean)
          if (!lines.some(l => l.includes(shown) && texts.some(text => l.includes(text)))) missing.push(`${id} (${shown} ${texts[0]})`)
        }
        expect(missing, `not reachable in help at ${cols}x${rows}`).toEqual([])
        for (const f of frames) expect(f.split('\n').length).toBeLessThanOrEqual(rows - 3)
      })
    }
  }
})
