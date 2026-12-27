import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, flush, renderWithProviders, waitForExpectation } from '../../test/test-helpers.jsx'
import { sendInput } from '../../test/input-bus.js'
import { openUrl } from '../../services/platform.js'
import { ReviewQueue, resetQueueSelection, scopeLine } from './view.jsx'
import { fitQueueHeader, whyLine } from './model.js'
import { displayWidth } from '../../utils.js'
import { textFieldFocused } from '../../keyscope.js'
import { resetQueueMemory } from './useReviewQueue.js'
import { evidence, FETCHED_AT, queueResult, requestedUser, sampleItems } from './queue.fixtures.js'

vi.mock('ink', async () => ({
  ...await vi.importActual('ink'),
  useInput: (await import('../../test/input-bus.js')).mockUseInput(await import('react')),
}))
vi.mock('../../services/platform.js', async () => ({ ...await vi.importActual('../../services/platform.js'), openUrl: vi.fn(async () => true) }))

const frame = v => v.lastFrame() ?? ''
const line = (v, text) => frame(v).split('\n').find(l => l.includes(text)) || ''
const NOW = Date.parse(FETCHED_AT) + 120_000

function mount({ result = queueResult(sampleItems()), fetcher, width = 80, onOpen = vi.fn(), now = () => NOW } = {}) {
  const fetch = fetcher || vi.fn(async () => result)
  const view = renderWithProviders(<ReviewQueue onOpen={onOpen} innerWidth={width} listHeight={24} queueOptions={{ fetcher: fetch, now }} />)
  return { view, fetch, onOpen }
}
async function press(input, key = {}) { sendInput(input, key); await flush(20) }

beforeEach(() => { vi.clearAllMocks(); resetQueueMemory(); resetQueueSelection() })
afterEach(cleanup)

describe('ReviewQueue rows explain why', () => {
  it('opens on Start here, every loaded row ranked under its section, and every row carries its reason', async () => {
    const { view } = mount()
    await waitForExpectation(() => expect(frame(view)).toContain('Retry in webhook sender'))
    await flush(20)
    const f = frame(view)
    expect(f).toContain('Review queue')
    expect(f).toContain('account @octocat')
    expect(f).toContain('read-only')
    expect(f).toContain('[◆ Start 7]')
    expect(f).toContain('◔ Review 2')
    expect(f).toContain('✗ CI 1')
    expect(line(view, 'Retry in webhook sender')).toContain('review requested of you')
    expect(line(view, 'New form lib')).toContain('via team @acme/core')
    // every loaded row is ranked, under its section heading, in rank order
    const order = ['NEEDS YOU', 'Retry in webhook sender', 'New form lib', 'WAITING ON OTHERS'].map(text => f.indexOf(text))
    expect(order.every(i => i >= 0)).toBe(true)
    expect([...order].sort((a, b) => a - b)).toEqual(order)
    expect(f).toContain('Shard the worker queue')
    // 80 columns: every rank key is still named, in its short words
    expect(f).toMatch(/rank\s+1 of 7: Needs you > review of you > clear > <1d old > XS/)
  })

  it('the why strip names the reasons, head and CI of the focused row, and follows j/k', async () => {
    const { view } = mount()
    await waitForExpectation(() => expect(frame(view)).toContain('Retry in webhook sender'))
    await flush(20)
    expect(frame(view)).toMatch(/why\s+review requested of you · head 3fa91c2 · CI 2\/2 passed/)
    expect(line(view, 'Retry in webhook sender')).toContain('▶')
    await press('j')
    expect(line(view, 'New form lib')).toContain('▶')
    expect(frame(view)).toContain('GitHub does not say if it is you')
  })

  it('] and [ move between groups and each group lists only its own rows', async () => {
    const { view } = mount()
    await waitForExpectation(() => expect(frame(view)).toContain('Retry in webhook sender'))
    await flush(20)
    await press(']')
    expect(frame(view)).toContain('[◔ Review 2]')
    expect(frame(view)).not.toContain('Shard the worker queue')
    await press(']')
    expect(frame(view)).toContain('[✗ CI 1]')
    expect(line(view, 'Shard the worker queue')).toContain('1 of 2 checks failing')
    expect(frame(view)).not.toContain('Retry in webhook sender')
    await press('[')
    expect(frame(view)).toContain('[◔ Review 2]')
    expect(frame(view)).toContain('Retry in webhook sender')
  })

  it('shows the status sidebar with counts at 120 columns and the CI column', async () => {
    const { view } = mount({ width: 120 })
    await waitForExpectation(() => expect(frame(view)).toContain('Retry in webhook sender'))
    await flush(20)
    const f = frame(view)
    expect(f).toContain('STATUS')
    expect(f).toMatch(/Start here\s+7/)
    expect(f).toMatch(/Needs my review\s+2/)
    // wider strip: the leading keys keep their full words
    expect(f).toMatch(/rank\s+1 of 7: Needs you > review requested of you \(@alice is waiting\) > /)
    expect(f).toMatch(/sig\s+size XS \(\+3\/-1 in 2 files\)/)
    expect(f).toMatch(/CI failing\s+1/)
    expect(f).toContain('total 7 loaded')
    expect(line(view, 'Retry in webhook sender')).toContain('✓ 2/2')
    expect(line(view, 'Retry in webhook sender')).toContain('acme/platform#412')
  })

  it('cleans hostile titles', async () => {
    const esc = String.fromCharCode(27)
    const item = evidence({ title: `evil${esc}]0;owned\u0007 title`, number: 77 }, { membership: ['review_requested'], })
    const { view } = mount({ result: queueResult([{ ...item, group: { group: 'waiting', because: 'awaiting_review' } }]) })
    await waitForExpectation(() => expect(frame(view)).toContain('title'))
    expect(frame(view)).not.toContain(esc)
    expect(frame(view)).not.toContain('\u0007')
  })
})

