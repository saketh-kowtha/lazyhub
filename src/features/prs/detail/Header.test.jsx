import React from 'react'
import { Box } from 'ink'
import { afterEach, describe, expect, it } from 'vitest'
import { renderWithProviders, cleanup } from '../../../test/test-helpers.jsx'
import { PRDetailHeader } from './Header.jsx'

afterEach(cleanup)

it('shows net review size and both exclusions below the raw totals', () => {
  const files = ['src/a.js', 'dist/out.js', 'sub/Cargo.lock'].map(path => ({ path, additions: 60, deletions: 20 }))
  const view = renderWithProviders(<PRDetailHeader pr={{ ...pr, files, changedFiles: 3, additions: 180, deletions: 60 }} />)
  expect(view.lastFrame()).toContain('+180 -60 3 files')
  expect(view.lastFrame()).toContain('estimate 80 lines · 1 file · ~4 min · 1 generated · 1 lockfile')
})

it('marks a capped file list incomplete', () => {
  const view = renderWithProviders(<PRDetailHeader pr={{ ...pr, files: [{ path: 'x', additions: 2, deletions: 1 }] }} />)
  expect(view.lastFrame()).toContain('estimate incomplete')
})

const pr = {
  number: 142, title: 'feat(guidance): add closed-loop attitude controller', state: 'OPEN',
  author: { login: 'maria-lopez' }, updatedAt: new Date(Date.now() - 2 * 3600e3).toISOString(),
  baseRefName: 'main', headRefName: 'feat/attitude-ctrl', additions: 19, deletions: 2, changedFiles: 2,
}

describe('PR detail header at a 50-column terminal (#464)', () => {
  it('keeps the author/branch/diffstat line on one row instead of wrapping each field', () => {
    const view = renderWithProviders(<Box width={48}><PRDetailHeader pr={pr} /></Box>)
    const lines = view.lastFrame().split('\n')
    expect(lines.length, view.lastFrame()).toBeLessThanOrEqual(3)
    expect(view.lastFrame()).toContain('maria-lopez')
    expect(view.lastFrame()).toContain('feat/attitude-ctrl')
  })

  it('never draws wider than its box, even with a very long title', () => {
    const long = { ...pr, title: 'x'.repeat(200), headRefName: 'feature/' + 'y'.repeat(100) }
    const view = renderWithProviders(<Box width={40}><PRDetailHeader pr={long} /></Box>)
    for (const line of view.lastFrame().split('\n')) expect(line.length).toBeLessThanOrEqual(40)
    expect(view.lastFrame().split('\n').length).toBeLessThanOrEqual(3)
  })
})
