// Proof tests for R7 (#485), copied from the 2026-10-30 audit (branch audit/2026-10-30-proofs,
// src/keys.audit.test.jsx "declared-but-dead keys", src/palette-keys.audit.test.js and
// src/components/Sidebar.audit.test.jsx, #474) and kept as regression tests: real <App/>, real
// executor + runGh + useGh, fake `gh` behind a mocked execa.
// The audit's "AUDIT FAIL" cases asserted the defect; these assert the fix. Where #511 fixed a
// lying hint by naming the bound key instead of binding the advertised one, the proof checks
// that the hint now names the bound key and that the key works. Each adaptation is commented.
import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { sendInput } from './test/input-bus.js'
import { App } from './app.jsx'
import { getGhCallHistory } from './executor.js'
import { renderWithProviders, flush, cleanup, waitForExpectation } from './test/test-helpers.jsx'

const fake = vi.hoisted(() => ({ calls: [], respond: null }))

vi.mock('ink', async () => {
  const React = await import('react')
  const actual = await vi.importActual('ink')
  return { ...actual, useApp: () => ({ exit: () => {} }), useInput: (await import('./test/input-bus.js')).mockUseInput(React) }
})
vi.mock('./hooks/useLayout.js', () => ({
  useLayout: () => ({ cols: 120, rows: 40, sidebarWidth: 18, previewWidth: 40, borderStyle: 'round', compactFooter: false, showSidebar: false, showPreview: false, listHeight: 20, tooSmall: false, minCols: 50, minRows: 15 }),
}))
vi.mock('./ipc.js', () => ({ emitIPC: () => {}, setIPCState: () => {}, setIPCNavigate: () => {}, startIPC: () => '/tmp/x.sock' }))
vi.mock('./editor.js', () => ({ openInEditor: vi.fn(async () => {}), editorLabel: 'Editor' }))
// Nothing here may reach the real `gh`, `open`, `xdg-open` or `pbcopy`: every spawn lands in this fake.
vi.mock('execa', () => ({
  execa: (cmd, args = []) => {
    fake.calls.push([cmd, ...args])
    const out = cmd === 'gh' ? fake.respond(args) : ''
    const p = Promise.resolve(out).then(o => (o && o.__fail
      ? { exitCode: 1, stdout: '', stderr: o.__fail }
      : { exitCode: 0, stdout: typeof o === 'string' ? o : JSON.stringify(o), stderr: '' }))
    p.stdin = { write() {}, end() {} }
    return p
  },
}))

const PR = {
  number: 42, title: 'Stabilize parser', body: 'body', state: 'OPEN', isDraft: false, mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN',
  baseRefName: 'main', headRefName: 'feature/x', headRefOid: 'a'.repeat(40), url: 'https://example.test/pr/42', files: [{ path: 'a.js' }],
  labels: [{ name: 'bug', color: 'ff0000' }], assignees: [{ login: 'alice' }], reviews: [], reviewRequests: [], statusCheckRollup: [],
  author: { login: 'bob' }, autoMergeRequest: null, updatedAt: '2026-01-01T00:00:00Z', additions: 1, deletions: 1, changedFiles: 1,
}
const ISSUE = { number: 7, title: 'Parser crashes', state: 'OPEN', author: { login: 'bob' }, labels: [], assignees: [], updatedAt: '2026-01-01T00:00:00Z', body: 'b', milestone: null, comments: [], url: 'https://example.test/issues/7' }
const gqlNode = { __typename: 'PullRequest', ...PR, labels: { nodes: PR.labels }, assignees: { nodes: PR.assignees }, reviewRequests: { nodes: [] }, statusCheckRollup: null, reviewDecision: null }
const DIFF = 'diff --git a/a.js b/a.js\n--- a/a.js\n+++ b/a.js\n@@ -1,3 +1,3 @@\n const a = 1\n-const b = 2\n+const b = 3\n const c = 4\n'
const CHECKS = [
  { id: 9001, name: 'CI / test', status: 'completed', conclusion: 'failure', url: 'https://example.test/c/1' },
  { id: 9002, name: 'CI / lint', status: 'completed', conclusion: 'success', url: 'https://example.test/c/2' },
]
const delay = (ms, v) => new Promise(r => setTimeout(() => r(v), ms))

