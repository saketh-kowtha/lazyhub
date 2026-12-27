import React from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup } from 'ink-testing-library'
import { renderWithProviders, waitForInputReady, waitForExpectation } from '../../test/test-helpers.jsx'
import { useGh } from '../../hooks/useGh.js'
import { listPRsPage, checkoutBranch } from '../../executor.js'
import { firstActionKey } from '../../config/actions.js'
import { PRList } from './list.jsx'

vi.mock('../../hooks/useGh.js', () => ({ useGh: vi.fn() }))
vi.mock('../../executor.js', async (original) => ({ ...await original(), checkoutBranch: vi.fn() }))

afterEach(cleanup)
beforeEach(() => vi.clearAllMocks())

it('sanitizes the checkout branch in confirmation and success text while preserving the request', async () => {
  const pr = { number: 1, title: 'PR', state: 'OPEN', headRefName: 'safe&amp;branch' }
  useGh.mockImplementation(fn => ({ data: fn === listPRsPage ? { items: [pr], hasNextPage: false, endCursor: null, totalCount: 1 } : {}, loading: false, refetch: vi.fn() }))
  checkoutBranch.mockResolvedValue(undefined)
  const view = renderWithProviders(<PRList repo="o/r" listHeight={10} innerWidth={80} onSelectPR={() => {}} onOpenDiff={() => {}} />)
  await waitForInputReady(view)
  view.stdin.write(firstActionKey('pr.checkout', 'c'))
  await waitForExpectation(() => expect(view.lastFrame()).toContain('Checkout branch "safe&branch"'))
  await waitForInputReady(view)
  view.stdin.write('y')
  await waitForExpectation(() => expect(checkoutBranch).toHaveBeenCalledWith('o/r', 1))
  await waitForExpectation(() => expect(view.lastFrame()).toContain('✓ Checked out safe&branch'))
})

// R9 (#487): no `if (dialog) return`. The close confirm owns the keys through the focus stack.
it('the close confirm owns the keys: j and r reach neither the list nor the query, and the shell hears of the dialog', async () => {
  const pr = n => ({ number: n, title: `PR title ${n}`, state: 'OPEN', headRefName: `b${n}` })
  const refetch = vi.fn()
  const page = { items: [pr(1), pr(2)], hasNextPage: false, endCursor: null, totalCount: 2 }
  useGh.mockImplementation(fn => ({ data: fn === listPRsPage ? page : {}, loading: false, refetch }))
  const onPaneState = vi.fn()
  const view = renderWithProviders(<PRList repo="o/r" listHeight={10} innerWidth={80} onSelectPR={() => {}} onOpenDiff={() => {}} onPaneState={onPaneState} />)
  await waitForInputReady(view)
  view.stdin.write(firstActionKey('pr.close', 'X'))
  await waitForExpectation(() => expect(view.lastFrame()).toContain('Close PR #1'))
  expect(onPaneState).toHaveBeenCalledWith({ dialogHint: 'close-pr' })
  await waitForInputReady(view)
  view.stdin.write('j')
  await waitForInputReady(view)
  view.stdin.write('r')
  await waitForInputReady(view)
  expect(refetch).not.toHaveBeenCalled()
  expect(view.lastFrame()).toContain('Close PR #1')
  view.stdin.write('\u001b')
  await waitForExpectation(() => expect(view.lastFrame()).not.toContain('Close PR #'))
  expect(onPaneState).toHaveBeenLastCalledWith({ dialogHint: null })
  await waitForInputReady(view)
  view.stdin.write('j')
  await waitForInputReady(view)
  view.stdin.write(firstActionKey('pr.close', 'X'))
  await waitForExpectation(() => expect(view.lastFrame()).toContain('Close PR #2'))
})
