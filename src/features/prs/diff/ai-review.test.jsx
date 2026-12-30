// #900 T2: the AI review in the diff - loading line, Esc cancel, the error panel and "use X once",
// and the truncation notice. The AI layer is faked: no CLI or HTTP call is ever made.
import React, { useEffect } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useGh } from '../../../hooks/useGh.js'
import { getPR, getRepoInfo, getPRDiffStats, getPRDiff, listPRFilesPage, getPRFilePatch, listPRCommentsPage } from '../../../executor.js'
import { sendInput } from '../../../test/input-bus.js'
import { cleanup, renderWithProviders, waitForExpectation } from '../../../test/test-helpers.jsx'
import { diffFilesPage, fakeFilePatch } from '../../../test/diff-fixtures.js'
import { useDiffState, resetExplorerMemory } from './state.js'
import { DiffView } from './render.jsx'
import { getAICodeReview, listProviders, AIError } from '../../../ai/index.js'

vi.mock('ink', async () => ({
  ...await vi.importActual('ink'),
  useInput: (await import('../../../test/input-bus.js')).mockUseInput(await import('react')),
}))
vi.mock('../../../hooks/useGh.js', () => ({ useGh: vi.fn() }))
vi.mock('../../../executor.js', () => ({
  getPR: vi.fn(), getRepoInfo: vi.fn(), getPRDiffStats: vi.fn(), getPRDiff: vi.fn(), listPRFilesPage: vi.fn(), getPRFilePatch: vi.fn(),
  listPRCommentsPage: vi.fn(),
}))
vi.mock('../../../ai/index.js', async () => ({
  ...await vi.importActual('../../../ai/error.js'),
  getAICodeReview: vi.fn(),
  listProviders: vi.fn(),
}))

const DIFF = ['diff --git a/src/code.js b/src/code.js', '@@ -1 +1 @@', '-oldValue', '+newValue'].join('\n')
const STATUSES = [
  { id: 'claude-code', displayName: 'Claude Code', state: 'ready' },
  { id: 'codex', displayName: 'Codex', state: 'not logged in' },
  { id: 'gemini-cli', displayName: 'Gemini CLI', state: 'not installed' },
  { id: 'anthropic-api', displayName: 'Anthropic API', state: 'disabled' },
]
const RESULT = { summary: 'Looks fine.', suggestions: [], coverage: { truncated: false, shownChars: 10, totalChars: 10 } }

function Session({ onOpenSettings }) {
  const state = useDiffState({ repo: 'owner/repo', prNumber: 42, onBack: () => {}, onViewComments: () => {}, onOpenSettings })
  useEffect(() => {})
  return <DiffView prNumber={42} state={state} />
}

async function mount(props = {}) {
  const view = renderWithProviders(<Session {...props} />)
  await waitForExpectation(() => expect(view.lastFrame()).toContain('newValue'))
  return view
}

const unavailable = () => new AIError('Codex is not ready', {
  code: 'provider-unavailable', provider: 'codex', reason: 'unavailable: set CODEX_API_KEY',
  nextStep: 'Set CODEX_API_KEY, or set [ai.review].provider = "auto"',
  alternatives: [{ provider: 'claude-code', displayName: 'Claude Code' }],
})

beforeEach(() => {
  resetExplorerMemory()
  vi.clearAllMocks()
  getPRDiff.mockResolvedValue(DIFF)
  getPRFilePatch.mockImplementation(fakeFilePatch(DIFF))
  listProviders.mockResolvedValue(STATUSES)
  useGh.mockImplementation(fn => ({
    data: fn.name === 'listPRDiffFiles' ? diffFilesPage(DIFF)
      : fn === getPR ? { title: 'T', state: 'OPEN', headRefOid: 'a'.repeat(40) }
      : fn === getRepoInfo ? { viewerPermission: 'ADMIN' }
      : fn === getPRDiffStats ? { additions: 1, deletions: 1, changedFiles: 1 }
      : fn === listPRCommentsPage ? { comments: [], truncated: false } : null,
    loading: false, error: null, refetch: vi.fn(), mutate: vi.fn(),
  }))
})
afterEach(cleanup)