let overrides = {}
function gh(args) {
  const a = args.join(' ')
  for (const [re, v] of Object.entries(overrides)) if (new RegExp(re).test(a)) return typeof v === 'function' ? v() : v
  // Issue list paging (#506) reads the issues through GraphQL search.
  if (args[0] === 'api' && args[1] === 'graphql' && a.includes('is:issue')) return { data: { search: { issueCount: 1, pageInfo: { hasNextPage: false, endCursor: null }, nodes: [{ __typename: 'Issue', ...ISSUE, labels: { nodes: [] }, assignees: { nodes: [] }, comments: { totalCount: 0 } }] } } }
  // Per-file diff (#509): the changed-file list by GraphQL, then the file's patch by REST.
  if (args[0] === 'api' && args[1] === 'graphql' && a.includes('files(first')) return { data: { repository: { pullRequest: { headRefOid: PR.headRefOid, files: { totalCount: 1, pageInfo: { hasNextPage: false, endCursor: null }, nodes: [{ path: 'a.js', additions: 1, deletions: 1, changeType: 'MODIFIED' }] } } } } }
  if (/pulls\/42\/files/.test(a)) return JSON.stringify({ filename: 'a.js', additions: 1, deletions: 1, patch: DIFF.slice(DIFF.indexOf('@@')).trimEnd() })
  if (args[0] === 'api' && args[1] === 'graphql') return a.includes('is:pr') ? { data: { search: { pageInfo: { hasNextPage: false }, nodes: [gqlNode] } } } : { data: {} }
  if (a.startsWith('pr view') && a.includes('headRefOid') && !a.includes('number,title')) return { headRefOid: PR.headRefOid }
  if (a.startsWith('pr view')) return PR
  if (a.startsWith('pr diff')) return DIFF
  if (/check-runs/.test(a)) return CHECKS
  if (a.startsWith('label list')) return [{ name: 'bug', color: 'ff0000' }, { name: 'docs', color: '00ff00' }]
  if (/collaborators/.test(a)) return [{ login: 'alice' }, { login: 'carol' }]
  if (a.startsWith('issue list')) return [ISSUE]
  if (a.startsWith('issue view')) return ISSUE
  if (a.startsWith('run list')) return [{ databaseId: 5, name: 'CI', status: 'completed', conclusion: 'failure', workflowName: 'CI', headBranch: 'main', event: 'push', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', url: 'https://example.test/run/5' }]
  if (/\/branches\?/.test(a)) return [{ name: 'main', protected: true, commit: { sha: 'abc' } }, { name: 'feature/x', protected: false, commit: { sha: 'def' } }]
  if (a.startsWith('api notifications')) return [{ id: '1', unread: true, reason: 'mention', subject: { title: 'Ping', type: 'Issue', url: 'https://api.github.com/repos/o/r/issues/7' }, repository: { fullName: 'o/r', name: 'r' }, updatedAt: '2026-01-01T00:00:00Z' }]
  if (a.startsWith('repo view')) return { name: 'r', owner: { login: 'o' }, defaultBranchRef: { name: 'main' }, squashMergeAllowed: true, viewerPermission: 'ADMIN' }
  return []
}

const ghCalls = () => fake.calls.filter(c => c[0] === 'gh').map(c => c.slice(1).join(' '))
const frame = (v) => v.lastFrame()
const K = {
  tab: ['', { tab: true }], enter: ['', { return: true }], esc: ['', { escape: true }], down: ['', { downArrow: true }],
  ctrl: (c) => [c, { ctrl: true }],
}
const press = async (...keys) => {
  for (const k of keys) {
    if (typeof k === 'string') await sendInput(k)
    else await sendInput(...k)
  }
}

// A fresh repo name per test keeps useGh's in-memory/disk caches from serving a previous test's data.
let repoSeq = 0
async function boot() {
  repoSeq += 1
  const view = renderWithProviders(<App repo={`o/r${repoSeq}`} />)
  await flush(30)
  return view
}
async function openPrList() {
  const view = await boot()
  await press('g', 'p')
  await waitForExpectation(() => expect(frame(view)).toContain('Stabilize parser'))
  return view
}
async function openPrDetail() {
  const view = await openPrList()
  await press(K.enter)
  await waitForExpectation(() => expect(frame(view)).toContain('Description'))
  await flush(60)
  return view
}
// The status bar names the active pane: "<icon> Pull Requests · o/r".
const statusPane = (v) => {
  // Status bar row: " <icon>  <Pane label>  ..." (the repo is replaced by a health banner after gh failures).
  const m = frame(v).match(/^ \S\s{2}(Pull Requests|Issues|Branches|Actions|Notifications|Focus|focus)(?=\s{2})/m)
  if (!m && process.env.AUDIT_DEBUG) console.log(frame(v))
  return m && m[1]
}

beforeEach(() => { fake.calls.length = 0; fake.respond = gh; overrides = {} })
afterEach(() => { cleanup() })


// ───────────────────────────── advertised keys work (#445, #447, #448, #449, #511) ─────────────────────────────
describe('advertised keys work', () => {
  // #445. Adapted: the audit waited for `[R] rerun`; #511 made the checks hint follow the
  // registry, where re-run is Ctrl+R. The advertised key must open the re-run confirm.
  it('#445: checks mode advertises re-run on Ctrl+R, and Ctrl+R asks to re-run the check', async () => {
    const view = await openPrDetail()
    await press('c')
    await waitForExpectation(() => expect(frame(view)).toContain('[Ctrl+R] re-run'))
    expect(frame(view)).not.toContain('[R] rerun')
    await press(K.ctrl('r'))
    await flush(80)
    expect(frame(view)).toMatch(/Re-run check/)
  })

  // #445. Adapted: `[l] annotations` became `[Enter] log`; the advertised key must load the annotations.
  it('#445: checks mode advertises the log on Enter, and Enter loads the check annotations', async () => {
    const view = await openPrDetail()
    await press('c')
    await waitForExpectation(() => expect(frame(view)).toContain('[Enter] log'))
    expect(frame(view)).not.toContain('[l] annotations')
    fake.calls.length = 0
    await press(K.enter)
    await flush(80)
    expect(ghCalls().some(c => /check-runs\/\d+\/annotations/.test(c))).toBe(true)
  })

  // #446 / #511: the chord the which-key popup offers resolves.
  it('#511: diff view `g l` (go to line) opens the go-to-line box', async () => {
    const view = await openPrDetail()
    await press('d')
    await waitForExpectation(() => expect(frame(view)).toContain('const b = 3'))
    await press('g')
    await flush(30)
    await press('l')
    await flush(80)
    expect(frame(view)).toMatch(/go to line/i)
  })

  // #449. Adapted: the popover said `[p] close`, which nothing handled; its hint bar now comes from
  // the registry and ends in `Esc hide` (truncated to `Esc …` in this 40-column popover).
  it('#449: the PR list popover names Esc to hide it, and Esc hides it', async () => {
    const view = await openPrList()
    await waitForExpectation(() => expect(frame(view)).toMatch(/↩ open · a approve · m merge · Esc/))
    expect(frame(view)).not.toContain('[p] close')
    await press(K.esc)
    await flush(80)
    expect(frame(view)).not.toContain('↩ open')
  })

  it('#447: Actions pane lists `/ search` in help, and / opens the search', async () => {
    const view = await boot()
    await press('g', 'a')
    await waitForExpectation(() => expect(frame(view)).toContain('CI'))
    await flush(60)
    await press('?')
    await waitForExpectation(() => expect(frame(view)).toContain('Keyboard Reference'))
    expect(frame(view)).toMatch(/\/\s+.*[Ss]earch/)
    await press('?')
    await flush(40)
    const before = frame(view).replace(/just now|\d+[smh] ago/g, '')
    await press('/')
    await flush(100)
    expect(frame(view).replace(/just now|\d+[smh] ago/g, '')).not.toBe(before)
  })

  it('#448: PR list shows [M]merged in its hint, and M on an open PR is the merged filter, not auto-merge', async () => {
    const view = await openPrList()
    await waitForExpectation(() => expect(frame(view)).toMatch(/\[M\]merged/))
    await press('M')
    await flush(80)
    expect(frame(view)).not.toMatch(/auto-merge/i)
  })

  // #449. Adapted: the footer said `Ctrl+g/G`; it now names the bound Ctrl+T / Ctrl+B, which must work.
  it('#449: pickers advertise Ctrl+T / Ctrl+B for top and bottom, and Ctrl+T goes to the top', async () => {
    const view = await openPrDetail()
    await press('l')
    await waitForExpectation(() => expect(frame(view)).toContain('[Ctrl+T] top'))
    expect(frame(view)).toContain('[Ctrl+B] bottom')
    expect(frame(view)).not.toContain('Ctrl+g/G')
    await press(K.down)
    await flush(30)
    expect(frame(view)).toContain('2/2')
    await press(K.ctrl('t'))
    await flush(50)
    expect(frame(view)).toContain('1/2')
  })

  // #449. Adapted: `<Space> r recent` was a stub and was removed; the leader hint offers only bound chords.
  it('#449: the leader hint offers no `r recent` stub, only chords that are bound', async () => {
    const view = await openPrList()
    await press(' ')
    await waitForExpectation(() => expect(frame(view)).toMatch(/theme/))
    expect(frame(view)).not.toMatch(/\brecent\b/)
  })
})

// ───────────────────────────── palette and sidebar hints (#449) ─────────────────────────────
describe('palette and sidebar key hints (#449)', () => {
  // Adapted: the audit read the raw palette rows; #511 hides a key where it is not bound when the
  // palette filters its rows, so the proof reads the rows the palette shows.
  it('every key hint the palette shows for pr-list / pr-detail is bound in that scope', async () => {
    const { buildActions, filterActions } = await import('./ui/actions.js')
    const { actionScopeMatches } = await import('./config/keymap.js')
    const all = buildActions({ onNavigate() {}, onTheme() {}, onClose() {}, onQuit() {}, themes: [] })
    const bad = []
    for (const context of ['pr-list', 'pr-detail']) {
      for (const a of filterActions(all, '', context, 500)) {
        if (!a.keys.length) continue
        // The registry scope the palette row stands for (REGISTRY_ID in ui/actions.js).
        const scope = a.registryScope
        if (!(scope && (String(scope).split(',').includes('global') || actionScopeMatches(scope, context)))) bad.push(`${a.label} [${a.keys}] in ${context}`)
      }
    }
    expect(bad).toEqual([])
  })

  it('the sidebar footer advertises only keys bound in the default keymap', async () => {
    const { Sidebar } = await import('./components/Sidebar.jsx')
    const { DEFAULT_CONFIG } = await import('./config/schema.js')
    const view = renderWithProviders(
      <Sidebar currentPane="focus" visiblePanes={['focus', 'prs']} paneLabels={{ focus: 'Focus', prs: 'PRs' }} paneIcons={{}} repo="acme/rocket" width={40} height={14} paneCounts={{}} />,
    )
    // Adapted: the audit's \b missed the `?` and `,` keys the footer now shows (`? help · , settings`).
    const hints = [...view.lastFrame().matchAll(/(?:^|\s)([A-Za-z?,])\s+(?:help|cfg|edit|settings)\b/gm)].map(m => m[1])
    const bound = new Set(Object.values(DEFAULT_CONFIG.actions).flatMap(a => a.keys || []))
    expect(hints.length).toBeGreaterThan(0)
    expect(hints.filter(k => !bound.has(k)), view.lastFrame()).toEqual([])
  })
})
