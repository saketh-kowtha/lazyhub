import React from 'react'
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup } from 'ink-testing-library'
import { renderWithProviders } from '../../test/test-helpers.jsx'
import { PRRow, prRowColumns, prRowFixedCols } from './list-row.jsx'
import { planRow } from '../../ui/row-layout.js'
import { resolveTheme } from '../../theme.js'
import { displayWidth } from '../../utils.js'

afterEach(cleanup)
const t = resolveTheme('github-dark')
// eslint-disable-next-line no-control-regex
const plain = s => s.replace(/\u001b\[[0-9;]*m/g, '')

const base = { state: 'OPEN', author: { login: 'alice' }, updatedAt: new Date(Date.now() - 3600_000).toISOString() }
const prWith = (number, checkSummary) => ({ ...base, number, title: 'SCAL-1234 a title that is long enough to be cut', checkSummary })

// #752: the number and CI columns follow their content; the title takes what is left.
describe('PR rows at large numbers (#752)', () => {
  for (const width of [80, 120]) {
    for (const number of [9, 999, 80387, 1234567]) {
      for (const ci of [{ total: 128, failing: 0, pending: 81 }, { total: 1000, failing: 0, pending: 1000 }, { total: 1000, failing: 1000, pending: 0 }, undefined]) {
        it(`#${number} ci ${ci ? `${ci.failing || ci.pending}/${ci.total}` : 'none'} at ${width} columns: cells apart, row inside the pane`, () => {
          const prs = [prWith(number, ci), prWith(1, { total: 3, failing: 0, pending: 0 })]
          const cols = prRowColumns(prs)
          const titleWidth = planRow(width, { fixed: prRowFixedCols(cols) }).titleWidth
          const frame = plain(renderWithProviders(<PRRow pr={prs[0]} isSelected={false} t={t} titleWidth={titleWidth} {...cols} />, { columns: width }).lastFrame())
          expect(frame.split('\n')).toHaveLength(1)
          expect(displayWidth(frame), frame).toBeLessThanOrEqual(width)
          // the number is followed by a space, then the title; the CI count is followed by a space
          expect(frame, frame).toMatch(new RegExp(`#${number} +SCAL`))
          expect(frame, frame).not.toMatch(/\d\/\d+[^\d\s]/)
        })
      }
    }
  }

  it('a 9-digit-plus number is cut, still with a gap, and the row stays inside the pane', () => {
    const prs = [prWith(123456789012, undefined)]
    const cols = prRowColumns(prs)
    const frame = plain(renderWithProviders(<PRRow pr={prs[0]} isSelected={false} t={t} titleWidth={planRow(80, { fixed: prRowFixedCols(cols) }).titleWidth} {...cols} />).lastFrame())
    expect(displayWidth(frame)).toBeLessThanOrEqual(80)
    expect(frame).toMatch(/#\d+… +SCAL/)
  })

  it('the number column grows with the widest visible number and the title shrinks by the same amount', () => {
    const small = prRowColumns([prWith(999)])
    const large = prRowColumns([prWith(999), prWith(80387)])
    expect(large.numCol).toBeGreaterThanOrEqual(small.numCol)
    expect(planRow(100, { fixed: prRowFixedCols(large) }).titleWidth).toBe(planRow(100, { fixed: prRowFixedCols(small) }).titleWidth - (large.numCol - small.numCol))
  })

  it('rows with the same columns have the same width however long the CI count', () => {
    const prs = [prWith(5, { total: 4, failing: 0, pending: 0 }), prWith(5, { total: 1000, failing: 0, pending: 999 }), prWith(5, undefined)]
    const cols = prRowColumns(prs)
    const widths = prs.map(pr => displayWidth(plain(renderWithProviders(<PRRow pr={pr} isSelected={false} t={t} titleWidth={30} {...cols} />).lastFrame())))
    expect(new Set(widths).size, widths.join(',')).toBe(1)
  })
})