describe('loading and cancel', () => {
  it('shows the provider and the elapsed seconds, and no longer says Claude', async () => {
    getAICodeReview.mockImplementation(({ onProvider }) => { onProvider({ id: 'codex', displayName: 'Codex' }); return new Promise(() => {}) })
    const view = await mount()
    await sendInput('A')
    await waitForExpectation(() => expect(view.lastFrame()).toMatch(/Reviewing with Codex · \d+s · Esc cancel/))
    expect(view.lastFrame()).not.toContain('Analyzing diff with Claude')
  })

  it('Esc aborts the call, closes the panel and flashes "Review cancelled"', async () => {
    let signal
    getAICodeReview.mockImplementation(opts => {
      signal = opts.signal
      opts.onProvider({ id: 'codex', displayName: 'Codex' })
      return new Promise((_, reject) => opts.signal.addEventListener('abort', () => reject(new AIError('Review cancelled', { code: 'cancelled' }))))
    })
    const view = await mount()
    await sendInput('A')
    await waitForExpectation(() => expect(view.lastFrame()).toContain('Reviewing with Codex'))
    expect(signal.aborted).toBe(false)
    await sendInput('', { escape: true })
    await waitForExpectation(() => expect(view.lastFrame()).toContain('Review cancelled'))
    expect(signal.aborted).toBe(true)
    expect(view.lastFrame()).not.toContain('Reviewing with')
    expect(view.lastFrame()).not.toContain('AI review failed')
  })
})

describe('error panel', () => {
  it('stays until Esc and shows provider, reason, next step, every provider state and the keys', async () => {
    getAICodeReview.mockRejectedValue(unavailable())
    const view = await mount()
    await sendInput('A')
    await waitForExpectation(() => expect(view.lastFrame()).toContain('Codex is not ready'))
    const frame = view.lastFrame()
    expect(frame).toContain('Reason: unavailable: set CODEX_API_KEY')
    expect(frame).toContain('Next: Set CODEX_API_KEY')
    for (const s of STATUSES) expect(frame).toMatch(new RegExp(`${s.displayName}\\s+${s.state}`))
    expect(frame).toContain('1 use Claude Code once')
    expect(frame).toContain(', settings ([ai.review])')
    await new Promise(r => setTimeout(r, 120))
    await sendInput('j')                                  // other keys do not dismiss it or move the diff
    expect(view.lastFrame()).toContain('Codex is not ready')
    await sendInput('', { escape: true })
    await waitForExpectation(() => expect(view.lastFrame()).not.toContain('Codex is not ready'))
  })

  it('`1` runs the review once with that provider; it passes only useProvider and shows the result', async () => {
    getAICodeReview.mockRejectedValueOnce(unavailable())
    getAICodeReview.mockImplementationOnce(async ({ onProvider }) => { onProvider({ id: 'claude-code', displayName: 'Claude Code' }); return RESULT })
    const view = await mount()
    await sendInput('A')
    await waitForExpectation(() => expect(view.lastFrame()).toContain('1 use Claude Code once'))
    await sendInput('1')
    await waitForExpectation(() => expect(view.lastFrame()).toContain('Looks fine.'))
    expect(getAICodeReview).toHaveBeenCalledTimes(2)
    expect(getAICodeReview.mock.calls[0][0].useProvider).toBeUndefined()
    expect(getAICodeReview.mock.calls[1][0].useProvider).toBe('claude-code')
    expect(view.lastFrame()).toContain('AI Review · Claude Code')
    expect(view.lastFrame()).not.toContain('Codex is not ready')
  })

  it('`,` closes the panel and opens settings', async () => {
    getAICodeReview.mockRejectedValue(unavailable())
    const onOpenSettings = vi.fn()
    const view = await mount({ onOpenSettings })
    await sendInput('A')
    await waitForExpectation(() => expect(view.lastFrame()).toContain('Codex is not ready'))
    await sendInput(',')
    expect(onOpenSettings).toHaveBeenCalledTimes(1)
    await waitForExpectation(() => expect(view.lastFrame()).not.toContain('Codex is not ready'))
  })

  it('a non-provider failure still gets a panel, with a plain title and the fixed message', async () => {
    getAICodeReview.mockRejectedValue(new AIError('Codex CLI timed out', { code: 'timeout', provider: 'codex' }))
    const view = await mount()
    await sendInput('A')
    await waitForExpectation(() => expect(view.lastFrame()).toContain('The review timed out'))
    expect(view.lastFrame()).toContain('Codex CLI timed out')
    expect(view.lastFrame()).toContain('Esc close')
  })
})

describe('coverage notice', () => {
  it('the result header says how much of the diff was reviewed when it was cut', async () => {
    getAICodeReview.mockResolvedValue({ ...RESULT, coverage: { truncated: true, shownChars: 16000, totalChars: 48213 } })
    const view = await mount()
    await sendInput('A')
    await waitForExpectation(() => expect(view.lastFrame()).toContain('Reviewed 16,000 of 48,213 characters (diff too large)'))
  })

  it('has no notice when nothing was cut', async () => {
    getAICodeReview.mockResolvedValue(RESULT)
    const view = await mount()
    await sendInput('A')
    await waitForExpectation(() => expect(view.lastFrame()).toContain('Looks fine.'))
    expect(view.lastFrame()).not.toContain('Reviewed ')
  })
})
