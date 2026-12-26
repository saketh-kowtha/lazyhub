/**
 * Checks mode in the PR detail: j pressed while a refetch has left no checks must not push the
 * check cursor before the first check, or no check is selected once they come back.
 */
import React, { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PRDetail } from './detail.jsx'
import { useGh } from '../../hooks/useGh.js'
import { getPR, getRepoInfo, getPRChecks, getBranchProtection } from '../../executor.js'
import { firstActionKey } from '../../config/actions.js'
import { sendInput } from '../../test/input-bus.js'
import { cleanup, flush, renderWithProviders, waitForExpectation } from '../../test/test-helpers.jsx'

vi.mock('ink', async () => {
  const React = await import('react')
  return { ...await vi.importActual('ink'), useInput: (await import('../../test/input-bus.js')).mockUseInput(React) }
})
vi.mock('../../hooks/useGh.js', () => ({ useGh: vi.fn() }))

const pr = {
  number: 42, title: 'Stabilize parser', body: 'Body', state: 'OPEN', isDraft: false,
  mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN', baseRefName: 'main', headRefName: 'feat',
  headRefOid: 'a'.repeat(40), files: [], labels: [], assignees: [], reviews: [], reviewRequests: [],
  statusCheckRollup: [], author: { login: 'alice' }, autoMergeRequest: null, url: 'https://x/42',
}
const CHECKS = [
  { name: 'build', conclusion: 'SUCCESS', appName: 'App-one' },
  { name: 'lint', conclusion: 'SUCCESS', appName: 'App-two' },
]
let checks
const result = (data) => ({ data, loading: false, error: null, refetch: vi.fn(), mutate: vi.fn() })

beforeEach(() => {
  checks = CHECKS
  useGh.mockImplementation((fn) => {
    if (fn === getPR) return result(pr)
    if (fn === getRepoInfo) return result({ viewerPermission: 'WRITE' })
    if (fn === getPRChecks) return result(checks)
    if (fn === getBranchProtection) return result(null)
    return result(null)
  })
})
afterEach(() => { cleanup(); vi.clearAllMocks() })

describe('PR detail checks mode', () => {
  it('keeps the first check selected when j is pressed while a refetch has no checks', async () => {
    let rerender
    function Harness() {
      const [, setN] = React.useState(0)
      rerender = () => setN(n => n + 1)
      return <PRDetail prNumber={42} repo="o/r" onBack={() => {}} />
    }
    const view = renderWithProviders(<Harness />)
    await waitForExpectation(() => expect(view.lastFrame()).toContain('Stabilize parser'))
    await flush(20)
    await sendInput(firstActionKey('pr.checks'))
    await waitForExpectation(() => expect(view.lastFrame()).toContain('App-one'))
    // A refetch (the head moved) returns no checks yet.
    checks = []
    await act(async () => { rerender() })
    await waitForExpectation(() => expect(view.lastFrame()).not.toContain('build'))
    await sendInput('j')
    await flush(5)
    checks = CHECKS
    await act(async () => { rerender() })
    await waitForExpectation(() => expect(view.lastFrame()).toContain('build'))
    await flush(20)
    expect(view.lastFrame()).toContain('App-one')
  })
})
