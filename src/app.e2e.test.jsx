import React, { useState } from 'react'
import { Text, useInput } from 'ink'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { sendInput } from './test/input-bus.js'
import { InputDriver } from './test/input-driver.jsx'
import { disarmPrefix, getArmedPrefix } from './config/keymap.js'
import { App, AppRoot } from './app.jsx'
import { registerExplorerHandler } from './shell/explorerChords.js'
import { CHORD_WINDOW_MS } from './shell/useChords.js'
import { useKeyScope } from './keyscope.js'
import { renderWithProviders, flush, cleanup, waitForExpectation } from './test/test-helpers.jsx'

const exitSpy = vi.hoisted(() => vi.fn())
const paletteProps = vi.hoisted(() => ({ current: null }))
const switcherProps = vi.hoisted(() => ({ current: null }))
const ipcNavigate = vi.hoisted(() => ({ current: null }))

vi.mock('ink', async () => {
  const React = await import('react')
  const actual = await vi.importActual('ink')
  return {
    ...actual,
    useApp: () => ({ exit: exitSpy }),
    useInput: (await import('./test/input-bus.js')).mockUseInput(React),
  }
})

vi.mock('./config.js', async () => {
  const actual = await vi.importActual('./config.js')
  const base = actual.loadConfig()
  return {
    ...actual,
    loadConfig: () => ({
      ...base,
      panes: ['prs', 'issues', 'branches', 'actions', 'notifications'],
      defaultPane: 'prs',
    }),
  }
})

vi.mock('./hooks/useLayout.js', () => ({
  useLayout: () => ({
    cols: 120,
    rows: 30,
    sidebarWidth: 18,
    previewWidth: 40,
    borderStyle: 'round',
    compactFooter: false,
    showSidebar: false,
    showPreview: false,
    listHeight: 12,
  }),
}))

vi.mock('./ipc.js', () => ({
  setIPCState: () => {},
  setIPCNavigate: fn => { ipcNavigate.current = fn },
  emitIPC: () => {},
  startIPC: () => '/tmp/lazyhub.sock',
}))

vi.mock('./components/Sidebar.jsx', () => ({ Sidebar: () => <Text>SIDEBAR</Text> }))
vi.mock('./components/TabStrip.jsx', () => ({ TabStrip: () => <Text>TABS</Text> }))
vi.mock('./components/Toaster.jsx', () => ({ Toaster: () => null }))
vi.mock('./components/StatusBar.jsx', () => ({ StatusBar: ({ pane, mode }) => <Text>{`STATUS ${pane} ${mode}`}</Text> }))
vi.mock('./components/FooterKeys.jsx', () => ({ FooterKeys: () => null }))
vi.mock('./components/ErrorBoundary.jsx', () => ({ ErrorBoundary: ({ children }) => children }))
vi.mock('./components/AIAssistant.jsx', () => ({ AIAssistant: () => <Text>AI</Text> }))
vi.mock('./components/CommandPalette.jsx', () => ({
  CommandPalette: (props) => { paletteProps.current = props; return <Text>PALETTE</Text> },
}))
vi.mock('./features/onboarding/Onboarding.jsx', () => ({
  RepoSwitcher: (props) => { switcherProps.current = props; return <Text>REPO PICKER</Text> },
}))
vi.mock('./components/CustomPane.jsx', () => ({ CustomPane: () => <Text>CUSTOM</Text> }))
vi.mock('./features/tabs/view.jsx', () => ({ TabView: () => <Text>TAB VIEW</Text> }))
vi.mock('./features/issues/list.jsx', () => ({ IssueList: () => <Text>ISSUES LIST</Text> }))
vi.mock('./features/issues/detail.jsx', () => ({ IssueDetail: ({ issueNumber }) => <Text>{`ISSUE DETAIL ${issueNumber}`}</Text> }))
vi.mock('./features/branches/index.jsx', () => ({ BranchList: () => <Text>BRANCHES LIST</Text> }))
vi.mock('./features/actions/index.jsx', () => ({ ActionList: () => <Text>ACTIONS LIST</Text> }))
vi.mock('./features/settings/index.jsx', () => ({ SettingsPane: () => <Text>SETTINGS PANE</Text> }))
vi.mock('./features/logs/index.jsx', () => ({ LogPane: () => <Text>LOGS</Text> }))
vi.mock('./features/notifications/index.jsx', () => ({ NotificationList: () => <Text>NOTIFICATIONS LIST</Text> }))
vi.mock('./features/prs/comments.jsx', () => ({ PRComments: ({ prNumber }) => <Text>{`COMMENTS ${prNumber}`}</Text> }))
vi.mock('./features/prs/ConflictView.jsx', () => ({ ConflictView: ({ pr }) => <Text>{`CONFLICT ${pr.number}`}</Text> }))
vi.mock('./features/prs/list.jsx', () => ({
  PRList: ({ repo, onSelectPR, onOpenDiff }) => {
    const [dialog, setDialog] = useState(false)
    useKeyScope('dialog', dialog)
    useInput((input) => {
      if (input === 'x') setDialog(true)
      if (input === 'o') onSelectPR({ number: 7, title: 'Open detail' })
      if (input === 'd') onOpenDiff({ number: 9, title: 'Open diff' })
    })
    return <Text>{`PRS LIST ${repo}`}</Text>
  },
}))
vi.mock('./features/prs/detail.jsx', () => ({
  PRDetail: ({ repo, prNumber }) => <Text>{`PR DETAIL ${prNumber} ${repo}`}</Text>,
}))
vi.mock('./features/prs/diff.jsx', () => ({
  PRDiff: ({ prNumber }) => <Text>{`PR DIFF ${prNumber}`}</Text>,
}))


