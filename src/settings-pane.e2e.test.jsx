/**
 * settings-pane.e2e.test.jsx — editing, validating and resetting settings from the settings screen
 * (epic #900, T4). The loader path is redirected to a temp file, so the real ~/.config/lazyhub is never
 * touched; every assertion reads the file the writer produced.
 */

import React from 'react'
import { Text } from 'ink'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { sendInput } from './test/input-bus.js'
import { SettingsPane } from './features/settings/index.jsx'
import { useConfig } from './config/index.js'
import { renderWithProviders, flush, cleanup, waitForExpectation } from './test/test-helpers.jsx'

const paths = vi.hoisted(() => ({ file: '' }))

vi.mock('ink', async () => {
  const React = await import('react')
  const actual = await vi.importActual('ink')
  return { ...actual, useInput: (await import('./test/input-bus.js')).mockUseInput(React) }
})

vi.mock('./config/loader.js', async () => {
  const actual = await vi.importActual('./config/loader.js')
  return {
    ...actual,
    get USER_CONFIG_PATH() { return paths.file },
    loadConfig: (opts = {}) => actual.loadConfig({ ...opts, configPath: paths.file }),
  }
})

const SEED = `# my lazyhub config
[app]
mouse = false   # keep the mouse off

[layout]
# width of the sidebar
sidebar_width = 30
sidebar = true

[ai]
anthropic_api_key = "sk-ant-CANARY-KEEP"
`
const ENV = ['LAZYHUB_AI_PROVIDER', 'ANTHROPIC_API_KEY', 'OPENAI_API_KEY', 'NO_COLOR']
let dir
let saved

const read = () => readFileSync(paths.file, 'utf8')
const type = async (text) => { for (const ch of text) await sendInput(ch) }
const enter = () => sendInput('', { return: true })
const esc = () => sendInput('', { escape: true })

/** Filter to one row and keep the filter, so the cursor sits on it. */
async function goTo(pathText) {
  await sendInput('/')
  await type(pathText)
  await enter()
  await flush(10)
}

function Probe() {
  const cfg = useConfig()
  return <Text>{`PROBE sidebar_width=${cfg.layout?.sidebar_width} mouse=${cfg.app?.mouse}`}</Text>
}

function mount(props = {}, context = {}) {
  return renderWithProviders(
    <>
      <SettingsPane onBack={props.onBack ?? (() => {})} width={110} listHeight={30} />
      <Probe />
    </>,
    { columns: 110, appContext: context }
  )
}

beforeEach(() => {
  saved = Object.fromEntries(ENV.map(k => [k, process.env[k]]))
  for (const k of ENV) delete process.env[k]
  dir = mkdtempSync(join(tmpdir(), 'lazyhub-settings-pane-'))
  paths.file = join(dir, 'lazyhub.toml')
  writeFileSync(paths.file, SEED)
})

afterEach(() => {
  cleanup()
  for (const k of ENV) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k] }
  rmSync(dir, { recursive: true, force: true })
})

describe('yes/no rows', () => {
  it('Enter flips the value, writes only that line, tells the app and the row shows file', async () => {
    const setMouseEnabled = vi.fn()
    const view = mount({}, { setMouseEnabled })
    await flush(40)
    await goTo('app.mouse')
    await enter()
    await waitForExpectation(() => expect(read()).toBe(SEED.replace('mouse = false ', 'mouse = true ')))
    expect(setMouseEnabled).toHaveBeenCalledWith(true)
    await waitForExpectation(() => expect(view.lastFrame()).toContain('Saved Mouse: on'))
    expect(view.lastFrame()).toContain('mouse=true') // the app's config was reloaded, not just the file
  })

  it('Space flips it too', async () => {
    mount()
    await flush(40)
    await goTo('layout.sidebar')
    await sendInput('j') // layout.sidebar_width is first in the match list; the next row is layout.sidebar
    await sendInput(' ')
    await waitForExpectation(() => expect(read()).toContain('sidebar = false'))
    expect(read()).toContain('# width of the sidebar')
  })
})

