import React from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup } from 'ink-testing-library'
import { logger } from '../../utils-core.js'
import { execa } from 'execa'
import { renderWithProviders, waitForInputReady, waitForExpectation } from '../../test/test-helpers.jsx'
import { useGh } from '../../hooks/useGh.js'
import { listBranches, listPRs, listOpenPRBranches } from '../../executor.js'
import { clearLocalCheckoutCache } from '../../services/git.js'
import { BranchList } from './index.jsx'

vi.mock('execa', () => ({ execa: vi.fn() }))
vi.mock('../../hooks/useGh.js', () => ({ useGh: vi.fn() }))

afterEach(cleanup)

// Stable references, like the real useGh: a new array every render would look like a refetch.
const BRANCHES = [{ name: 'main' }, { name: 'dev' }]
const NO_PRS = []
const refetch = vi.fn()
let head
beforeEach(() => {
  vi.clearAllMocks()
  clearLocalCheckoutCache()
  head = 'main'
  useGh.mockImplementation(fn => ({
    data: fn === listBranches ? BRANCHES : NO_PRS,
    loading: false, refetch,
  }))
  execa.mockImplementation(async (_cmd, args) => {
    if (args[0] === 'remote') return { exitCode: 0, stdout: 'origin\thttps://github.com/o/r.git (fetch)' }
    if (args[0] === 'checkout') head = args[1]
    return { exitCode: 0, stdout: head }
  })
})

it('moves the current-branch marker after a checkout', async () => {
  const view = renderWithProviders(<BranchList repo="o/r" listHeight={10} />)
  await waitForInputReady(view)
  await waitForExpectation(() => expect(view.lastFrame()).toMatch(/► main/))
  view.stdin.write('j')
  await waitForExpectation(() => expect(view.lastFrame()).toMatch(/▎ dev/))
  await waitForInputReady(view)
  view.stdin.write('\r')
  await waitForExpectation(() => expect(view.lastFrame()).toContain('Checkout branch "dev"'))
  await waitForInputReady(view)
  view.stdin.write('y')
  await waitForExpectation(() => expect(view.lastFrame()).toContain('✓ Checked out dev'))
  await waitForExpectation(() => expect(view.lastFrame()).toMatch(/► dev/))
  expect(view.lastFrame()).not.toMatch(/► main/)
})

it('shows the failure and a retry hint instead of "No branches found" when the fetch fails', async () => {
  const err = Object.assign(new Error('gh: HTTP 401: Bad credentials'), { stderr: 'HTTP 401: Bad credentials' })
  useGh.mockImplementation(() => ({ data: null, loading: false, error: err, refetch: vi.fn() }))
  const view = renderWithProviders(<BranchList repo="o/r" listHeight={10} />)
  await waitForExpectation(() => expect(view.lastFrame()).toMatch(/retry/i))
  expect(view.lastFrame()).not.toContain('No branches found')
})

it('keeps a valid selection when a refetch returns fewer branches', async () => {
  useGh.mockImplementation(fn => {
    const [data, setData] = React.useState(fn === listBranches ? [{ name: 'main' }, { name: 'dev' }] : [])
    return { data, loading: false, refetch: () => setData(fn === listBranches ? [{ name: 'main' }] : []) }
  })
  const view = renderWithProviders(<BranchList repo="o/r" listHeight={10} />)
  await waitForInputReady(view)
  view.stdin.write('G')
  await waitForExpectation(() => expect(view.lastFrame()).toMatch(/▎ dev/))
  await waitForInputReady(view)
  view.stdin.write('r')
  await waitForExpectation(() => expect(view.lastFrame()).not.toContain('dev'))
  await waitForExpectation(() => expect(view.lastFrame()).toMatch(/▎ (► )?main/))
})

it('does not run local git when the launch directory is not a clone of the viewed repo (#471)', async () => {
  execa.mockImplementation(async (_cmd, args) => {
    if (args[0] === 'remote') return { exitCode: 0, stdout: 'origin\tgit@github.com:someone/else.git (fetch)' }
    return { exitCode: 0, stdout: 'main' }
  })
  const view = renderWithProviders(<BranchList repo="o/r" listHeight={10} />)
  await waitForInputReady(view)
  await waitForExpectation(() => expect(execa).toHaveBeenCalledWith('git', ['remote', '-v'], expect.anything()))
  await new Promise(r => setTimeout(r, 30))
  await waitForInputReady(view)
  view.stdin.write('\r')
  await waitForExpectation(() => expect(view.lastFrame()).toContain('No local checkout of o/r'))
  expect(view.lastFrame()).not.toContain('Checkout branch')
  expect(execa.mock.calls.filter(([, args]) => args[0] !== 'remote')).toEqual([])
})

it('runs local commands only in the matching checkout (#471)', async () => {
  const view = renderWithProviders(<BranchList repo="o/r" listHeight={10} />)
  await waitForInputReady(view)
  await waitForExpectation(() => expect(view.lastFrame()).toMatch(/► main/))
  for (const [cmd, , opts] of execa.mock.calls) {
    expect(cmd).toBe('git')
    expect(opts.cwd).toBe(process.cwd())
  }
})

