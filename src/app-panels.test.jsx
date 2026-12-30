import React from 'react'
import { afterEach, describe, expect, it } from 'vitest'
import { HelpOverlay, PaneHeader } from './app-panels.jsx'
import { cleanup, renderWithProviders, waitForExpectation, waitForInputReady } from './test/test-helpers.jsx'

afterEach(() => cleanup())

describe('HelpOverlay docs link', () => {
  it('shows the real docs URL on wide terminals', () => {
    const { lastFrame } = renderWithProviders(
      <HelpOverlay
        pane="prs"
        view="list"
        actionCtx={{}}
        onClose={() => {}}
        availableWidth={120}
        availableHeight={40}
      />
    )
    const frame = lastFrame()
    expect(frame).toContain('saketh-kowtha.github.io/lazyhub')
    expect(frame).not.toContain('github.io/lgh')
  })
})

describe('HelpOverlay height budget (#462)', () => {
  const cases = [[100, 30, 'issues', 'list'], [80, 24, 'prs', 'list'], [60, 20, 'prs', 'list'], [60, 20, 'prs', 'detail']]
  for (const [cols, rows, pane, view] of cases) {
    it(`fits availableHeight at ${cols}x${rows} (${pane} ${view}) with one line per row`, () => {
      const availableHeight = rows - 3
      const { lastFrame, stdout } = renderWithProviders(
        <HelpOverlay pane={pane} view={view} actionCtx={{}} onClose={() => {}} availableWidth={cols - 4} availableHeight={availableHeight} />
      )
      Object.defineProperty(stdout, 'columns', { value: cols, configurable: true })
      Object.defineProperty(stdout, 'rows', { value: rows, configurable: true })
      const lines = lastFrame().split('\n')
      expect(lines.length, lastFrame()).toBeLessThanOrEqual(availableHeight)
      expect(lines.at(-1), lastFrame()).toMatch(/[╯┘]/)
    })
  }
})

describe('HelpOverlay own keys first (Alpha journey)', () => {
  it('lists the review queue\'s own keys before the shared ones at 80x24, so the clip never hides them', () => {
    const { lastFrame, stdout } = renderWithProviders(
      <HelpOverlay pane="focus" view="queue" actionCtx={{}} onClose={() => {}} availableWidth={76} availableHeight={21} />
    )
    Object.defineProperty(stdout, 'columns', { value: 80, configurable: true })
    Object.defineProperty(stdout, 'rows', { value: 24, configurable: true })
    const frame = lastFrame()
    for (const label of ['Open the selected', 'Next status', 'Load the next page']) expect(frame, frame).toContain(label)
    expect(frame).toMatch(/Enter\s+Open the selected/)
  })
})

describe('HelpOverlay scrolling (27.0.5 #3)', () => {
  const mount = async () => {
    const ui = <HelpOverlay pane="prs" view="diff" actionCtx={{}} onClose={() => {}} availableWidth={76} availableHeight={21} />
    const screen = renderWithProviders(ui)
    Object.defineProperty(screen.stdout, 'columns', { value: 80, configurable: true })
    Object.defineProperty(screen.stdout, 'rows', { value: 24, configurable: true })
    screen.rerender(ui)
    await waitForInputReady(screen)
    return screen
  }
  it('shows a position line and moves the window with j, G and g', async () => {
    const screen = await mount()
    expect(screen.lastFrame()).toMatch(/1-\d+ of \d+/)
    expect(screen.lastFrame()).not.toContain('more')
    screen.stdin.write('j')
    await waitForExpectation(() => expect(screen.lastFrame()).toMatch(/2-\d+ of \d+/))
    screen.stdin.write('G')
    await waitForExpectation(() => expect(screen.lastFrame()).toContain('back'))
    screen.stdin.write('g'); screen.stdin.write('g')
    await waitForExpectation(() => expect(screen.lastFrame()).toMatch(/1-\d+ of \d+/))
  })
  it('has no position line when everything fits', () => {
    const { lastFrame } = renderWithProviders(<HelpOverlay pane="prs" view="list" actionCtx={{}} onClose={() => {}} availableWidth={118} availableHeight={60} />)
    expect(lastFrame()).not.toMatch(/\d+-\d+ of \d+/)
  })
})

describe('PaneHeader (#566)', () => {
  it('is one row with no rule under it: the pane already has its own box', () => {
    const { lastFrame } = renderWithProviders(<PaneHeader pane="prs" count={12} loading={false} error={null} isStale={false} />)
    const frame = lastFrame()
    expect(frame.split('\n')).toHaveLength(1)
    expect(frame).not.toContain('─')
    expect(frame).toContain('Pull Requests')
  })
})