describe('App shell user flows', () => {
  afterEach(() => {
    cleanup()
    disarmPrefix()
  })

  it('opens PR detail from the list', async () => {
    const view = renderWithProviders(
      <>
        <App repo="owner/repo" />
        <InputDriver events={[{ input: 'o' }]} />
      </>
    )

    await flush(20)
    expect(view.lastFrame()).toContain('PR DETAIL 7')
  })

  it('opens PR diff from the list', async () => {
    const view = renderWithProviders(
      <>
        <App repo="owner/repo" />
        <InputDriver events={[{ input: 'd' }]} />
      </>
    )

    await flush(20)
    expect(view.lastFrame()).toContain('PR DIFF 9')
  })

  it('opens the help overlay from the shell', async () => {
    const view = renderWithProviders(
      <>
        <App repo="owner/repo" />
        <InputDriver events={[{ input: '?' }]} />
      </>
    )

    await flush(20)
    expect(view.lastFrame()).toContain('Keyboard Reference')
  })

  it.each([1, 2, 3, 4, 5])('q closes the help overlay opened from pane %i, Esc still does, and neither quits (#760)', async (n) => {
    exitSpy.mockClear()
    const view = renderWithProviders(<App repo="owner/repo" />)
    await flush(20)
    await sendInput(String(n))
    await flush(20)
    const status = view.lastFrame().split('\n').find(l => l.startsWith('STATUS'))
    for (const close of [['q', {}], ['', { escape: true }]]) {
      await sendInput('?')
      await waitForExpectation(() => expect(view.lastFrame()).toContain('Keyboard Reference'))
      await sendInput(close[0], close[1])
      await waitForExpectation(() => expect(view.lastFrame()).not.toContain('Keyboard Reference'))
      expect(view.lastFrame().split('\n').find(l => l.startsWith('STATUS'))).toBe(status)
    }
    expect(exitSpy).not.toHaveBeenCalled()
  })

  it('help overlay rows have unique React keys even when two actions share a key (B-88)', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      const view = renderWithProviders(
        <>
          <App repo="owner/repo" />
          <InputDriver events={[{ input: '?' }]} />
        </>
      )
      await flush(20)
      expect(view.lastFrame()).toContain('Keyboard Reference')
      const dupKeyWarnings = errSpy.mock.calls.filter(c => String(c[0]).includes('two children with the same key'))
      expect(dupKeyWarnings).toEqual([])
    } finally {
      errSpy.mockRestore()
    }
  })

  it('Esc on a top-level list does not quit; q does', async () => {
    exitSpy.mockClear()
    renderWithProviders(
      <>
        <App repo="owner/repo" />
        <InputDriver events={[{ input: '', key: { escape: true } }]} />
      </>
    )
    await flush(20)
    expect(exitSpy).not.toHaveBeenCalled()
    cleanup()

    renderWithProviders(
      <>
        <App repo="owner/repo" />
        <InputDriver events={[{ input: 'q' }]} />
      </>
    )
    await waitForExpectation(() => expect(exitSpy).toHaveBeenCalledTimes(1))
  })

  it('Esc still steps back from detail to the list', async () => {
    const view = renderWithProviders(
      <>
        <App repo="owner/repo" />
        <InputDriver events={[{ input: 'o' }]} />
      </>
    )
    await waitForExpectation(() => expect(view.lastFrame()).toContain('PR DETAIL 7'))
    await sendInput('', { escape: true })
    await waitForExpectation(() => expect(view.lastFrame()).toContain('PRS LIST'))
  })

  it('number keys jump to the Nth active pane from list views only', async () => {
    const view = renderWithProviders(<App repo="owner/repo" />)
    await flush(20)
    // panes in this harness: prs, issues, branches, actions, notifications
    await sendInput('2')
    await waitForExpectation(() => expect(view.lastFrame()).toContain('ISSUES LIST'))
    await sendInput('5')
    await waitForExpectation(() => expect(view.lastFrame()).toContain('NOTIFICATIONS LIST'))
    await sendInput('4')
    await waitForExpectation(() => expect(view.lastFrame()).toContain('ACTIONS LIST'))
    await sendInput('3')
    await waitForExpectation(() => expect(view.lastFrame()).toContain('BRANCHES LIST'))
    await sendInput('1')
    await waitForExpectation(() => expect(view.lastFrame()).toContain('PRS LIST'))
    await sendInput('9') // out of range: ignored
    await flush(10)
    expect(view.lastFrame()).toContain('PRS LIST')
  })

  it('number keys do nothing in a detail view (#450)', async () => {
    const view = renderWithProviders(<App repo="owner/repo" />)
    await flush(20)
    await sendInput('o')
    await waitForExpectation(() => expect(view.lastFrame()).toContain('PR DETAIL 7'))
    await sendInput('2')
    await flush(30)
    expect(view.lastFrame()).toContain('PR DETAIL 7')
    expect(view.lastFrame()).not.toContain('ISSUES LIST')
  })

  it('a digit after the <Space> leader does not jump panes (#450)', async () => {
    const view = renderWithProviders(<App repo="owner/repo" />)
    await flush(20)
    await sendInput(' ')
    await flush(20)
    await sendInput('2')
    await flush(30)
    expect(view.lastFrame()).toContain('PRS LIST')
    expect(view.lastFrame()).not.toContain('ISSUES LIST')
  })

  it('help lists 1-9 under the list view keys, not under global keys in a detail view (#450)', async () => {
    const view = renderWithProviders(<App repo="owner/repo" />)
    await flush(20)
    await sendInput('?')
    await waitForExpectation(() => expect(view.lastFrame()).toContain('Keyboard Reference'))
    expect(view.lastFrame()).toMatch(/1-9\s+jump to pane/)
    await sendInput('', { escape: true })
    await flush(20)
    await sendInput('o')
    await waitForExpectation(() => expect(view.lastFrame()).toContain('PR DETAIL 7'))
    await sendInput('?')
    await waitForExpectation(() => expect(view.lastFrame()).toContain('Keyboard Reference'))
    expect(view.lastFrame()).not.toMatch(/1-9\s+jump to pane/)
  })

  it('number keys do nothing while a pane dialog (search, pickers) is open', async () => {
    const view = renderWithProviders(<App repo="owner/repo" />)
    await flush(20)
    await sendInput('x') // mock PRList reports an open dialog, as list search does
    await sendInput('2')
    await flush(10)
    expect(view.lastFrame()).toContain('PRS LIST')
  })

  it('number keys do nothing while the help overlay is open', async () => {
    const view = renderWithProviders(<App repo="owner/repo" />)
    await flush(20)
    await sendInput('?')
    await waitForExpectation(() => expect(view.lastFrame()).toContain('Keyboard Reference'))
    await sendInput('2')
    await flush(10)
    await sendInput('', { escape: true })
    expect(view.lastFrame()).toContain('PRS LIST')
  })

  it('g opens a which-key popup and g i jumps to Issues', async () => {
    const view = renderWithProviders(<App repo="owner/repo" />)
    await flush(20)

    await sendInput('g')
    await waitForExpectation(() => expect(view.lastFrame()).toContain('go to / prefix'))
    expect(view.lastFrame()).toContain('issues')
    expect(getArmedPrefix()).not.toBeNull()

    await sendInput('i')
    await waitForExpectation(() => expect(view.lastFrame()).toContain('ISSUES LIST'))
    expect(view.lastFrame()).not.toContain('go to / prefix')
    expect(getArmedPrefix()).toBeNull()
  })

  it('Esc cancels a pending g prefix without navigating', async () => {
    const view = renderWithProviders(<App repo="owner/repo" />)
    await flush(20)
    await sendInput('g')
    await waitForExpectation(() => expect(view.lastFrame()).toContain('go to / prefix'))
    await sendInput('', { escape: true })
    await waitForExpectation(() => expect(view.lastFrame()).not.toContain('go to / prefix'))
    expect(view.lastFrame()).toContain('PRS LIST')
    expect(getArmedPrefix()).toBeNull()
  })

  describe('Ctrl+W chord prefix (#788)', () => {
    const ctrlW = () => sendInput('w', { ctrl: true })

    it('Ctrl+W arms a which-key prefix and Ctrl+W h reaches the explorer once', async () => {
      const seen = []
      const off = registerExplorerHandler(id => seen.push(id))
      const view = renderWithProviders(<App repo="owner/repo" />)
      await flush(20)
      await ctrlW()
      await waitForExpectation(() => expect(view.lastFrame()).toContain('Ctrl+W'))
      expect(getArmedPrefix()?.prefix).toBe('Ctrl+W')
      await sendInput('h')
      await waitForExpectation(() => expect(seen).toEqual(['go.explorer-left']))
      expect(getArmedPrefix()).toBeNull()
      await sendInput('h')
      await flush(5)
      expect(seen).toEqual(['go.explorer-left'])
      off()
    })

    it('Esc cancels it and nothing fires', async () => {
      const seen = []
      const off = registerExplorerHandler(id => seen.push(id))
      renderWithProviders(<App repo="owner/repo" />)
      await flush(20)
      await ctrlW()
      await waitForExpectation(() => expect(getArmedPrefix()).not.toBeNull())
      await sendInput('', { escape: true })
      await waitForExpectation(() => expect(getArmedPrefix()).toBeNull())
      await sendInput('h')
      await flush(5)
      expect(seen).toEqual([])
      off()
    })

    it('an unknown continuation is swallowed: no action, no pane navigation', async () => {
      const seen = []
      const off = registerExplorerHandler(id => seen.push(id))
      const view = renderWithProviders(<App repo="owner/repo" />)
      await flush(20)
      await ctrlW()
      await waitForExpectation(() => expect(getArmedPrefix()).not.toBeNull())
      await sendInput('b')
      await flush(5)
      expect(getArmedPrefix()).toBeNull()
      expect(seen).toEqual([])
      expect(view.lastFrame()).toContain('PRS LIST')
      await sendInput('h')
      await flush(5)
      expect(seen).toEqual([])
      off()
    })

    it('times out like the g chord', async () => {
      const off = registerExplorerHandler(() => {})
      renderWithProviders(<App repo="owner/repo" />)
      await flush(20)
      await ctrlW()
      await waitForExpectation(() => expect(getArmedPrefix()).not.toBeNull())
      await waitForExpectation(() => expect(getArmedPrefix()).toBeNull(), { timeout: CHORD_WINDOW_MS + 1500 })
      off()
    })

    it('does nothing where no explorer is registered: no prefix armed, no popup', async () => {
      const view = renderWithProviders(<App repo="owner/repo" />)
      await flush(20)
      await ctrlW()
      await flush(30)
      expect(getArmedPrefix()).toBeNull()
      expect(view.lastFrame()).not.toContain('explorer')
      expect(view.lastFrame()).not.toContain('Ctrl+W')
    })

    it('a focus change that is not a key (an editor navigate) cancels it', async () => {
      const seen = []
      const off = registerExplorerHandler(id => seen.push(id))
      renderWithProviders(<App repo="owner/repo" />)
      await flush(20)
      await ctrlW()
      await waitForExpectation(() => expect(getArmedPrefix()).not.toBeNull())
      ipcNavigate.current({ issueNumber: 3 })
      await waitForExpectation(() => expect(getArmedPrefix()).toBeNull(), { timeout: 400 })
      await sendInput('h')
      await flush(5)
      expect(seen).toEqual([])
      off()
    })
  })

  it('g p returns to Pull Requests from another pane', async () => {
    const view = renderWithProviders(<App repo="owner/repo" />)
    await flush(20)
    await sendInput('g')
    await sendInput('b')
    await waitForExpectation(() => expect(view.lastFrame()).toContain('BRANCHES LIST'))
    await sendInput('g')
    await sendInput('p')
    await waitForExpectation(() => expect(view.lastFrame()).toContain('PRS LIST'))
  })

  it('palette "go to PR/issue #N" opens that item, not just the list (B-87)', async () => {
    const view = renderWithProviders(<App repo="owner/repo" />)
    await flush(20)
    await sendInput(':')
    await waitForExpectation(() => expect(view.lastFrame()).toContain('PALETTE'))
    paletteProps.current.onNavigate({ pane: 'issues', view: 'detail', itemNumber: 17 })
    await waitForExpectation(() => expect(view.lastFrame()).toContain('ISSUE DETAIL 17'))
    await flush(20)

    await sendInput('', { escape: true })
    await waitForExpectation(() => expect(view.lastFrame()).toContain('ISSUES LIST'))
    await sendInput(':')
    await waitForExpectation(() => expect(view.lastFrame()).toContain('PALETTE'))
    paletteProps.current.onNavigate({ pane: 'prs', view: 'diff', itemNumber: 42 })
    await waitForExpectation(() => expect(view.lastFrame()).toContain('PR DIFF 42'))
  })

  it('palette "Switch repository" opens the picker; choosing a repo hands it to the app, cancel changes nothing (#466)', async () => {
    const onSwitchRepo = vi.fn()
    const view = renderWithProviders(<App repo="owner/repo" onSwitchRepo={onSwitchRepo} />)
    await flush(20)
    await sendInput(':')
    await waitForExpectation(() => expect(view.lastFrame()).toContain('PALETTE'))
    paletteProps.current.context.onSwitchRepo()
    paletteProps.current.onClose()
    await waitForExpectation(() => expect(view.lastFrame()).toContain('REPO PICKER'))
    switcherProps.current.onDone({ status: 'cancelled' })
    await waitForExpectation(() => expect(view.lastFrame()).toContain('PRS LIST'))
    expect(onSwitchRepo).not.toHaveBeenCalled()

    await sendInput(':')
    await waitForExpectation(() => expect(view.lastFrame()).toContain('PALETTE'))
    paletteProps.current.context.onSwitchRepo()
    await waitForExpectation(() => expect(view.lastFrame()).toContain('REPO PICKER'))
    switcherProps.current.onDone({ status: 'completed', repo: 'owner/repo' }) // the current repo: no remount
    switcherProps.current.onDone({ status: 'completed', repo: 'acme/other' })
    await waitForExpectation(() => expect(onSwitchRepo).toHaveBeenCalledExactlyOnceWith('acme/other'))
  })

  it('AppRoot: switching repo remounts onto the new repo, drops the old item and the launch deep link (#466)', async () => {
    const saved = Object.fromEntries(['GHUI_REPO', 'GHUI_PR', 'GHUI_ISSUE', 'GHUI_VIEW'].map(k => [k, process.env[k]]))
    Object.assign(process.env, { GHUI_REPO: 'a/b', GHUI_PR: '42', GHUI_VIEW: 'detail', GHUI_ISSUE: '7' })
    try {
      const view = renderWithProviders(<AppRoot initialRepo="a/b" />)
      await waitForExpectation(() => expect(view.lastFrame()).toContain('PR DETAIL 42 a/b'))
      await sendInput('', { escape: true })
      await sendInput(':')
      await waitForExpectation(() => expect(view.lastFrame()).toContain('PALETTE'))
      paletteProps.current.context.onSwitchRepo()
      await waitForExpectation(() => expect(view.lastFrame()).toContain('REPO PICKER'))
      switcherProps.current.onDone({ status: 'completed', repo: 'c/d' })
      await waitForExpectation(() => expect(view.lastFrame()).toContain('c/d'))
      const frame = view.lastFrame()
      expect(frame).toContain('PRS LIST c/d')
      expect(frame).not.toContain('a/b')
      expect(frame).not.toContain('PR DETAIL')
      expect(process.env.GHUI_REPO).toBe('c/d')
      expect([process.env.GHUI_PR, process.env.GHUI_ISSUE, process.env.GHUI_VIEW]).toEqual([undefined, undefined, undefined])
    } finally {
      for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v }
    }
  })

  it('unmounting App (a repo switch) disarms the which-key prefix and clears its timers (#466)', async () => {
    const view = renderWithProviders(<App repo="owner/repo" />)
    await flush(20)
    await sendInput('g')
    await waitForExpectation(() => expect(getArmedPrefix()).not.toBeNull())
    view.unmount()
    await flush(10)
    expect(getArmedPrefix()).toBeNull()
  })

  it('opens settings from the shell', async () => {
    const view = renderWithProviders(
      <>
        <App repo="owner/repo" />
        <InputDriver events={[{ input: ',' }]} />
      </>
    )

    await flush(20)
    expect(view.lastFrame()).toContain('SETTINGS PANE')
  })
})