it('pushes to the remote that points at the viewed repo, not a hardcoded origin (#471)', async () => {
  execa.mockImplementation(async (_cmd, args) => {
    if (args[0] === 'remote') return { exitCode: 0, stdout: 'origin\tgit@github.com:me/r.git (fetch)\nupstream\tgit@github.com:o/r.git (fetch)' }
    return { exitCode: 0, stdout: 'main' }
  })
  const view = renderWithProviders(<BranchList repo="o/r" listHeight={10} />)
  await waitForInputReady(view)
  await waitForExpectation(() => expect(view.lastFrame()).toMatch(/► main/))
  await waitForInputReady(view)
  view.stdin.write('p')
  await waitForExpectation(() => expect(execa).toHaveBeenCalledWith('git', ['push', 'upstream', 'HEAD'], expect.anything()))
  expect(execa).not.toHaveBeenCalledWith('git', ['push', 'origin', 'HEAD'], expect.anything())
})

it('shows a pending status while a push runs and ignores a second push (#453)', async () => {
  let release
  execa.mockImplementation(async (_cmd, args) => {
    if (args[0] === 'remote') return { exitCode: 0, stdout: 'origin\thttps://github.com/o/r.git (fetch)' }
    if (args[0] === 'push') return new Promise(r => { release = r })
    return { exitCode: 0, stdout: 'main' }
  })
  const view = renderWithProviders(<BranchList repo="o/r" listHeight={10} />)
  await waitForInputReady(view)
  await waitForExpectation(() => expect(view.lastFrame()).toMatch(/► main/))
  await waitForInputReady(view)
  view.stdin.write('p')
  await waitForExpectation(() => expect(view.lastFrame()).toContain('Pushing…'))
  await waitForInputReady(view)
  view.stdin.write('p')
  await waitForExpectation(() => expect(view.lastFrame()).toContain('still in progress'))
  expect(execa.mock.calls.filter(([, args]) => args[0] === 'push')).toHaveLength(1)
  release({ exitCode: 0, stdout: '' })
  await waitForExpectation(() => expect(view.lastFrame()).toContain('Pushed'))
})

it('marks branches with an open PR from a slim head-branch query, not the full PR list (#456)', async () => {
  useGh.mockImplementation(fn => ({
    data: fn === listBranches ? [{ name: 'main' }, { name: 'dev' }]
      : fn === listOpenPRBranches ? { heads: ['dev'], truncated: false } : [],
    loading: false, refetch: vi.fn(),
  }))
  const view = renderWithProviders(<BranchList repo="o/r" listHeight={10} />)
  await waitForExpectation(() => expect(view.lastFrame()).toMatch(/dev.*PR/))
  expect(view.lastFrame()).not.toMatch(/main.*PR/)
  expect(useGh.mock.calls.map(([fn]) => fn)).not.toContain(listPRs)
})

it('logs and says so when the open-PR walk hit its ceiling, so markers may be incomplete (D16)', async () => {
  const warn = vi.spyOn(logger, 'warn').mockImplementation(() => {})
  useGh.mockImplementation(fn => ({
    data: fn === listBranches ? [{ name: 'main' }, { name: 'dev' }]
      : fn === listOpenPRBranches ? { heads: ['dev'], truncated: true } : [],
    loading: false, refetch: vi.fn(),
  }))
  const view = renderWithProviders(<BranchList repo="o/r" listHeight={10} />)
  await waitForExpectation(() => expect(view.lastFrame()).toContain('PR markers may be incomplete'))
  await waitForExpectation(() => expect(warn).toHaveBeenCalledWith(expect.stringContaining('may be incomplete')))
  warn.mockRestore()
})

// R9 (#487): no `if (dialog) return`. The new-branch box owns the keys: typed letters stay text, the
// list and refresh never see them, Esc closes the box (dialog.cancel), and the footer comes from the registry.
it('the new-branch box owns the keys and Esc closes it', async () => {
  const onPaneState = vi.fn()
  const view = renderWithProviders(<BranchList repo="o/r" listHeight={10} onPaneState={onPaneState} />)
  await waitForInputReady(view)
  await waitForExpectation(() => expect(view.lastFrame()).toMatch(/► main/))
  view.stdin.write('n')
  await waitForExpectation(() => expect(view.lastFrame()).toContain('Create new branch'))
  expect(view.lastFrame()).toContain('[Enter] create  [Esc] cancel')
  expect(onPaneState).toHaveBeenCalledWith({ dialogHint: 'new-branch' })
  await waitForInputReady(view)
  view.stdin.write('j')
  await waitForExpectation(() => expect(view.lastFrame()).toContain('j'))
  await waitForInputReady(view)
  view.stdin.write('r')
  await waitForExpectation(() => expect(view.lastFrame()).toContain('jr'))
  expect(refetch).not.toHaveBeenCalled()
  view.stdin.write('\u001b')
  await waitForExpectation(() => expect(view.lastFrame()).not.toContain('Create new branch'))
  expect(onPaneState).toHaveBeenLastCalledWith({ dialogHint: null })
  // The list is where it was (main selected) and keys reach it again.
  await waitForInputReady(view)
  view.stdin.write('j')
  await waitForExpectation(() => expect(view.lastFrame()).toMatch(/▎ dev/))
  // Reopened, the box starts empty.
  view.stdin.write('n')
  await waitForExpectation(() => expect(view.lastFrame()).toContain('Create new branch'))
  expect(view.lastFrame()).not.toContain('jr')
})
