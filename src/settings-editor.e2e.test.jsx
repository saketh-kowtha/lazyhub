/**
 * settings-editor.e2e.test.jsx — `e` opens lazyhub.toml at the row's key, then reloads and lists problems
 * (epic #900, T5). The editor is a fake that records its argument array and may edit the file; the loader
 * path is a temp file, so the real ~/.config/lazyhub is never touched.
 */

import React from 'react'
import { Text } from 'ink'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { sendInput } from './test/input-bus.js'
import { SettingsPane } from './features/settings/index.jsx'
import { useConfig } from './config/index.js'
import { renderWithProviders, flush, cleanup, waitForExpectation } from './test/test-helpers.jsx'

const state = vi.hoisted(() => ({ file: '', calls: /** @type {any[]} */ ([]), edit: /** @type {null | (() => void)} */ (null), result: { ok: true } }))

vi.mock('ink', async () => {
  const React = await import('react')
  const actual = await vi.importActual('ink')
  return { ...actual, useInput: (await import('./test/input-bus.js')).mockUseInput(React) }
})

vi.mock('./config/loader.js', async () => {
  const actual = await vi.importActual('./config/loader.js')
  return {
    ...actual,
    get USER_CONFIG_PATH() { return state.file },
    loadConfig: (opts = {}) => actual.loadConfig({ ...opts, configPath: state.file }),
  }
})

vi.mock('./services/platform.js', async () => {
  const actual = await vi.importActual('./services/platform.js')
  return {
    ...actual,
    runEditorBlocking: (cmd, args) => { state.calls.push({ cmd, args }); state.edit?.(); return state.result },
  }
})

const SEED = `# mine
[layout]
sidebar_width = 30

[[tabs]]
id = "mine"
`
let dir
let savedEditor

const read = () => readFileSync(state.file, 'utf8')
const type = async (text) => { for (const ch of text) await sendInput(ch) }
const enter = () => sendInput('', { return: true })
const esc = () => sendInput('', { escape: true })

async function goTo(pathText) {
  await sendInput('/')
  await type(pathText)
  await enter()
  await flush(10)
}

function Probe() {
  const cfg = useConfig()
  return <Text>{`PROBE sidebar_width=${cfg.layout?.sidebar_width}`}</Text>
}

const mount = () => renderWithProviders(<><SettingsPane onBack={() => {}} width={110} listHeight={30} /><Probe /></>, { columns: 110 })

beforeEach(() => {
  savedEditor = { VISUAL: process.env.VISUAL, EDITOR: process.env.EDITOR }
  delete process.env.VISUAL
  process.env.EDITOR = 'vim'
  dir = mkdtempSync(join(tmpdir(), 'lazyhub-settings-editor-'))
  state.file = join(dir, 'lazyhub.toml')
  state.calls = []
  state.edit = null
  state.result = { ok: true }
  writeFileSync(state.file, SEED)
})

afterEach(() => {
  cleanup()
  for (const [k, v] of Object.entries(savedEditor)) { if (v === undefined) delete process.env[k]; else process.env[k] = v }
  rmSync(dir, { recursive: true, force: true })
})

describe('e opens lazyhub.toml at the row', () => {
  it('runs the editor with an argument array at the key line, and the file is untouched by lazyhub', async () => {
    mount()
    await flush(40)
    await goTo('layout.sidebar_width')
    await sendInput('e')
    await waitForExpectation(() => expect(state.calls).toHaveLength(1))
    expect(state.calls[0]).toEqual({ cmd: 'vim', args: ['+3', state.file] })
    expect(read()).toBe(SEED)
  })

  it('works on a read-only row (it is the user file), and on a list row', async () => {
    mount()
    await flush(40)
    await goTo('tabs.mine')
    await sendInput('e')
    await waitForExpectation(() => expect(state.calls).toHaveLength(1))
    expect(state.calls[0].args).toEqual(['+5', state.file])
    await esc()
    await goTo('agent.default_scope')
    await sendInput('e')
    await waitForExpectation(() => expect(state.calls).toHaveLength(2))
    expect(read()).toBe(SEED)
  })

  it('a key that is not in the file opens at its section and says so; nothing is inserted', async () => {
    const view = mount()
    await flush(40)
    await goTo('layout.sidebar')
    await sendInput('j')
    await sendInput('e')
    await waitForExpectation(() => expect(view.lastFrame()).toContain('[layout] has no sidebar yet'))
    expect(state.calls[0].args[0]).toBe('+2')
    expect(read()).toBe(SEED)
  })

  it('a missing table opens at the end of the file', async () => {
    const view = mount()
    await flush(40)
    await goTo('diff.default_view')
    await sendInput('e')
    await waitForExpectation(() => expect(view.lastFrame()).toContain('[diff] not in your file yet'))
    expect(state.calls[0].args[0]).toBe(`+${SEED.split('\n').length}`)
    expect(read()).toBe(SEED)
  })

  it('creates the file from the commented defaults only when it is absent', async () => {
    rmSync(state.file)
    mount()
    await flush(40)
    await goTo('layout.sidebar_width')
    await sendInput('e')
    await waitForExpectation(() => expect(state.calls).toHaveLength(1))
    expect(existsSync(state.file)).toBe(true)
    expect(read()).toContain('# sidebar_width')
  })
})

describe('after the editor closes', () => {
  it('reloads the app config, so a valid edit shows at once', async () => {
    const view = mount()
    await flush(40)
    await goTo('layout.sidebar_width')
    state.edit = () => writeFileSync(state.file, SEED.replace('= 30', '= 33'))
    await sendInput('e')
    await waitForExpectation(() => expect(view.lastFrame()).toContain('sidebar_width=33'))
    expect(view.lastFrame()).toContain('Reloaded lazyhub.toml')
    expect(view.lastFrame()).not.toContain('problem')
  })

  it('lists each dropped setting with its line and still reloads the rest', async () => {
    const view = mount()
    await flush(40)
    await goTo('layout.sidebar_width')
    state.edit = () => writeFileSync(state.file, '[layout]\nsidebar_width = 35\n\n[ui]\ncolour = "red"\n')
    await sendInput('e')
    await waitForExpectation(() => expect(view.lastFrame()).toContain('1 problem in lazyhub.toml'))
    expect(view.lastFrame()).toContain('line 5  unknown key "colour" in [ui]')
    expect(view.lastFrame()).toContain('sidebar_width=35')
    await esc()
    await waitForExpectation(() => expect(view.lastFrame()).not.toContain('1 problem'))
    expect(view.lastFrame()).toContain('Settings')
  })

  it('a file that is not TOML keeps the previous settings and says so; nothing crashes', async () => {
    const view = mount()
    await flush(40)
    await goTo('layout.sidebar_width')
    state.edit = () => writeFileSync(state.file, '[layout]\nsidebar_width = = 5\n')
    await sendInput('e')
    await waitForExpectation(() => expect(view.lastFrame()).toContain('not valid TOML'))
    expect(view.lastFrame()).toContain('line 2')
    expect(view.lastFrame()).toContain('sidebar_width=30') // the in-memory config did not fall back to defaults
    await enter()
    await waitForExpectation(() => expect(view.lastFrame()).toContain('was not reloaded'))
  })

  it('an editor that fails to run leaves the config alone and says why', async () => {
    const view = mount()
    await flush(40)
    await goTo('layout.sidebar_width')
    state.result = { ok: false, error: 'vim exited with status 1' }
    await sendInput('e')
    await waitForExpectation(() => expect(view.lastFrame()).toContain('vim exited with status 1'))
    expect(view.lastFrame()).toContain('sidebar_width=30')
  })
})
