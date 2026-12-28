import React from 'react'
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup } from 'ink-testing-library'
import { renderWithProviders } from '../../test/test-helpers.jsx'
import { IssueRow, issueNumberCols } from './list-row.jsx'
import { resolveTheme } from '../../theme.js'
import { displayWidth } from '../../utils.js'

afterEach(cleanup)
const t = resolveTheme('github-dark')
// eslint-disable-next-line no-control-regex
const plain = s => s.replace(/\u001b\[[0-9;]*m/g, '')

// #752: the same fixed-width assumption lived in the issue row's number cell.
describe('issue rows at large numbers (#752)', () => {
  for (const width of [80, 120]) {
    for (const number of [9, 999, 80387, 1234567]) {
      it(`#${number} at ${width} columns keeps a gap before the title and stays inside the pane`, () => {
        const issue = { number, title: 'SCAL-1 a long enough issue title', state: 'OPEN', labels: [], author: { login: 'alice' }, updatedAt: new Date(Date.now() - 3600_000).toISOString() }
        const frame = plain(renderWithProviders(<IssueRow issue={issue} isSelected={false} t={t} width={width} numCols={issueNumberCols([issue])} />, { columns: width }).lastFrame())
        expect(displayWidth(frame), frame).toBeLessThanOrEqual(width)
        expect(frame, frame).toMatch(new RegExp(`#${number} +SCAL`))
      })
    }
  }
})