describe('ReviewQueue keys', () => {
  it('Enter hands the focused evidence record to onOpen (the evidence seam)', async () => {
    const { view, onOpen } = mount()
    await waitForExpectation(() => expect(frame(view)).toContain('Retry in webhook sender'))
    await flush(20)
    await press('j')
    await press('', { return: true })
    expect(onOpen).toHaveBeenCalledTimes(1)
    expect(onOpen.mock.calls[0][0].identity).toMatchObject({ repo: 'acme/ledger', number: 88 })
    expect(onOpen.mock.calls[0][0].attention[0].code).toBe('review_requested')
  })

  it('o opens the PR in the browser and does nothing on an empty group', async () => {
    const { view } = mount()
    await waitForExpectation(() => expect(frame(view)).toContain('Retry in webhook sender'))
    await flush(20)
    await press('o')
    expect(openUrl).toHaveBeenCalledWith('https://github.com/acme/web/pull/1')
    openUrl.mockClear()
    await press(']'); await press(']'); await press(']'); await press(']') // waiting
    await press(']') // ready
    await press(']') // unknown
    await press(']') // wraps to Start here
    expect(frame(view)).toContain('[◆ Start 7]')
  })

  it('r refetches the first page', async () => {
    const { view, fetch } = mount()
    await waitForExpectation(() => expect(frame(view)).toContain('Retry in webhook sender'))
    await flush(20)
    expect(fetch).toHaveBeenCalledTimes(1)
    await press('r')
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(fetch.mock.calls[1][0].after).toEqual({})
  })

  it('keeps the selected group and row when the PR is opened and the queue is shown again', async () => {
    const first = mount({ now: () => NOW })
    await waitForExpectation(() => expect(frame(first.view)).toContain('Retry in webhook sender'))
    await flush(20)
    await press(']'); await press(']')
    await press('', { return: true })
    cleanup()
    const second = mount({ now: () => NOW })
    // the remembered rows are on screen in the first frame, with no second fetch while fresh
    expect(frame(second.view)).toContain('Shard the worker queue')
    expect(line(second.view, 'Shard the worker queue')).toContain('▶')
    expect(second.fetch).not.toHaveBeenCalled()
  })

  it('keeps the same PR selected when a refresh reorders the group', async () => {
    const older = evidence({ number: 1, title: 'Older', updatedAt: '2026-11-01T00:00:00Z' })
    const newer = evidence({ number: 2, title: 'Newer', updatedAt: '2026-11-05T00:00:00Z' })
    const { view, fetch } = mount({ result: queueResult([older, newer]) })
    await waitForExpectation(() => expect(frame(view)).toContain('Newer'))
    await flush(20)
    // Start here: both wait on others; the one with no update for longer is first
    expect(frame(view).indexOf('Older')).toBeLessThan(frame(view).indexOf('Newer'))
    await press('j')
    expect(line(view, 'Newer')).toContain('▶')
    const bumped = evidence({ number: 1, title: 'Older', updatedAt: '2026-11-08T00:00:00Z' })
    fetch.mockResolvedValue(queueResult([bumped, newer]))
    await press('r')
    await waitForExpectation(() => expect(frame(view).indexOf('Newer')).toBeLessThan(frame(view).indexOf('Older')))
    expect(line(view, 'Newer')).toContain('▶')
  })
})

