import React from 'react'
import { afterEach, describe, expect, it } from 'vitest'
import { StatusBar } from './StatusBar.jsx'
import { cleanup, renderWithProviders } from '../test/test-helpers.jsx'
import { clearDaemonFallback, noteDaemonFallback } from '../daemon/fallback.js'
import { getGhHealthSnapshot, recordGhFailure, resetGhHealthForTest } from '../hooks/useGhHealth.js'

afterEach(() => { cleanup(); clearDaemonFallback(); resetGhHealthForTest() })

const bar = health => renderWithProviders(<StatusBar repo="o/r" pane="prs" count={3} ghHealth={health} />).lastFrame()

describe('status bar notice (#491)', () => {
  it('shows that the app is running without the background helper', () => {
    noteDaemonFallback('unavailable')
    const snapshot = getGhHealthSnapshot()
    expect(snapshot.notice).toMatch(/without the background helper/)
    expect(bar(snapshot)).toMatch(/without the background helper/)
  })

  it('shows nothing extra when the helper is in use', () => {
    expect(bar(getGhHealthSnapshot())).not.toMatch(/background helper/)
  })

  it('never hides a real failure behind the notice', () => {
    noteDaemonFallback('unavailable')
    recordGhFailure('listPRs:a', Object.assign(new Error('gh list failed'), { stderr: 'dial tcp: no such host' }))
    const frame = bar(getGhHealthSnapshot())
    expect(frame).toMatch(/gh list failed/)
    expect(frame).not.toMatch(/background helper/)
  })
})

describe('status bar for the review queue', () => {
  it('names the queue and shows no stale pane, repo or freshness', () => {
    const frame = renderWithProviders(<StatusBar repo={null} pane="queue" hideAge ghHealth={getGhHealthSnapshot()} />).lastFrame()
    expect(frame).toMatch(/Review queue/)
    expect(frame).not.toMatch(/focus|ago|just now/)
  })
})

describe('status bar: a truncated left zone never runs into the right zone (#201)', () => {
  const el = <StatusBar repo="a-very-long-organisation/a-very-long-repository-name" pane="prs" count={1234} filterState="author:@me label:bug sort:updated" scopeIndicator="mine" ghHealth={getGhHealthSnapshot()} />
  for (const width of [80, 120]) {
    it(`keeps a gap before the right zone at ${width} columns`, () => {
      const view = renderWithProviders(el)
      Object.defineProperty(view.stdout, 'columns', { value: width, configurable: true })
      view.rerender(el)
      const frame = view.lastFrame()
      expect(frame).toContain('…')
      expect(frame).toMatch(/… {2,}\[mine\]/)
      expect([...frame.trimEnd()].length).toBeLessThanOrEqual(width)
    })
  }
})
