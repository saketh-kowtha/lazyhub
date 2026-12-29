/**
 * Text fields own the keyboard (#484 R6, #689).
 *
 * A focused `TextInput` claims the `input` scope itself (`useTextFieldScope`), so the global
 * `g` prefix can never arm while the user types, even where a parent forgot to claim a modal
 * scope. This file proves it two ways:
 *  - unit: a bare focused TextInput (no dialog around it) is on top of the focus stack, and the
 *    status bar chip looks through it to the dialog or overlay that holds it;
 *  - e2e: in every text box the real App reaches, typing `g` then `p` puts "gp" in the box,
 *    opens no which-key popup, arms no prefix and does not jump to the PR pane.
 * A source scan lists every file that renders a TextInput, so a new text box has to be added
 * to the e2e table (or to NOT_REACHABLE, with the reason).
 */

import React from 'react'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { Text } from 'ink'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('ink', async () => {
  const React = await import('react')
  const actual = await vi.importActual('ink')
  return { ...actual, useInput: (await import('./test/input-bus.js')).mockUseInput(React) }
})
vi.mock('execa', async () => ({ execa: vi.fn((await import('./test/gh-fixtures.js')).routeExeca) }))
vi.mock('./ipc.js', () => ({ emitIPC: () => {}, setIPCState: () => {}, setIPCNavigate: () => {}, startIPC: () => '/tmp/lazyhub.sock' }))

import { App } from './app.jsx'
import { TextInput } from './utils.js'
import { KeyScopeProvider, isModalScope, liveScope, textFieldFocused, useBadgeScope, useKeyScope } from './keyscope.js'
import { focusRouter } from './focus/router.js'
import { sendInput } from './test/input-bus.js'
import { cleanup, renderWithProviders, waitForExpectation } from './test/test-helpers.jsx'

