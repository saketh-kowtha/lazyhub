// @ts-nocheck
/**
 * row-keys.test.jsx - the review queue's row keys and review signals (#177, mockup
 * docs/mockups/review-queue-row-keys-and-signals.md).
 *
 * S / f / K hand the focused row to onOpenRow with the view to open; f on a row whose CI is known
 * green opens nothing and says why. "blocking" and "changed since your review" are read from the
 * review facts the queue already has, cite them on the sig line, and stay hidden when a fact is missing.
 */
import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, flush, renderWithProviders, waitForExpectation } from '../../test/test-helpers.jsx'
import { sendInput } from '../../test/input-bus.js'
import { ReviewQueue, mayBeRed, resetQueueSelection } from './view.jsx'
import { resetQueueMemory } from './useReviewQueue.js'
import { badgesFor, blockingSignal, changedSinceReview } from './rank.js'
import { checkRollup, evidence, FAIL, FETCHED_AT, PASS, queueResult, requestedTeam, requestedUser, sampleItems } from './queue.fixtures.js'

vi.mock('ink', async () => ({
  ...await vi.importActual('ink'),
  useInput: (await import('../../test/input-bus.js')).mockUseInput(await import('react')),
}))

const HEAD = '3fa91c2' + '0'.repeat(33)
const OLD = '1a2b3c4' + 'f'.repeat(33)
const reviewsBy = (...rows) => ({ pageInfo: { hasNextPage: false }, nodes: rows })
const mine = (state, oid) => ({ state, author: { login: 'octocat' }, commit: { oid } })
const frame = v => v.lastFrame() ?? ''
const NOW = Date.parse(FETCHED_AT) + 120_000

async function press(input, key = {}) { sendInput(input, key); await flush(20) }

beforeEach(() => { vi.clearAllMocks(); resetQueueMemory(); resetQueueSelection() })
afterEach(cleanup)

describe('changed since your review (#177)', () => {
  it('names the commit you reviewed and the head the queue read', () => {
    const item = evidence({ reviewRequests: requestedUser('octocat'), latestOpinionatedReviews: reviewsBy(mine('APPROVED', OLD)) }, { membership: ['review_requested'] })
    expect(item.facts.reviews.value).toMatchObject({ mine: 'APPROVED', mine_commit: OLD })
    expect(changedSinceReview(item)).toEqual({ reviewed: '1a2b3c4', head: '3fa91c2', verdict: 'approved' })
    const badge = badgesFor(item).find(b => b.id === 'changed')
    expect(badge).toMatchObject({ text: '↻rev', words: 'changed since your review: you approved 1a2b3c4, head is now 3fa91c2' })
  })

  it('is hidden when your review is on the head, missing, cut off or without a commit', () => {
    const onHead = evidence({ latestOpinionatedReviews: reviewsBy(mine('APPROVED', HEAD)) })
    const none = evidence({ latestOpinionatedReviews: reviewsBy({ state: 'APPROVED', author: { login: 'bob' }, commit: { oid: OLD } }) })
    const cut = evidence({ latestOpinionatedReviews: { pageInfo: { hasNextPage: true }, nodes: [] } })
    const noCommit = evidence({ latestOpinionatedReviews: reviewsBy({ state: 'APPROVED', author: { login: 'octocat' }, commit: null }) })
    const unread = evidence({ latestOpinionatedReviews: undefined })
    expect(none.facts.reviews.value.mine_commit).toBeNull()
    expect(cut.facts.reviews.value.mine_commit).toBe('unknown')
    expect(noCommit.facts.reviews.value.mine_commit).toBe('unknown')
    for (const item of [onHead, none, cut, noCommit, unread]) {
      expect(changedSinceReview(item)).toBeNull()
      expect(badgesFor(item).some(b => b.id === 'changed')).toBe(false)
    }
  })

  it('is hidden when the head commit is not known', () => {
    const item = evidence({ headRefOid: null, latestOpinionatedReviews: reviewsBy(mine('CHANGES_REQUESTED', OLD)) })
    expect(changedSinceReview(item)).toBeNull()
  })
})

