/**
 * src/ipc-bridge.js — what the running app tells editor integrations (Neovim, VS Code) over the IPC socket:
 * the repo, the open view and PR, and how to handle an editor's `navigate` request.
 *
 * The pure parts (ipcSnapshot, navigateTarget) decide; useIPCBridge only publishes them.
 */
import { useEffect } from 'react'
import { emitIPC, setIPCNavigate, setIPCState } from './ipc.js'

const NAV_VIEWS = new Set(['list', 'detail', 'diff', 'comments'])
const posInt = n => Number.isInteger(n) && n > 0 && n < 2 ** 31

/**
 * PURE. The snapshot editors see. An item opened from another repository (a dashboard row) is not reported
 * as the open PR: an editor would anchor its comments and diagnostics to the wrong checkout.
 *
 * @param {{repo?: string|null, pane?: string, view?: string, selectedItem?: any}} app
 */
export function ipcSnapshot({ repo, pane, view, selectedItem }) {
  const kind = selectedItem?._kind ?? (pane === 'prs' || pane === 'issues' ? pane : null)
  const local = !selectedItem?._repo || String(selectedItem._repo).toLowerCase() === String(repo || '').toLowerCase()
  const number = local && posInt(selectedItem?.number) ? selectedItem.number : null
  return {
    repo: repo || null,
    pane: pane ?? null,
    view: view ?? null,
    prNumber: kind === 'prs' ? number : null,
    issueNumber: kind === 'issues' ? number : null,
  }
}

/**
 * PURE. An editor's navigate request -> the app transition, or null when it names nothing to open.
 *
 * @param {{view?: string, prNumber?: number, issueNumber?: number}} msg
 * @returns {{pane: 'prs'|'issues', view: string, item: {number: number}}|null}
 */
export function navigateTarget(msg) {
  if (posInt(msg?.prNumber)) {
    return { pane: 'prs', view: NAV_VIEWS.has(msg.view) && msg.view !== 'list' ? msg.view : 'detail', item: { number: msg.prNumber } }
  }
  if (posInt(msg?.issueNumber)) return { pane: 'issues', view: 'detail', item: { number: msg.issueNumber } }
  return null
}

/**
 * Publish the app's snapshot on every change and route editor navigate requests to `onNavigate`.
 *
 * @param {{repo?: string|null, pane?: string, view?: string, selectedItem?: any,
 *          onNavigate: (target: {pane: string, view: string, item: {number: number}}) => void}} props
 */
export function useIPCBridge({ repo, pane, view, selectedItem, onNavigate }) {
  useEffect(() => {
    const snapshot = ipcSnapshot({ repo, pane, view, selectedItem })
    setIPCState(snapshot)
    emitIPC('view-changed', snapshot)
  }, [repo, pane, view, selectedItem])

  useEffect(() => {
    setIPCNavigate(msg => {
      const target = navigateTarget(msg)
      if (target) onNavigate(target)
    })
    return () => setIPCNavigate(null)
  }, [onNavigate])
}