describe('choice rows', () => {
  it('Enter opens a picker of the schema values, Enter chooses, the file keeps its comments', async () => {
    const view = mount()
    await flush(40)
    await goTo('theme.name')
    await enter()
    await waitForExpectation(() => expect(view.lastFrame()).toContain('[theme.name]'))
    expect(view.lastFrame()).toContain('lazyhub-dark')
    expect(view.lastFrame()).toContain('default)')
    await sendInput('j')
    await sendInput('j')
    await enter()
    await waitForExpectation(() => expect(read()).toMatch(/\[theme\]\nname = "[a-z-]+"\n/))
    expect(read()).toContain('# my lazyhub config')
    expect(read()).toContain('mouse = false   # keep the mouse off')
  })

  it('Esc leaves the picker without writing', async () => {
    const view = mount()
    await flush(40)
    await goTo('layout.border_style')
    await enter()
    await waitForExpectation(() => expect(view.lastFrame()).toContain('classic'))
    await esc()
    await waitForExpectation(() => expect(view.lastFrame()).toContain('settings match'))
    expect(read()).toBe(SEED)
  })

  it('the review provider can be chosen and the choice is written under [ai.review]', async () => {
    const view = mount()
    await flush(40)
    await goTo('ai.review.provider')
    await enter()
    await waitForExpectation(() => expect(view.lastFrame()).toContain('claude-code'))
    await sendInput('j')
    await enter()
    await waitForExpectation(() => expect(read()).toContain('[ai.review]\nprovider = "claude-code"'))
    expect(read()).toContain('anthropic_api_key = "sk-ant-CANARY-KEEP"')
  })
})

describe('number and text rows', () => {
  it('shows the schema error under the row, refuses Enter, then saves a valid value', async () => {
    const view = mount()
    await flush(40)
    await goTo('layout.sidebar_width')
    await enter()
    await waitForExpectation(() => expect(view.lastFrame()).toContain('> 30'))
    await sendInput('u', { ctrl: true })
    await type('5')
    await waitForExpectation(() => expect(view.lastFrame()).toContain('✗ must be between 16 and 40'))
    await enter()
    await flush(20)
    expect(read()).toBe(SEED) // invalid input is never written
    expect(view.lastFrame()).toContain('✗ must be between 16 and 40') // and the editor stays open
    await sendInput('', { backspace: true })
    await type('34')
    await waitForExpectation(() => expect(view.lastFrame()).not.toContain('✗'))
    await enter()
    await waitForExpectation(() => expect(read()).toBe(SEED.replace('sidebar_width = 30', 'sidebar_width = 34')))
    expect(view.lastFrame()).toContain('sidebar_width=34')
  })

  it('refuses text that is not a number', async () => {
    const view = mount()
    await flush(40)
    await goTo('layout.sidebar_width')
    await enter()
    await sendInput('u', { ctrl: true })
    await type('wide')
    await waitForExpectation(() => expect(view.lastFrame()).toContain('✗ must be a number'))
    await enter()
    expect(read()).toBe(SEED)
  })

  it('keys typed into the editor never reach the pane handler, and Esc cancels (#485)', async () => {
    const onBack = vi.fn()
    const view = mount({ onBack })
    await flush(40)
    await goTo('layout.sidebar_width')
    await enter()
    await sendInput('q')
    await sendInput('j')
    await sendInput('r')
    expect(onBack).not.toHaveBeenCalled()
    await esc()
    await waitForExpectation(() => expect(view.lastFrame()).not.toContain('> 30'))
    expect(read()).toBe(SEED)
    expect(onBack).not.toHaveBeenCalled()
  })

  it('a new key in a section lands after its last assignment', async () => {
    mount()
    await flush(40)
    await goTo('layout.preview_width')
    await enter()
    await sendInput('u', { ctrl: true })
    await type('50')
    await enter()
    await waitForExpectation(() => expect(read()).toContain('sidebar = true\npreview_width = 50\n'))
  })
})