describe('blocking someone (#177)', () => {
  it('your request for changes is still your latest review', () => {
    const item = evidence({ reviewRequests: requestedTeam('acme/core'), latestOpinionatedReviews: reviewsBy(mine('CHANGES_REQUESTED', HEAD)) }, { membership: ['review_requested'] })
    expect(blockingSignal(item)).toEqual({ who: '@alice', because: 'changes' })
    expect(badgesFor(item).find(b => b.id === 'blocking')).toMatchObject({ text: 'blk', words: 'blocking @alice: your request for changes is still your latest review' })
  })

  it('GitHub lists you, by name, as a requested reviewer', () => {
    const item = evidence({ reviewRequests: requestedUser('octocat') }, { membership: ['review_requested'] })
    expect(badgesFor(item).find(b => b.id === 'blocking')?.words).toBe('blocking @alice: GitHub lists you as a requested reviewer')
  })

  it('is hidden for a team-only request, your own PR, an unknown account, unread facts or a closed PR', () => {
    const cases = [
      evidence({ reviewRequests: requestedTeam('acme/core') }, { membership: ['review_requested'] }),
      evidence({ author: { login: 'octocat', __typename: 'User' }, latestOpinionatedReviews: reviewsBy(mine('CHANGES_REQUESTED', HEAD)) }),
      evidence({ reviewRequests: requestedUser('octocat') }, { account: null, membership: ['review_requested'] }),
      evidence({ reviewRequests: undefined, latestOpinionatedReviews: undefined }, { membership: ['review_requested'] }),
      evidence({ state: 'CLOSED', reviewRequests: requestedUser('octocat') }, { membership: ['review_requested'] }),
    ]
    for (const item of cases) expect(blockingSignal(item)).toBeNull()
  })

  it('an approval as your latest review is not blocking', () => {
    const item = evidence({ latestOpinionatedReviews: reviewsBy(mine('APPROVED', HEAD)) })
    expect(blockingSignal(item)).toBeNull()
  })
})

describe('ReviewQueue row keys (#177)', () => {
  function mount(items = sampleItems()) {
    const onOpenRow = vi.fn()
    const onPaneState = vi.fn()
    const view = renderWithProviders(<ReviewQueue onOpen={vi.fn()} onOpenRow={onOpenRow} onPaneState={onPaneState} innerWidth={80} listHeight={24}
      queueOptions={{ fetcher: vi.fn(async () => queueResult(items)), now: () => NOW }} />)
    return { view, onOpenRow, onPaneState }
  }
  const opened = spy => spy.mock.calls.map(([item, view]) => `${view}:${item.identity.repo}#${item.identity.number}`)

  it('S opens the story and K the collision radar of the cursor row', async () => {
    const { view, onOpenRow } = mount()
    await waitForExpectation(() => expect(frame(view)).toContain('Retry in webhook sender'))
    await flush(20)
    await press('S')
    await press('K')
    expect(opened(onOpenRow)).toEqual(['story:acme/platform#412', 'collisions:acme/platform#412'])
  })

  it('f opens why-red on a red row, and on a green row says there is nothing to explain', async () => {
    const { view, onOpenRow, onPaneState } = mount()
    await waitForExpectation(() => expect(frame(view)).toContain('Retry in webhook sender'))
    await flush(20)
    // The cursor row (#412) is green: no why-red, and the footer is told f does not apply.
    expect(onPaneState).toHaveBeenLastCalledWith({ actionCtx: { hasFailingChecks: false } })
    await press('f')
    expect(onOpenRow).not.toHaveBeenCalled()
    expect(frame(view)).toContain('CI is not red on acme/platform#412: nothing for why-red to explain')
    // Moving clears the note; the CI-failing group's row opens.
    await press(']')
    await press(']')
    expect(frame(view)).not.toContain('nothing for why-red to explain')
    expect(onPaneState).toHaveBeenLastCalledWith({ actionCtx: { hasFailingChecks: true } })
    await press('f')
    expect(opened(onOpenRow)).toEqual(['why-red:acme/platform#409'])
  })

  it('unknown CI may be red: f is offered', () => {
    const unknown = evidence({ commits: undefined })
    const none = evidence({ commits: { nodes: [{ commit: { oid: HEAD, statusCheckRollup: null } }] } })
    const red = evidence({ commits: { nodes: [{ commit: { oid: HEAD, statusCheckRollup: checkRollup('FAILURE', [PASS, FAIL]) } }] } })
    expect([mayBeRed(unknown), mayBeRed(none), mayBeRed(red), mayBeRed(evidence())]).toEqual([true, false, true, false])
  })

  it('the sig line cites both signals of a re-requested PR you reviewed on an older commit', async () => {
    const item = evidence({ number: 7, title: 'Rework sync', reviewRequests: requestedUser('octocat'), latestOpinionatedReviews: reviewsBy(mine('CHANGES_REQUESTED', OLD)) }, { membership: ['review_requested'] })
    const { view } = mount([item])
    await waitForExpectation(() => expect(frame(view)).toContain('Rework sync'))
    await flush(20)
    const sig = frame(view).split('\n').find(l => /^\s*sig\s/.test(l)) || ''
    expect(sig).toContain('blocking @alice: your request for changes')
    // The row's badge cell keeps the size and counts what it cannot show; nothing disappears.
    expect(frame(view).split('\n').find(l => l.includes('Rework sync'))).toMatch(/XS (blk \+1|\+2)/)
  })
})