describe('ReviewQueue completeness (D16)', () => {
  const truncated = () => queueResult(sampleItems().slice(0, 2), {
    truncation: { review_requested: { total: 91, has_more: true, next_cursor: 'RR1' }, authored: { total: 4, has_more: true, next_cursor: 'AU1' } },
  })

  it('says what is not loaded, and + loads the next pages with the cursors', async () => {
    const fetch = vi.fn()
      .mockResolvedValueOnce(truncated())
      .mockResolvedValueOnce(queueResult([evidence({ number: 500, title: 'Page two PR', reviewRequests: requestedUser('octocat') }, { membership: ['review_requested'] })]))
    const { view } = mount({ fetcher: fetch })
    await waitForExpectation(() => expect(frame(view)).toContain('Retry in webhook sender'))
    await flush(20)
    expect(frame(view)).toContain('not all loaded: review requests (91 in all), your PRs (4 in all) · + loads more')
    await press('+')
    await waitForExpectation(() => expect(frame(view)).toContain('Page two PR'))
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(fetch.mock.calls[1][0].after).toEqual({ reviewRequested: 'RR1', authored: 'AU1' })
    // page two said nothing more exists, so the notice is gone and + is a no-op
    expect(frame(view)).not.toContain('not all loaded')
    await press('+')
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it('a search that is already complete keeps its truth when the other one pages', async () => {
    const first = queueResult(sampleItems().slice(0, 2), {
      truncation: { review_requested: { total: 2, has_more: false, next_cursor: null }, authored: { total: 99, has_more: true, next_cursor: 'AU1' } },
    })
    // the refetched page one of the finished search claims more, which must not overwrite what is known
    const second = queueResult([evidence({ number: 600, title: 'Authored page two' })], {
      truncation: { review_requested: { total: 2, has_more: true, next_cursor: 'RRX' }, authored: { total: 99, has_more: false, next_cursor: null } },
    })
    const fetch = vi.fn().mockResolvedValueOnce(first).mockResolvedValueOnce(second)
    const { view } = mount({ fetcher: fetch })
    await waitForExpectation(() => expect(frame(view)).toContain('Retry in webhook sender'))
    await flush(20)
    await press('+')
    await flush(30)
    expect(fetch.mock.calls[1][0].after).toEqual({ authored: 'AU1' })
    expect(frame(view)).not.toContain('not all loaded')
  })
})

describe('ReviewQueue empty and failed states', () => {
  it('teaches what the queue is when nothing needs attention', async () => {
    const { view } = mount({ result: queueResult([]) })
    await waitForExpectation(() => expect(frame(view)).toContain('Nothing needs your attention here'))
    expect(frame(view)).toContain('No open pull request requests your review or was opened by you on github.com')
  })

  it('says a group is empty without hiding the others', async () => {
    const { view } = mount({ result: queueResult([evidence({ number: 3, title: 'Only waiting' })]) })
    await waitForExpectation(() => expect(frame(view)).toContain('Only waiting'))
    await flush(20)
    await press(']')
    expect(frame(view)).toContain('Nothing in "Needs my review" among the 1 loaded')
  })

  it('shows the cause and the fix when the first load fails', async () => {
    const err = Object.assign(new Error('gh: command not found'), { code: 'ENOENT' })
    const { view } = mount({ fetcher: vi.fn().mockRejectedValue(err) })
    await waitForExpectation(() => expect(frame(view)).toContain('GitHub CLI (gh) is not installed'))
  })

  it('does not say "loading" in the header once the first load has failed (#295)', async () => {
    const err = Object.assign(new Error('gh: command not found'), { code: 'ENOENT' })
    const { view } = mount({ fetcher: vi.fn().mockRejectedValue(err) })
    await waitForExpectation(() => expect(frame(view)).toContain('GitHub CLI (gh) is not installed'))
    const header = frame(view).split('\n').find(l => l.includes('Review queue')) || ''
    expect(header).toMatch(/Review queue\s+not read/)
    expect(header).not.toMatch(/loading/)
  })

  it('keeps the rows and says the refresh failed when a later fetch fails', async () => {
    const fetch = vi.fn().mockResolvedValueOnce(queueResult(sampleItems()))
    const { view } = mount({ fetcher: fetch })
    await waitForExpectation(() => expect(frame(view)).toContain('Retry in webhook sender'))
    await flush(20)
    fetch.mockRejectedValueOnce(Object.assign(new Error('gh: command not found'), { code: 'ENOENT' }))
    await press('r')
    await waitForExpectation(() => expect(frame(view)).toContain('refresh failed'))
    expect(frame(view)).toContain('Retry in webhook sender')
  })

  it('shows a loading line in the first frame', () => {
    const { view } = mount({ fetcher: vi.fn(() => new Promise(() => {})) })
    expect(frame(view)).toContain('Loading the review queue')
  })
})

describe('ReviewQueue header: scope text and freshness never run together (#201)', () => {
  const header = v => line(v, 'Review queue')
  // innerWidth 54 and 94 are the queue's width in an 80- and a 120-column terminal with the app
  // sidebar; 80 and 120 are the same terminals with no sidebar.
  // `room` is what the terminal leaves the queue (its content width plus padding); one case is
  // narrower than the width the view was told, as when a border takes a column or two.
  for (const [cols, width, room] of [[80, 54, 56], [80, 78, 80], [80, 54, 52], [120, 94, 96], [120, 118, 120]]) {
    for (const account of ['octocat', 'a-very-long-enterprise-login-name']) {
      it(`${cols} columns (queue ${width} wide in ${room}), @${account.length > 10 ? 'long' : account}: a gap before the freshness cell`, async () => {
        const { view } = mount({ result: queueResult(sampleItems(), { account }), width })
        Object.defineProperty(view.stdout, 'columns', { value: room, configurable: true })
        await waitForExpectation(() => expect(frame(view)).toContain('platform#412'))
        await flush(20)
        const h = header(view)
        expect(h).toMatch(/updated \S+ ago\s*$/)
        // At least two spaces between the scope text (cut with an ellipsis when it must) and the cell.
        expect(h).toMatch(/\S {2,}[⟳◐⚠] /)
        expect(h).not.toMatch(/\S[⟳◐⚠] /)
        expect(displayWidth(h.trimEnd())).toBeLessThanOrEqual(room)
        expect(h).toMatch(/Review queue  account/)
      })
    }
  }

  it('fitQueueHeader keeps the cell whole and cuts the scope with a gap at every width', () => {
    const title = 'Review queue'
    const scope = '  account @octocat · github.com'
    const fresh = '⟳ updated just now'
    expect(fitQueueHeader({ title, scope, fresh, width: 120 })).toEqual({ scope, fresh })
    for (let width = 0; width <= 120; width += 1) {
      const fit = fitQueueHeader({ title, scope, fresh, width })
      const used = displayWidth(title) + displayWidth(fit.scope) + (fit.fresh ? 2 + displayWidth(fit.fresh) : 0)
      expect(used, `width ${width}`).toBeLessThanOrEqual(Math.max(width, displayWidth(title)))
      if (width >= displayWidth(title) + 2 + displayWidth(fresh)) expect(fit.fresh, `width ${width}`).toBe(fresh)
      expect(fit.scope.trim(), `width ${width}`).not.toBe('…')
    }
  })
})

describe('ReviewQueue at 80 columns (Alpha journey)', () => {
  it('keeps the scope and read-only on the scope line, dropping the explanation, then the s hint, first', () => {
    const scopes = [{ id: 'account', kind: 'account', label: 'account' }, { id: 'org:acme', kind: 'org', label: 'org acme', note: 'all of acme' }]
    const wide = scopeLine(scopes[0], scopes, 200)
    expect(wide).toBe('scope: account · review requests and PRs you opened · read-only · s: org acme')
    expect(scopeLine(scopes[0], scopes, 76)).toBe('scope: account · read-only · s: org acme')
    expect(scopeLine(scopes[0], scopes, 30)).toBe('scope: account · read-only')
    expect(scopeLine(scopes[0], scopes, 16)).toMatch(/read-only$/)
    for (const w of [76, 40, 30]) expect(displayWidth(scopeLine(scopes[1], scopes, w))).toBeLessThanOrEqual(w)
  })

  it('the why strip keeps the reasons and drops the facts after them (seen, mergeability, CI, head) to fit', async () => {
    const item = sampleItems()[0]
    const full = whyLine(item, NOW)
    expect(full).toMatch(/head .* · CI .* · mergeable · seen/)
    const cut = whyLine(item, NOW, 50)
    expect(cut).toBe('review requested of you · head 3fa91c2')
    expect(whyLine(item, NOW, 10).length).toBeLessThanOrEqual(10)
  })

  it('+ pressed while a refresh is in flight runs once it finishes', async () => {
    let release
    const first = queueResult(sampleItems(), { truncation: { review_requested: { has_more: true, next_cursor: 'c1' } } })
    const fetcher = vi.fn()
      .mockResolvedValueOnce(first)
      .mockImplementationOnce(() => new Promise(r => { release = () => r(first) }))
      .mockResolvedValue(queueResult([]))
    const { view } = mount({ fetcher })
    await waitForExpectation(() => expect(frame(view)).toContain('Retry in webhook sender'))
    await flush(20)
    await press('r')
    await press('+')
    expect(fetcher).toHaveBeenCalledTimes(2)
    release()
    await waitForExpectation(() => expect(fetcher).toHaveBeenCalledTimes(3))
    expect(Object.values(fetcher.mock.calls[2][0].after)).toContain('c1')
  })
})

describe('ReviewQueue find (/) over the loaded rows (#177)', () => {
  const ENTER = { return: true }
  const ESC = { escape: true }
  async function type(text) { for (const ch of text) await press(ch) }
  const cursorRow = v => frame(v).split('\n').find(l => /▶ \S+#\d+/.test(l)) || ''

  it('/, text, Enter: two keys put the found PR under the cursor, with no gh call', async () => {
    const { view, fetch } = mount()
    await waitForExpectation(() => expect(frame(view)).toContain('Retry in webhook sender'))
    await flush(20)
    let keys = 0
    await press('/'); keys += 1
    await type('ledger')
    await press('', ENTER); keys += 1
    expect(keys).toBeLessThanOrEqual(2) // docs/mockups/keymap-canonical.md task 10: 2 + text
    expect(cursorRow(view)).toContain('New form lib')
    expect(frame(view)).not.toContain('Retry in webhook sender')
    expect(frame(view)).toContain('find "ledger": 1 of 7 loaded match · Esc clears')
    // the rank line keeps the row's place in the whole queue, not in the filtered view
    expect(frame(view)).toMatch(/rank\s+2 of 7/)
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('filters live while typing and matches number, author and the reason on the row', async () => {
    const { view } = mount({ width: 120 })
    await waitForExpectation(() => expect(frame(view)).toContain('Retry in webhook sender'))
    await flush(20)
    await press('/')
    await type('#409')
    expect(frame(view)).toContain('/ #409 ') // the TextInput's cursor cell follows the text
    expect(frame(view)).toContain('1 of 7 loaded match · Enter keeps · Esc clears')
    // letters that are queue keys (r, s, o, g, q) are text while the box is open
    await type('rsogq')
    expect(frame(view)).toContain('/ #409rsogq ')
    expect(frame(view)).toContain('0 of 7 loaded match')
    for (let i = 0; i < 5; i += 1) await press('', { backspace: true })
    expect(frame(view)).toContain('/ #409 ') // the TextInput's cursor cell follows the text
    expect(frame(view)).toContain('Shard the worker queue')
    expect(frame(view)).not.toContain('Docs sweep')
    await press('', ESC)
    expect(frame(view)).toContain('Docs sweep')
    await press('/')
    await type('team')
    await press('', ENTER)
    expect(cursorRow(view)).toContain('New form lib')
    await press('/')
    await press('', ESC)
    await press('/')
    await type('@alice')
    await press('', ENTER)
    expect(frame(view)).toContain('find "@alice": 7 of 7 loaded match')
  })

  it('the find box is a TextInput: Ctrl+A is start of line, and the box holds the input claim (R9 #487, #485)', async () => {
    const { view } = mount()
    await waitForExpectation(() => expect(frame(view)).toContain('Retry in webhook sender'))
    await flush(20)
    await press('/')
    expect(textFieldFocused()).toBe(true)
    await type('ledger')
    await press('a', { ctrl: true })
    await type('x')
    expect(frame(view)).toContain('/ xledger')
    await press('', { backspace: true }) // the cursor sits after the x, so backspace removes it
    await press('', ENTER)
    expect(frame(view)).toContain('find "ledger": 1 of 7 loaded match')
    expect(textFieldFocused()).toBe(false)
  })

  it('a kept filter is one level: Esc clears it and the queue shows every row again', async () => {
    const { view } = mount()
    await waitForExpectation(() => expect(frame(view)).toContain('Retry in webhook sender'))
    await flush(20)
    await press('/')
    await type('node 22')
    await press('', ENTER)
    expect(frame(view)).toContain('Upgrade to Node 22')
    expect(frame(view)).not.toContain('Docs sweep')
    await press('', ESC)
    expect(frame(view)).toContain('Docs sweep')
    expect(frame(view)).not.toContain('find "')
  })

  it('keeps the filter, group and row when a PR is opened and the queue is shown again', async () => {
    const onOpen = vi.fn()
    const first = mount({ onOpen })
    await waitForExpectation(() => expect(frame(first.view)).toContain('Retry in webhook sender'))
    await flush(20)
    await press('/')
    await type('platform')
    await press('', ENTER)
    await press('j')
    expect(cursorRow(first.view)).toContain('Shard the worker queue')
    await press('', ENTER)
    expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ identity: expect.objectContaining({ number: 409 }) }))
    first.view.unmount()
    const again = mount({ fetcher: first.fetch })
    await waitForExpectation(() => expect(frame(again.view)).toContain('Shard the worker queue'))
    await flush(20)
    expect(cursorRow(again.view)).toContain('Shard the worker queue')
    expect(frame(again.view)).toContain('find "platform": 2 of 7 loaded match')
    expect(frame(again.view)).not.toContain('Docs sweep')
  })

  it('no match: says so, and when pages are not loaded points at + instead of claiming none exist', async () => {
    const result = queueResult(sampleItems(), { truncation: { review_requested: { total: 91, has_more: true, next_cursor: 'RR1' } } })
    const { view } = mount({ result, width: 120 })
    await waitForExpectation(() => expect(frame(view)).toContain('Retry in webhook sender'))
    await flush(20)
    await press('/')
    await type('zzz')
    await press('', ENTER)
    expect(frame(view)).toContain('No loaded pull request matches "zzz". + loads more to look further;')
    expect(frame(view)).toContain('find "zzz": 0 of 7 loaded match · not all loaded, + loads more · Esc clears')
  })

  it('Enter on a group with no match moves the cursor to the first match in Start here', async () => {
    const { view } = mount()
    await waitForExpectation(() => expect(frame(view)).toContain('Retry in webhook sender'))
    await flush(20)
    await press(']') // Needs my review
    await press('/')
    await type('docs')
    expect(frame(view)).toContain('No match for "docs" in "Needs my review"')
    await press('', ENTER)
    expect(cursorRow(view)).toContain('Docs sweep')
    expect(frame(view)).toContain('[◆ Start 1]')
  })
})

describe('ReviewQueue per host (#177 amendment: never mix hosts)', () => {
  it('rows read on one host are never shown for another, even while they are fresh', async () => {
    const saved = process.env.GH_HOST
    try {
      delete process.env.GH_HOST
      const fresh = () => Date.parse(FETCHED_AT) + 1_000
      const first = mount({ now: fresh })
      await waitForExpectation(() => expect(frame(first.view)).toContain('Retry in webhook sender'))
      first.view.unmount()
      process.env.GH_HOST = 'ghe.acme.test'
      const ghe = vi.fn(async () => ({ ...queueResult([]), host: 'ghe.acme.test' }))
      const second = mount({ fetcher: ghe, now: fresh })
      await waitForExpectation(() => expect(frame(second.view)).toContain('Nothing needs your attention here'))
      expect(ghe).toHaveBeenCalledTimes(1)
      expect(frame(second.view)).toContain('ghe.acme.test')
      expect(frame(second.view)).not.toContain('Retry in webhook sender')
    } finally {
      if (saved === undefined) delete process.env.GH_HOST
      else process.env.GH_HOST = saved
    }
  })
})

describe('ReviewQueue freshness, partial reads and lower-bound counts (#177)', () => {
  it('marks rows older than the freshness window as stale, with their age', async () => {
    const { view } = mount({ now: () => Date.parse(FETCHED_AT) + 3 * 60_000 })
    await waitForExpectation(() => expect(frame(view)).toContain('Retry in webhook sender'))
    expect(frame(view)).toContain('◐ stale · updated')
  })

  it('offline: keeps the rows, marks them cached and names the cause', async () => {
    const fetch = vi.fn().mockResolvedValueOnce(queueResult(sampleItems()))
    const { view } = mount({ fetcher: fetch, width: 120 })
    await waitForExpectation(() => expect(frame(view)).toContain('Retry in webhook sender'))
    await flush(20)
    fetch.mockRejectedValueOnce(Object.assign(new Error('error connecting to api.github.com'), { stderr: 'dial tcp: lookup api.github.com: no such host' }))
    await press('r')
    await waitForExpectation(() => expect(frame(view)).toContain('⊘ offline · cached'))
    expect(frame(view)).toContain('Retry in webhook sender')
    expect(frame(view)).toContain('refresh failed: Cannot reach api.github.com')
  })

  it('rate limited: keeps the rows and gives GitHub\'s reset time from the queue\'s own reading', async () => {
    const reset = new Date(Date.now() + 6 * 60_000).toISOString()
    const fetch = vi.fn().mockResolvedValueOnce({ ...queueResult(sampleItems()), rate_limit: { remaining: 0, cost: 1, reset_at: reset, low: true } })
    const { view } = mount({ fetcher: fetch, width: 170 })
    await waitForExpectation(() => expect(frame(view)).toContain('Retry in webhook sender'))
    await flush(20)
    fetch.mockRejectedValueOnce(Object.assign(new Error('API rate limit exceeded'), { args: ['api', 'graphql'] }))
    await press('r')
    await waitForExpectation(() => expect(frame(view)).toContain('◷ rate limited · cached'))
    expect(frame(view)).toMatch(/refresh failed: GitHub API rate limit reached.*Resets at \d\d:\d\d/)
  })

  it('a partial read says how much failed and why, and points at r when there is no next page', async () => {
    const result = {
      ...queueResult(sampleItems(), { truncation: { review_requested: { has_more: true, next_cursor: null, unreadable: 1, unavailable: 'not readable (FORBIDDEN: SAML)' } } }),
      partial: [{ where: 'review_requested[2]', reason: 'not readable (FORBIDDEN: SAML)' }],
    }
    const { view } = mount({ result, width: 120 })
    await waitForExpectation(() => expect(frame(view)).toContain('Retry in webhook sender'))
    await flush(20)
    expect(frame(view)).toContain('⚠ partial ·')
    expect(frame(view)).toContain('⚠ partial: 1 part of the read failed (not readable (FORBIDDEN: SAML)) · r retries')
    expect(frame(view)).not.toContain('+ loads more')
  })

  it('counts are lower bounds while a search has more pages: each is printed with +', async () => {
    const result = queueResult(sampleItems(), { truncation: { review_requested: { total: 91, has_more: true, next_cursor: 'RR1' } } })
    const narrow = mount({ result })
    await waitForExpectation(() => expect(frame(narrow.view)).toContain('Retry in webhook sender'))
    await flush(20)
    expect(frame(narrow.view)).toContain('[◆ Start 7+]')
    expect(frame(narrow.view)).toContain('◔ Review 2+')
    narrow.view.unmount()
    resetQueueMemory()
    const wide = mount({ result, width: 120 })
    await waitForExpectation(() => expect(frame(wide.view)).toContain('Retry in webhook sender'))
    expect(frame(wide.view)).toMatch(/Needs my review\s+2\+/)
    expect(frame(wide.view)).toContain('total 7 loaded, more exist')
  })
})
