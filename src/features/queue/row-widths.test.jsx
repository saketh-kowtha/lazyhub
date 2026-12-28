import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, flush, renderWithProviders, waitForExpectation } from '../../test/test-helpers.jsx'
import { ReviewQueue, resetQueueSelection } from './view.jsx'
import { resetQueueMemory } from './useReviewQueue.js'
import { displayWidth } from '../../utils.js'
import { checkRollup, evidence, FETCHED_AT, PASS, queueResult } from './queue.fixtures.js'

vi.mock('ink', async () => ({
  ...await vi.importActual('ink'),
  useInput: (await import('../../test/input-bus.js')).mockUseInput(await import('react')),
}))

const PENDING = { __typename: 'CheckRun', status: 'IN_PROGRESS', conclusion: null }
const many = (n, ctx) => Array.from({ length: n }, () => ctx)
const NOW = Date.parse(FETCHED_AT) + 120_000

// #752: the CI count and the size cell must keep a gap at any count; no row may outgrow the pane.
const items = number => [
  evidence({ number, title: 'Retry sender', repository: { nameWithOwner: 'acme/platform' },
    commits: { nodes: [{ commit: { oid: 'a'.repeat(40), statusCheckRollup: checkRollup('PENDING', [...many(47, PASS), ...many(81, PENDING)]) } }] } }),
  evidence({ number: number + 1, title: 'All green', repository: { nameWithOwner: 'acme/web' },
    commits: { nodes: [{ commit: { oid: 'b'.repeat(40), statusCheckRollup: checkRollup('SUCCESS', many(1000, PASS)) } }] } }),
]

beforeEach(() => { vi.clearAllMocks(); resetQueueMemory(); resetQueueSelection() })
afterEach(cleanup)

describe('review queue rows at large numbers (#752)', () => {
  for (const width of [80, 120]) {
    for (const number of [9, 999, 80387, 1234567]) {
      it(`keeps cells apart and inside ${width} columns with PR #${number}`, async () => {
        const result = queueResult(items(number))
        const view = renderWithProviders(<ReviewQueue innerWidth={width} listHeight={24} queueOptions={{ fetcher: vi.fn(async () => result), now: () => NOW }} />, { columns: width })
        await waitForExpectation(() => expect(view.lastFrame()).toContain('Retry sender'))
        await flush(20)
        const rows = view.lastFrame().split('\n').filter(l => /Retry sender|All green/.test(l))
        expect(rows).toHaveLength(2)
        for (const row of rows) {
          expect(displayWidth(row), row).toBeLessThanOrEqual(width)
          // a CI count is never glued to the next cell
          expect(row, row).not.toMatch(/\d\/\d+[^\s\d]/)
        }
        if (width === 120) {
          expect(rows.find(r => r.includes("Retry"))).toMatch(/47\/128 +\S/)
          expect(rows.find(r => r.includes("green"))).toMatch(/1000\/1000 +\S/)
        }
      })
    }
  }
})
