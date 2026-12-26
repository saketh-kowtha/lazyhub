import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { IssueList } from './list.jsx'
import { useGh } from '../../hooks/useGh.js'
import { listIssuesPage } from '../../executor.js'
import { loadState, saveState } from '../../config.js'
import { rememberedIssueFilter, rememberIssueFilter } from './remembered-filter.js'
import { sendInput } from '../../test/input-bus.js'
import { cleanup, flush, renderWithProviders } from '../../test/test-helpers.jsx'

vi.mock('ink', async () => {
  const React = await import('react')
  const actual = await vi.importActual('ink')
  return { ...actual, useInput: (await import('../../test/input-bus.js')).mockUseInput(React) }
})
vi.mock('../../hooks/useGh.js', () => ({ useGh: vi.fn() }))
vi.mock('../../executor.js', async () => ({
  ...(await vi.importActual('../../executor.js')),
  listIssuesPage: vi.fn(), getIssueRow: vi.fn(),
}))

const ROW = { number: 7, title: 'Broken link', state: 'OPEN', author: { login: 'a' }, labels: [], assignees: [], url: 'https://example.test/7', updatedAt: '2026-01-01T00:00:00Z' }
const gh = (data) => ({ data, loading: false, error: null, refetch: vi.fn(), isStale: false })
let seen = []

beforeEach(() => {
  seen = []
  saveState({ issueFilters: {} })
  useGh.mockImplementation((fn, args) => {
    if (fn !== listIssuesPage) return gh(null)
    seen.push(args[1].state)
    return gh({ items: [ROW], hasNextPage: false, endCursor: null, totalCount: 1 })
  })
})
afterEach(() => cleanup())

const mount = (repo = 'o/a') => renderWithProviders(<IssueList repo={repo} listHeight={10} innerWidth={80} onSelectIssue={() => {}} />)

describe('remembered issue list filter (#314)', () => {
  it('stores one state per repository and ignores unknown values', () => {
    rememberIssueFilter('o/a', 'closed')
    rememberIssueFilter('o/b', 'bogus')
    rememberIssueFilter(undefined, 'closed')
    expect(rememberedIssueFilter('o/a')).toBe('closed')
    expect(rememberedIssueFilter('o/b')).toBeNull()
    expect(loadState().issueFilters).toEqual({ 'o/a': 'closed' })
  })

  it('mounting alone writes nothing', async () => {
    mount()
    await flush(20)
    expect(loadState().issueFilters).toEqual({})
  })

  it('C in the list is remembered and the next mount of that repository opens on closed', async () => {
    const first = mount()
    await flush(20)
    expect(seen.at(-1)).toBe('open')
    await sendInput('C')
    await flush(20)
    expect(rememberedIssueFilter('o/a')).toBe('closed')
    first.unmount?.()
    cleanup()

    seen = []
    mount()
    await flush(20)
    expect(seen.at(-1)).toBe('closed')
    cleanup()

    // Another repository keeps the default.
    seen = []
    mount('o/other')
    await flush(20)
    expect(seen.at(-1)).toBe('open')
  })

  it('f cycles and remembers each step', async () => {
    mount()
    await flush(20)
    await sendInput('f')
    await flush(20)
    expect(rememberedIssueFilter('o/a')).toBe('closed')
    await sendInput('f')
    await flush(20)
    expect(rememberedIssueFilter('o/a')).toBe('open')
  })
})
