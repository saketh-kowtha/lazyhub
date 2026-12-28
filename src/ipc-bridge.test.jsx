import React from 'react'
import { render } from 'ink-testing-library'
import { afterEach, describe, expect, it, vi } from 'vitest'

const ipc = vi.hoisted(() => ({ state: null, navigate: null, events: [] }))
vi.mock('./ipc.js', () => ({
  emitIPC: (event, data) => ipc.events.push([event, data]),
  setIPCState: (s) => { ipc.state = s },
  setIPCNavigate: (fn) => { ipc.navigate = fn },
}))

const { ipcSnapshot, navigateTarget, useIPCBridge } = await import('./ipc-bridge.js')

afterEach(() => { ipc.state = null; ipc.navigate = null; ipc.events = [] })

describe('ipcSnapshot', () => {
  it('reports the repo and the open PR or issue', () => {
    expect(ipcSnapshot({ repo: 'o/r', pane: 'prs', view: 'diff', selectedItem: { number: 5 } }))
      .toEqual({ repo: 'o/r', pane: 'prs', view: 'diff', prNumber: 5, issueNumber: null })
    expect(ipcSnapshot({ repo: 'o/r', pane: 'issues', view: 'detail', selectedItem: { number: 8 } }))
      .toMatchObject({ prNumber: null, issueNumber: 8 })
  })

  it('uses the item kind from a dashboard row, and skips items from another repo', () => {
    expect(ipcSnapshot({ repo: 'o/r', pane: 'home', view: 'detail', selectedItem: { number: 3, _kind: 'prs', _repo: 'O/R' } }).prNumber).toBe(3)
    expect(ipcSnapshot({ repo: 'o/r', pane: 'home', view: 'detail', selectedItem: { number: 3, _kind: 'prs', _repo: 'x/y' } }).prNumber).toBe(null)
  })

  it('has no PR without a selection or with a bad number', () => {
    expect(ipcSnapshot({ repo: null, pane: 'prs', view: 'list', selectedItem: null })).toMatchObject({ repo: null, prNumber: null })
    expect(ipcSnapshot({ repo: 'o/r', pane: 'prs', view: 'list', selectedItem: { number: -1 } }).prNumber).toBe(null)
  })
})

describe('navigateTarget', () => {
  it('opens a PR in the requested view, detail by default', () => {
    expect(navigateTarget({ prNumber: 4, view: 'diff' })).toEqual({ pane: 'prs', view: 'diff', item: { number: 4 } })
    expect(navigateTarget({ prNumber: 4 })).toEqual({ pane: 'prs', view: 'detail', item: { number: 4 } })
    expect(navigateTarget({ prNumber: 4, view: 'evil' })).toMatchObject({ view: 'detail' })
  })

  it('opens an issue, and ignores requests that name nothing', () => {
    expect(navigateTarget({ issueNumber: 2 })).toEqual({ pane: 'issues', view: 'detail', item: { number: 2 } })
    expect(navigateTarget({ view: 'diff' })).toBe(null)
    expect(navigateTarget({ prNumber: '4' })).toBe(null)
  })
})

describe('useIPCBridge', () => {
  function Probe(props) { useIPCBridge(props); return null }

  it('publishes the snapshot and routes navigate to the app', async () => {
    const onNavigate = vi.fn()
    const view = render(<Probe repo="o/r" pane="prs" view="detail" selectedItem={{ number: 7 }} onNavigate={onNavigate} />)
    await new Promise(resolve => setTimeout(resolve, 0)) // let the effects run
    expect(ipc.state).toMatchObject({ repo: 'o/r', prNumber: 7 })
    expect(ipc.events.at(-1)).toEqual(['view-changed', ipc.state])
    ipc.navigate({ prNumber: 9, view: 'diff' })
    expect(onNavigate).toHaveBeenCalledWith({ pane: 'prs', view: 'diff', item: { number: 9 } })
    view.unmount()
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(ipc.navigate).toBe(null)
  })
})
