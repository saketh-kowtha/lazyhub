/**
 * focus-footer.test.jsx -- first-run transition T2 (#201, docs/mockups/review-journey.md section 2).
 *
 * The Focus footer names the review queue (`g q queue`). At narrow widths settings and refresh go
 * first, then `o browser`, then `g q queue`. The key and label come from the action registry, so a
 * rebind shows the bound key and an unbound action shows nothing. Other footers are unchanged.
 */
import React from 'react'
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup } from 'ink-testing-library'
import { renderWithProviders } from '../test/test-helpers.jsx'
import { FooterKeys, fitFooterKeys } from '../components/FooterKeys.jsx'
import { DEFAULT_CONFIG } from '../config/schema.js'
import { contextFooterHints } from './actions.js'

afterEach(cleanup)

const focusHints = (config = DEFAULT_CONFIG) => contextFooterHints('focus', 'list', {}, config)
const labels = hints => hints.map(h => `${h.key} ${h.label}`)

function footerLine(keys, width) {
  const view = renderWithProviders(<FooterKeys keys={keys} />)
  Object.defineProperty(view.stdout, 'columns', { value: width, configurable: true })
  view.rerender(<FooterKeys keys={keys} />)
  return view.lastFrame().split('\n')[1]
}

describe('Focus footer names the review queue (T2, #201)', () => {
  it('puts g q queue after o browser, from the registry', () => {
    expect(labels(focusHints())).toEqual([
      'j/k nav', 'Enter open', 'o browser', 'g q queue', '] section', 'Tab pane', 'r refresh', ', settings', '? help',
    ])
  })

  it('draws the mockup line at 80 columns: o browser goes first, g q queue stays', () => {
    const line = footerLine(focusHints(), 80)
    expect(line).toBe(' j/k nav  ┊  Enter open │ g q queue  ┊  ] section │ Tab pane           │ ? help')
  })

  it('shows o browser and g q queue at 100 and 120 columns', () => {
    for (const width of [100, 120]) {
      const line = footerLine(focusHints(), width)
      expect(line, `${width} columns`).toMatch(/Enter open │ o browser │ g q queue/)
      expect([...line].length).toBeLessThanOrEqual(width)
    }
  })

  it('drops g q queue right after o browser, before the navigation hints', () => {
    const { regular } = fitFooterKeys(focusHints(), 60)
    const kept = labels(regular)
    expect(kept).not.toContain('o browser')
    expect(kept).not.toContain('g q queue')
    expect(kept).toEqual(['j/k nav', 'Enter open', '] section', 'Tab pane'])
  })

  it('follows a rebind of go.queue and hides the hint when it is unbound', () => {
    const rebound = { ...DEFAULT_CONFIG, keymaps: { ...DEFAULT_CONFIG.keymaps, global: { ...DEFAULT_CONFIG.keymaps?.global, 'g w': 'go.queue', unbind: { 'g q': true } } } }
    expect(labels(focusHints(rebound))).toContain('g w queue')
    const unbound = { ...DEFAULT_CONFIG, keymaps: { ...DEFAULT_CONFIG.keymaps, global: { ...DEFAULT_CONFIG.keymaps?.global, unbind: { 'g q': true } } } }
    expect(labels(focusHints(unbound)).some(l => l.endsWith(' queue'))).toBe(false)
  })

  it('leaves the other footers as they were', () => {
    for (const pane of ['prs', 'issues', 'branches', 'actions', 'notifications']) {
      const hints = contextFooterHints(pane, 'list', {}, DEFAULT_CONFIG)
      expect(hints.some(h => h.id === 'go.queue'), pane).toBe(false)
      expect(hints.some(h => h.shed), pane).toBe(false)
    }
    // A user-declared dashboard tab is not Focus: no queue hint.
    const withTab = { ...DEFAULT_CONFIG, tabs: [...DEFAULT_CONFIG.tabs, { id: 'mine', title: 'Mine', panes: [] }] }
    expect(contextFooterHints('mine', 'list', {}, withTab).some(h => h.id === 'go.queue')).toBe(false)
  })
})
