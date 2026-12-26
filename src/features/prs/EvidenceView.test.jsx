import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, flush, renderWithProviders, waitForExpectation } from '../../test/test-helpers.jsx'
import { sendInput } from '../../test/input-bus.js'
import { loadEvidenceDetail, returnTarget } from '../../executor.js'
import { EvidenceView, footerHint } from './EvidenceView.jsx'

vi.mock('ink', async () => ({
  ...await vi.importActual('ink'),
  useInput: (await import('../../test/input-bus.js')).mockUseInput(await import('react')),
}))
vi.mock('../../executor.js', async () => ({ ...await vi.importActual('../../executor.js'), loadEvidenceDetail: vi.fn() }))

const ESC = String.fromCharCode(27)
const BEL = String.fromCharCode(7)
const frame = v => v.lastFrame() ?? ''

beforeEach(() => { vi.clearAllMocks() })
afterEach(cleanup)

const fact = (value, source = 'github.graphql.x') => ({ value, source, fetched_at: '2026-11-09T12:00:00.000Z' })
const unknownChecks = { state: 'unknown', total: 'unknown', passed: 'unknown', failed: 'unknown', pending: 'unknown', truncated: false }

function detail(over = {}) {
  const required = fact({ required: 2, passing: 1, failing: 1, pending: 0, total: 3, truncated: false, head: 'head2aaaa', names: ['lint', 'test'] }, 'github.graphql.isRequired')
  return {
    schema_version: 1,
    record: {
      identity: { host: 'github.com', repo: 'o/r', number: 5, url: null, account: 'octocat' },
      context: { head: fact('head2aaaa'), base: fact('main') },
      facts: {
        state: fact('OPEN'), is_draft: fact(false), mergeable: fact('MERGEABLE'), review_decision: fact('APPROVED'),
        checks: fact({ ...unknownChecks, state: 'FAILURE', total: 3, passed: 2, failed: 1, pending: 0 }),
        reviews: fact({ approvals: 1, staleApprovals: 1, changesRequested: 0, mine: 'NONE', truncated: false }),
        review_requests: fact({ via: 'direct', teams: [], truncated: false }),
        unresolved_threads: fact({ unresolved: 1, total: 1, truncated: false }),
        required_checks: required,
      },
      attention: [{ code: 'ci_failing', fact: 'checks', value: {}, source: 'github.graphql' }],
      actor: { login: 'dev-agent', github_type: 'Bot', source: 's', attribution: 'unverified' },
      untrusted: { title: 'Retry in sender', title_truncated: false, body: 'Adds retry', body_truncated: false, threads: [] },
      fetched_at: new Date().toISOString(),
    },
    files: fact({ items: [{ path: 'src/a.js', additions: 3, deletions: 1, change_type: 'MODIFIED', kind: 'source' }], total: 1, returned: 1, truncated: false, head: 'head2aaaa' }, 'github.graphql.files'),
    required_checks: required,
    head: { state: 'current', inspected: 'head2aaaa', current: 'head2aaaa' },
    base: { state: 'current', inspected: 'main', current: 'main' },
    errors: [],
    fetched_at: new Date().toISOString(),
    ...over,
  }
}

const pr = { number: 5, title: 'T' }