describe('active panes', () => {
  it('opens the checklist and writes the chosen list', async () => {
    const view = mount()
    await flush(40)
    await goTo('app.active_panes')
    await enter()
    await waitForExpectation(() => expect(view.lastFrame()).toContain('prs'))
    await sendInput('', { return: true })
    await waitForExpectation(() => expect(read()).toMatch(/active_panes = \[/))
  })
})

describe('reset', () => {
  it('asks first; n keeps the value', async () => {
    const view = mount()
    await flush(40)
    await goTo('layout.sidebar_width')
    await sendInput('r')
    await waitForExpectation(() => expect(view.lastFrame()).toContain('Reset [layout.sidebar_width] to 24?'))
    await sendInput('n')
    await waitForExpectation(() => expect(view.lastFrame()).not.toContain('Reset [layout'))
    expect(read()).toBe(SEED)
  })

  it('y removes the key and keeps the comment above it; the row goes back to default', async () => {
    const view = mount()
    await flush(40)
    await goTo('layout.sidebar_width')
    await sendInput('r')
    await sendInput('y')
    await waitForExpectation(() => expect(read()).toBe(SEED.replace('sidebar_width = 30\n', '')))
    expect(read()).toContain('# width of the sidebar')
    await waitForExpectation(() => expect(view.lastFrame()).toContain('Reset Sidebar width to its default (24)'))
    expect(view.lastFrame()).toContain('sidebar_width=24')
  })

  it('on a row that is already default it says so and asks nothing', async () => {
    const view = mount()
    await flush(40)
    await goTo('layout.preview_width')
    await sendInput('r')
    await waitForExpectation(() => expect(view.lastFrame()).toContain('already at its default'))
    expect(read()).toBe(SEED)
  })
})

describe('what cannot be edited here', () => {
  it.each([
    ['ipc.allow_writes', 'grants authority'],
    ['agent.default_scope', 'grants authority'],
    ['scopes.full.allow_writes', 'grants authority'],
    ['daemon.idle_timeout_minutes', 'grants authority'],
    ['meta.config_url', 'trust anchor'],
    ['defaults.repo ', 'chosen at first run'],
    ['ai.login.codex', 'lazyhub ai login'],
    ['ai.anthropic_api_key', 'set it in env or lazyhub.toml'],
    ['ai.openai_compatible.api_key', 'set it in env or lazyhub.toml'],
  ])('%s refuses Enter, Space and r with a reason and writes nothing', async (path, why) => {
    const view = mount()
    await flush(40)
    await goTo(path)
    await enter()
    await waitForExpectation(() => expect(view.lastFrame()).toContain(why))
    await sendInput(' ')
    await sendInput('r')
    await flush(20)
    expect(view.lastFrame()).toContain(why)
    expect(read()).toBe(SEED)
  })

  it('a secret shows set or not set only, never the value, and Enter does not open an editor', async () => {
    const view = mount()
    await flush(40)
    await goTo('ai.anthropic_api_key')
    await enter()
    await flush(20)
    expect(view.lastFrame()).toMatch(/Anthropic API key\s+set\b/)
    expect(view.lastFrame()).not.toContain('CANARY')
    expect(view.lastFrame()).not.toContain('>')
    expect(read()).toContain('sk-ant-CANARY-KEEP') // a key already in the file is left alone
  })

  it('a value set by an environment variable says which variable', async () => {
    process.env.LAZYHUB_AI_PROVIDER = 'codex'
    const view = mount()
    await flush(40)
    await goTo('ai.review.provider')
    await waitForExpectation(() => expect(view.lastFrame()).toMatch(/codex\s+env\s+from \$LAZYHUB_AI_PROVIDER/))
    await enter()
    await waitForExpectation(() => expect(view.lastFrame()).toContain('Set by $LAZYHUB_AI_PROVIDER'))
    expect(read()).toBe(SEED)
  })

  it('a list or table points at the file', async () => {
    const view = mount()
    await flush(40)
    await goTo('generated_files')
    await enter()
    await waitForExpectation(() => expect(view.lastFrame()).toContain('edit lazyhub.toml for now'))
  })
})

describe('a file that cannot be parsed', () => {
  it('is not overwritten: the screen says why and the file stays', async () => {
    writeFileSync(paths.file, 'this = = broken')
    const view = mount()
    await flush(40)
    await goTo('app.mouse')
    await enter()
    await waitForExpectation(() => expect(view.lastFrame()).toContain('not valid TOML'))
    expect(read()).toBe('this = = broken')
  })
})

describe('the shell footer follows the open editor', () => {
  it('reports text, reset and enum modes, and null when closed (the footer shows that mode\'s keys)', async () => {
    const seen = []
    renderWithProviders(<SettingsPane onBack={() => {}} width={110} listHeight={30} onMode={(m) => seen.push(m)} />, { columns: 110 })
    await flush(40)
    await goTo('layout.sidebar_width')
    await enter()
    await waitForExpectation(() => expect(seen.at(-1)).toBe('text'))
    await esc()
    await waitForExpectation(() => expect(seen.at(-1)).toBe(null))
    await sendInput('r')
    await waitForExpectation(() => expect(seen.at(-1)).toBe('reset'))
    await sendInput('n')
    await waitForExpectation(() => expect(seen.at(-1)).toBe(null))
    await esc() // clears the filter
    await goTo('layout.border_style')
    await enter()
    await waitForExpectation(() => expect(seen.at(-1)).toBe('enum'))
    await esc()
    await waitForExpectation(() => expect(seen.at(-1)).toBe(null))
  })
})