const ENTER = { input: '', key: { return: true } }
const press = async (...keys) => {
  for (const k of keys) {
    await (typeof k === 'string' ? sendInput(k) : sendInput(k.input, k.key))
  }
}
const plain = view => (view.lastFrame() ?? '').replace(/\x1b\[[0-9;:]*m/g, '') // eslint-disable-line no-control-regex
const statusBar = view => plain(view).split('\n')[0]

// Resolve once the frame has stopped changing (render + effects + mocked gh settled).
async function settle(view) {
  let prev = null
  await waitForExpectation(() => {
    const cur = view.lastFrame()
    const stable = cur === prev
    prev = cur
    if (!stable) throw new Error('frame still changing')
  }, { timeout: 3000, interval: 10 })
}

afterEach(cleanup)

describe('a focused TextInput claims the input scope itself', () => {
  function Bare({ focus }) {
    const [value, setValue] = React.useState('')
    return <TextInput value={value} onChange={setValue} focus={focus} />
  }
  function Holder({ scope }) {
    useKeyScope(scope)
    const [value, setValue] = React.useState('')
    return <TextInput value={value} onChange={setValue} focus={true} />
  }
  function Badge() {
    return <Text>{`BADGE ${useBadgeScope()}`}</Text>
  }

  it('is on top of the stack while focused, with no dialog around it', async () => {
    const view = renderWithProviders(<KeyScopeProvider><Bare focus={true} /><Badge /></KeyScopeProvider>)
    await waitForExpectation(() => expect(plain(view)).toContain('BADGE input'))
    expect(liveScope()).toBe('input')
  })

  it('claims nothing while it does not have focus', async () => {
    const view = renderWithProviders(<KeyScopeProvider><Bare focus={false} /><Badge /></KeyScopeProvider>)
    await waitForExpectation(() => expect(plain(view)).toContain('BADGE global'))
    expect(liveScope()).toBe('global')
  })

  it('inside a dialog: keys stay modal, the status chip still names the dialog', async () => {
    const view = renderWithProviders(<KeyScopeProvider><Holder scope="dialog" /><Badge /></KeyScopeProvider>)
    await waitForExpectation(() => expect(plain(view)).toContain('BADGE dialog'))
    expect(isModalScope(liveScope())).toBe(true)
  })

  it('a view that claims in the same commit as its field (parents claim last) cannot sit above it', async () => {
    const view = renderWithProviders(<KeyScopeProvider><Holder scope="view" /><Badge /></KeyScopeProvider>)
    await waitForExpectation(() => expect(plain(view)).toContain('BADGE input'))
    expect(liveScope()).toBe('input')
  })
})

// Every text box the real App reaches against the canned gh fixtures. `open` are the key steps
// from a fresh mount (Focus dashboard) with the text that proves each step landed.
const TEXT_BOXES = [
  { name: 'PR list: / fuzzy search', file: 'src/components/dialogs/FuzzySearch.jsx', open: [[['2'], /\d+ items/], [['/'], /search/i]] },
  { name: 'PR list: @ author filter', file: 'src/features/prs/list-dialogs.jsx', open: [[['2'], /\d+ items/], [['@'], /Filter by author/]] },
  { name: 'PR list: a approve body', file: 'src/components/dialogs/FormCompose.jsx', open: [[['2'], /\d+ items/], [['a'], /Approve/]] },
  { name: 'PR detail: / search', file: 'src/features/prs/detail/inputs.jsx', open: [[['2'], /\d+ items/], [[ENTER], /\[VIEW\]/], [['/'], /\[Enter\] apply/]] },
  { name: 'Issues list: / fuzzy search', file: 'src/components/dialogs/FuzzySearch.jsx', open: [[['3'], /\d+ items/], [['/'], /search/i]] },
  { name: 'Issue detail: c reply', file: 'src/features/issues/detail-view.jsx', open: [[['3'], /\d+ items/], [[ENTER], /\[VIEW\]/], [['c'], /\[Enter\] send/]] },
  { name: 'Review queue: / find', file: 'src/features/queue/view.jsx', open: [[['g', 'q'], /Review queue/], [['/'], /loaded match/]] },
  { name: 'Notifications: / fuzzy search', file: 'src/components/dialogs/FuzzySearch.jsx', open: [[['6'], /Notifications/], [['/'], /search/i]] },
]

describe('typing g in a text box never opens the which-key popup (#689)', () => {
  for (const box of TEXT_BOXES) {
    it(box.name, async () => {
      const view = renderWithProviders(<App repo="owner/repo" />)
      await settle(view)
      for (const [keys, marker] of box.open) {
        await press(...keys)
        await waitForExpectation(() => expect(plain(view)).toMatch(marker), { timeout: 3000 })
      }
      await settle(view)
      if (process.env.TEXT_FIELD_DUMP) console.log(plain(view))
      const pane = statusBar(view)
      await press('g')
      expect(plain(view)).not.toContain('go to / prefix')
      expect(focusRouter.getArmedPrefix()).toBeNull()
      await press('p')
      await settle(view)
      expect(plain(view)).toContain('gp')
      expect(plain(view)).not.toContain('go to / prefix')
      expect(statusBar(view)).toBe(pane)
    })
  }
})

// Ctrl+A (decided 2026-12-27, #485): inside a focused text box it is readline start of line;
// everywhere else it opens the AI assistant, and Space a always does.
describe('Ctrl+A: a focused text box wins, elsewhere it opens the AI assistant (#485)', () => {
  const CTRL_A = { input: 'a', key: { ctrl: true } }
  const openPRList = async () => {
    const view = renderWithProviders(<App repo="owner/repo" />)
    await settle(view)
    await press('2')
    await waitForExpectation(() => expect(plain(view)).toMatch(/\d+ items/), { timeout: 3000 })
    await settle(view)
    return view
  }

  it('in the PR list, with no text box focused, Ctrl+A opens the AI assistant', async () => {
    const view = await openPRList()
    expect(plain(view)).not.toContain('AI Assistant')
    await press(CTRL_A)
    await waitForExpectation(() => expect(plain(view)).toContain('AI Assistant'), { timeout: 3000 })
  })

  it('in the PR search box (a field inside a dialog), Ctrl+A moves to the start of the line and opens nothing', async () => {
    const view = await openPRList()
    await press('/')
    await waitForExpectation(() => expect(plain(view)).toMatch(/search/i), { timeout: 3000 })
    await settle(view)
    expect(textFieldFocused()).toBe(true)
    await press('q', 'z', CTRL_A, 'x')
    await settle(view)
    expect(plain(view)).toContain('xqz')
    expect(plain(view)).not.toContain('AI Assistant')
  })

  it('in the PR detail / box (a TextInput since R9 #487), Ctrl+A moves to the start of the line and opens nothing', async () => {
    const view = await openPRList()
    await press(ENTER)
    await waitForExpectation(() => expect(plain(view)).toMatch(/\[VIEW\]/), { timeout: 3000 })
    await press('/')
    await waitForExpectation(() => expect(plain(view)).toMatch(/\[Enter\] apply/), { timeout: 3000 })
    await settle(view)
    expect(textFieldFocused()).toBe(true)
    await press('q', 'z', CTRL_A, 'x')
    await settle(view)
    expect(plain(view)).toContain('xqz')
    expect(plain(view)).not.toContain('AI Assistant')
  })

  it('Space a still opens the AI assistant', async () => {
    const view = await openPRList()
    await press(' ', 'a')
    await waitForExpectation(() => expect(plain(view)).toContain('AI Assistant'), { timeout: 3000 })
  })
})

// Files that render a TextInput the e2e table above cannot reach with the canned fixtures.
// They are covered by the unit tests above (the claim is in TextInput itself, not in the file).
const NOT_REACHABLE = {
  'src/features/settings/index.jsx': 'the page-size editor (settings-pane.e2e covers typing into it)',
  'src/features/prs/NewPRDialogView.jsx': 'needs a local git checkout of the repo',
  'src/features/prs/ConflictView.jsx': 'needs a local merge in progress',
  'src/features/prs/comments.jsx': 'needs a review thread in the fixture',
  'src/features/prs/diff/render.jsx': 'find, go-to-line and compose run under the diff dialog claim (diff/state.test.jsx)',
  'src/features/prs/diff/drafts-view.jsx': 'the draft edit field opens from the diff drafts list (drafts-view.test.jsx asserts the input claim)',
  'src/features/logs/index.jsx': 'debug-only view (LAZYHUB_DEBUG=1)',
  'src/features/branches/index.jsx': 'new-branch needs a local checkout',
  'src/components/AIReviewPane.jsx': 'needs an AI provider',
  'src/components/AIAssistant.jsx': 'the prompt field needs an AI API key (the overlay claims overlay anyway)',
  'src/components/dialogs/OptionPicker.jsx': 'the merge message step needs a mergeable fixture PR',
}

function sources(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) { if (name !== 'test') sources(path, out) }
    else if (/\.jsx?$/.test(name) && !/\.test\./.test(name)) out.push(path)
  }
  return out
}

describe('every file with a text box is accounted for', () => {
  it('each <TextInput> site is in the e2e table or in NOT_REACHABLE', () => {
    const sites = sources('src').filter(f => /<TextInput\b/.test(readFileSync(f, 'utf8'))).sort()
    const covered = new Set([...TEXT_BOXES.map(b => b.file), ...Object.keys(NOT_REACHABLE)])
    expect(sites.filter(f => !covered.has(f))).toEqual([])
    expect([...covered].filter(f => !sites.includes(f))).toEqual([])
  })

  it('TextInput is the one shared text field and it claims the input scope', () => {
    const src = readFileSync('src/utils.js', 'utf8')
    const body = src.slice(src.indexOf('export function TextInput'))
    expect(body.slice(0, 400)).toMatch(/useTextFieldScope\(!!focus\)/)
  })
})