describe('EvidenceView', () => {
  it('shows facts with their values, labels the read-only boundary, and loads once for the repo and number', async () => {
    loadEvidenceDetail.mockResolvedValue(detail())
    const view = renderWithProviders(<EvidenceView pr={pr} repo="o/r" onClose={() => {}} />)
    await waitForExpectation(() => expect(frame(view)).toContain('2 Commits'))
    const f = frame(view)
    expect(f).toContain('o/r#5')
    expect(f).toContain('read-only')
    expect(f).toContain('head2aa on main')
    expect(f).toContain('does not approve, merge or authorize')
    expect(f).toContain('No AI was used')
    expect(loadEvidenceDetail).toHaveBeenCalledTimes(1)
    expect(loadEvidenceDetail.mock.calls[0][0]).toBe('o/r')
    expect(loadEvidenceDetail.mock.calls[0][1]).toBe(5)
  })

  it('keeps the first row selected when j is pressed while the evidence is still being read', async () => {
    let resolve
    loadEvidenceDetail.mockReturnValue(new Promise(r => { resolve = r }))
    const view = renderWithProviders(<EvidenceView pr={pr} repo="o/r" onClose={() => {}} />)
    await waitForExpectation(() => expect(frame(view)).toContain('Reading the review evidence'))
    sendInput('j')
    await flush(5)
    resolve(detail())
    await waitForExpectation(() => expect(frame(view)).toContain('2 Commits'))
    await flush(20)
    // No rows yet must not push the cursor before the first row (no row selected, no source line).
    expect(frame(view)).toMatch(/>\s+✗\s+ci_failing/)
    expect(frame(view)).toContain('source github.graphql')
  })

  it('shows the source and read time of the selected row', async () => {
    loadEvidenceDetail.mockResolvedValue(detail())
    const view = renderWithProviders(<EvidenceView pr={pr} repo="o/r" onClose={() => {}} />)
    await waitForExpectation(() => expect(frame(view)).toContain('2 Commits'))
    await flush(20)
    // The first row is selected at once (the cursor never rests on a heading).
    expect(frame(view)).toMatch(/>\s+✗\s+ci_failing/)
    expect(frame(view)).toContain('source github.graphql')
    // 2 jumps to Commits (GitHub's tab order, #127): its first row is the head, with its own source.
    await sendInput('2')
    await flush(20)
    expect(frame(view)).toMatch(/>\s+head\s/)
    expect(frame(view)).toContain('read 2026-11-09')
  })

  it('shows a failed part as unknown with the reason, never as a passing value', async () => {
    const d = detail({ required_checks: fact('unknown', 'unavailable:required_checks'), errors: [{ part: 'required_checks', message: 'API rate limit exceeded' }] })
    loadEvidenceDetail.mockResolvedValue(d)
    const view = renderWithProviders(<EvidenceView pr={pr} repo="o/r" onClose={() => {}} />)
    await waitForExpectation(() => expect(frame(view)).toContain('2 Commits'))
    await flush(20)
    await sendInput('3')
    await waitForExpectation(() => expect(frame(view)).toContain('unknown (API rate limit exceeded)'))
    expect(frame(view)).toMatch(/◐\s+required\s+unknown \(API rate limit exceeded\)/)
  })

  it('warns when a refresh finds the head changed since the view opened', async () => {
    loadEvidenceDetail.mockResolvedValueOnce(detail())
    const view = renderWithProviders(<EvidenceView pr={pr} repo="o/r" onClose={() => {}} />)
    await waitForExpectation(() => expect(frame(view)).toContain('2 Commits'))
    expect(frame(view)).not.toContain('head changed')
    const moved = detail({ head: { state: 'stale', inspected: 'head1aaaa', current: 'head2aaaa' } })
    loadEvidenceDetail.mockResolvedValueOnce(moved)
    await flush(20)
    await sendInput('r')
    await waitForExpectation(() => expect(frame(view)).toContain('head changed since you opened this'))
    expect(loadEvidenceDetail).toHaveBeenCalledTimes(2)
    expect(loadEvidenceDetail.mock.calls[1][2]).toMatchObject({ force: true, inspectedHead: 'head2aaaa', inspectedBase: 'main' })
  })

  it('Esc closes when there is no return target', async () => {
    loadEvidenceDetail.mockResolvedValue(detail())
    const onClose = vi.fn()
    const view = renderWithProviders(<EvidenceView pr={pr} repo="o/r" onClose={onClose} />)
    await waitForExpectation(() => expect(frame(view)).toContain('2 Commits'))
    await flush(20)
    await sendInput('', { escape: true })
    await flush(20)
    expect(onClose).toHaveBeenCalled()
    expect(frame(view)).toContain('Esc close')
  })

  it('Esc hands the return target back so a queue can restore position and filter', async () => {
    loadEvidenceDetail.mockResolvedValue(detail())
    const onClose = vi.fn(); const onReturn = vi.fn()
    const target = returnTarget({ view: 'queue', position: 4, filter: 'ci_failing', key: 'o/r#5' })
    const view = renderWithProviders(<EvidenceView pr={pr} repo="o/r" onClose={onClose} returnTo={target} onReturn={onReturn} />)
    await waitForExpectation(() => expect(frame(view)).toContain('2 Commits'))
    await flush(20)
    expect(frame(view)).toContain('Esc back to queue')
    await sendInput('', { escape: true })
    await flush(20)
    expect(onReturn).toHaveBeenCalledWith(target)
    expect(onClose).not.toHaveBeenCalled()
  })

  it('opens the diff with d, and sends no write to GitHub', async () => {
    loadEvidenceDetail.mockResolvedValue(detail())
    const onOpenDiff = vi.fn()
    const view = renderWithProviders(<EvidenceView pr={pr} repo="o/r" onClose={() => {}} onOpenDiff={onOpenDiff} />)
    await waitForExpectation(() => expect(frame(view)).toContain('2 Commits'))
    await flush(20)
    await sendInput('d')
    await flush(20)
    // The diff is handed what was read here, so it can show the evidence beside the patch.
    expect(onOpenDiff).toHaveBeenCalledWith(pr, { detail: expect.objectContaining({ head: expect.any(Object) }), inspectedHead: 'head2aaaa' })
    for (const key of ['a', 'm', 'x', 'X']) await sendInput(key)
    await flush(20)
    expect(loadEvidenceDetail).toHaveBeenCalledTimes(1)
  })

  it('shows a failure notice, not stale facts, when the record cannot be read', async () => {
    loadEvidenceDetail.mockRejectedValue(new Error('network down'))
    const view = renderWithProviders(<EvidenceView pr={pr} repo="o/r" onClose={() => {}} />)
    await waitForExpectation(() => expect(frame(view)).not.toContain('Reading the review evidence'))
    expect(frame(view)).not.toContain('2 Commits')
  })

  it('draws no control, escape or bidi character from GitHub text', async () => {
    const evil = `${ESC}]0;pwn${BEL}${ESC}[31m${String.fromCharCode(0x202e, 0x200b)}`
    const d = detail()
    d.record.untrusted = { title: `Title${evil}`, title_truncated: false, body: `Body${evil}`, body_truncated: false, threads: [{ path: `src/a${evil}.js`, author: `jin${evil}`, excerpt: `ok${evil}`, truncated: false }] }
    d.record.actor.login = `dev${evil}`
    d.files.value.items[0].path = `src/x${evil}.js`
    loadEvidenceDetail.mockResolvedValue(d)
    const view = renderWithProviders(<EvidenceView pr={pr} repo={`o/r`} onClose={() => {}} />)
    await waitForExpectation(() => expect(frame(view)).toContain('2 Commits'))
    await flush(20)
    for (let i = 0; i < 40; i++) await sendInput('j')
    await flush(20)
    const bad = new RegExp('[\\u0000-\\u0008\\u000b-\\u001f\\u007f-\\u009f\\u200b-\\u200f\\u202a-\\u202e\\u2066-\\u2069]')
    expect(bad.test(frame(view).replace(new RegExp(`${ESC}\\[[0-9;]*m`, 'g'), ''))).toBe(false)
  })
  it('explains the selected row in plain words, and the explanation follows the cursor', async () => {
    loadEvidenceDetail.mockResolvedValue(detail())
    const view = renderWithProviders(<EvidenceView pr={pr} repo="o/r" onClose={() => {}} />)
    await waitForExpectation(() => expect(frame(view)).toContain('2 Commits'))
    await flush(20)
    expect(frame(view)).toMatch(/>\s+✗\s+ci_failing/)
    expect(frame(view)).toContain('why: At least one check on the head commit failed')
    // ci_failing -> decision: the heading between them is skipped
    await sendInput('j')
    await flush(20)
    expect(frame(view)).toMatch(/>\s+✓\s+decision/)
    expect(frame(view)).toContain('why: GitHub\'s overall review state')
    await sendInput('2')
    await flush(20)
    expect(frame(view)).toContain('why: The newest commit on the PR branch')
  })

  it('says loudly when the reading is older than a minute, with its age', async () => {
    const d = detail()
    d.record.fetched_at = new Date(Date.now() - 3 * 60_000).toISOString()
    loadEvidenceDetail.mockResolvedValue(d)
    const view = renderWithProviders(<EvidenceView pr={pr} repo="o/r" onClose={() => {}} />)
    await waitForExpectation(() => expect(frame(view)).toContain('2 Commits'))
    expect(frame(view)).toContain('Read 3m ago, older than a minute')
    await flush(20)
    await sendInput('2')
    await waitForExpectation(() => expect(frame(view)).toMatch(/read\s+3m ago, STALE/))
  })

  it('1-4 jump to the GitHub-named sections; a retargeted base is a banner and a Commits row', async () => {
    loadEvidenceDetail.mockResolvedValueOnce(detail())
    const view = renderWithProviders(<EvidenceView pr={pr} repo="o/r" onClose={() => {}} />)
    await waitForExpectation(() => expect(frame(view)).toContain('1 Conversation'))
    await flush(20)
    expect(frame(view)).toContain('inspected head2aa')
    expect(frame(view)).toMatch(/\[1-4\] section/)
    for (const [key, row] of [['4', /> {3}\s*changed\s/], ['3', />\s+✗\s+rollup/], ['1', />\s+✓\s+decision/], ['2', />\s+head\s/]]) {
      await sendInput(key)
      await waitForExpectation(() => expect(frame(view)).toMatch(row))
    }
    // The base read first is the baseline for every refresh.
    expect(loadEvidenceDetail.mock.calls[0][2]).toMatchObject({ inspectedBase: null })
    loadEvidenceDetail.mockResolvedValueOnce(detail({ base: { state: 'stale', inspected: 'main', current: 'release' } }))
    await sendInput('r')
    await waitForExpectation(() => expect(frame(view)).toContain('The base changed since you opened this (main -> release)'))
    expect(loadEvidenceDetail.mock.calls[1][2]).toMatchObject({ force: true, inspectedHead: 'head2aaaa', inspectedBase: 'main' })
  })

  it('a failed refresh keeps the earlier reading on screen, says so, and keeps the inspected head', async () => {
    loadEvidenceDetail.mockResolvedValueOnce(detail())
    const view = renderWithProviders(<EvidenceView pr={pr} repo="o/r" onClose={() => {}} />)
    await waitForExpectation(() => expect(frame(view)).toContain('2 Commits'))
    await flush(20)
    loadEvidenceDetail.mockRejectedValueOnce(new Error('network down'))
    await sendInput('r')
    await waitForExpectation(() => expect(frame(view)).toContain('Refresh failed'))
    expect(frame(view)).toContain('Showing the reading from')
    expect(frame(view)).toContain('head2aa on main')
    // The next refresh still compares with the head first read.
    loadEvidenceDetail.mockResolvedValueOnce(detail())
    await sendInput('r')
    await waitForExpectation(() => expect(frame(view)).not.toContain('Refresh failed'))
    expect(loadEvidenceDetail.mock.calls[2][2]).toMatchObject({ force: true, inspectedHead: 'head2aaaa' })
  })

  it('a refresh that finds the same head again never clears a moved-head warning it already showed', async () => {
    loadEvidenceDetail.mockResolvedValueOnce(detail())
    const view = renderWithProviders(<EvidenceView pr={pr} repo="o/r" onClose={() => {}} />)
    await waitForExpectation(() => expect(frame(view)).toContain('2 Commits'))
    await flush(20)
    loadEvidenceDetail.mockResolvedValueOnce(detail({ head: { state: 'stale', inspected: 'head2aaaa', current: 'head3bbbb' } }))
    await sendInput('r')
    await waitForExpectation(() => expect(frame(view)).toContain('head changed since you opened this'))
    loadEvidenceDetail.mockResolvedValueOnce(detail({ head: { state: 'stale', inspected: 'head2aaaa', current: 'head3bbbb' } }))
    await sendInput('r')
    await flush(30)
    expect(frame(view)).toContain('head changed since you opened this')
    // Every refresh is compared with the first head, never with the latest one.
    for (const call of loadEvidenceDetail.mock.calls.slice(1)) expect(call[2].inspectedHead).toBe('head2aaaa')
  })

  it('fits the footer to 80 and 120 columns without cutting the way back, the diff, the sections or manage', () => {
    const offer = { diff: true, manage: true, back: 'back to queue' }
    const wide = footerHint(120, offer)
    expect(wide).toBe('[j/k] scroll  [1-4] section  [r] refresh  [d] diff  [Enter] manage  Esc back to queue')
    const narrow = footerHint(80, offer)
    expect(narrow.length).toBeLessThanOrEqual(78)
    for (const part of ['[1-4] section', '[d] diff', '[Enter] manage', 'Esc back to queue']) expect(narrow).toContain(part)
    expect(footerHint(80, { diff: false, manage: false, back: 'close' })).not.toMatch(/diff|manage/)
  })
})
