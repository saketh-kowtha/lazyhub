import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdirSync, rmSync, writeFileSync } from 'fs'
import { dirname } from 'path'
import { sendInput } from '../../test/input-bus.js'
import { SettingsPane } from './index.jsx'
import { USER_CONFIG_PATH } from '../../config/loader.js'
import { renderWithProviders, flush, cleanup, waitForExpectation } from '../../test/test-helpers.jsx'

vi.mock('ink', async () => {
  const React = await import('react')
  const actual = await vi.importActual('ink')
  return { ...actual, useInput: (await import('../../test/input-bus.js')).mockUseInput(React) }
})

vi.mock('../../config.js', () => ({
  loadConfig: () => ({ theme: { name: 'lazyhub-dark' }, mouse: false, aiReviewEnabled: true, panes: ['prs'], customPanes: {}, pr: { pageSize: 50 }, ai: {} }),
  saveConfig: vi.fn(),
  BUILTIN_PANES: ['prs', 'issues', 'branches', 'actions', 'notifications'],
}))

const CANARY = 'sk-ant-CANARY-0123456789'
const lines = (frame) => frame.split('\n')
const type = async (text) => { for (const ch of text) await sendInput(ch) }

beforeEach(() => {
  mkdirSync(dirname(USER_CONFIG_PATH), { recursive: true })
  writeFileSync(USER_CONFIG_PATH, `[layout]\nsidebar_width = 40\n\n[ai]\nanthropic_api_key = "${CANARY}"\n`)
})
afterEach(() => {
  cleanup()
  rmSync(USER_CONFIG_PATH, { force: true })
})

describe('Settings list from the schema', () => {
  it('shows groups, a row count over 300 and only the visible window', async () => {
    const view = renderWithProviders(<SettingsPane onBack={() => {}} width={100} listHeight={14} />)
    await flush(60)
    const frame = view.lastFrame()
    expect(frame).toMatch(/row 1 of \d{3}/)
    expect(frame).not.toContain('Quick settings')
    // 14 rows of room: the list draws a window, not 300 lines.
    expect(lines(frame).length).toBeLessThanOrEqual(18)
    expect(frame).not.toContain('app.help')
  })

  it('scrolls to the last row with G and keeps the position visible', async () => {
    const view = renderWithProviders(<SettingsPane onBack={() => {}} width={100} listHeight={14} />)
    await flush(40)
    await sendInput('G')
    await waitForExpectation(() => expect(view.lastFrame()).toMatch(/row (\d+) of \1\b/))
    const frame = view.lastFrame()
    expect(frame).toContain('▶')
    expect(lines(frame).length).toBeLessThanOrEqual(18)
    expect(frame).toContain('Keys')
  })

  it('shows where a value comes from: file with the default beside it', async () => {
    const view = renderWithProviders(<SettingsPane onBack={() => {}} width={120} listHeight={40} />, { columns: 120 })
    await flush(40)
    await type('/sidebar width')
    await waitForExpectation(() => expect(view.lastFrame()).toContain('settings match'))
    const frame = view.lastFrame()
    const row = lines(frame).find(l => l.includes('Sidebar width'))
    expect(row).toBeDefined()
    expect(row).toMatch(/40\s+file\s+\(default 24\)/)
  })

  it('shows an API key as set or not set and never prints it', async () => {
    const view = renderWithProviders(<SettingsPane onBack={() => {}} width={100} listHeight={30} />)
    await flush(40)
    await type('/api key')
    await waitForExpectation(() => expect(view.lastFrame()).toContain('settings match'))
    const frame = view.lastFrame()
    expect(lines(frame).find(l => l.includes('Anthropic API key'))).toMatch(/\bset\b\s+file/)
    expect(lines(frame).find(l => l.includes('OpenAI API key'))).toContain('not set')
    expect(frame).not.toContain('CANARY')
  })

  it('searches with / , counts matches, and Esc clears the filter', async () => {
    const view = renderWithProviders(<SettingsPane onBack={() => {}} width={100} listHeight={30} />)
    await flush(40)
    await sendInput('/')
    await type('allow_writes')
    await waitForExpectation(() => expect(view.lastFrame()).toMatch(/\d+ of \d{3} settings match/))
    await sendInput('', { escape: true })
    await waitForExpectation(() => expect(view.lastFrame()).toMatch(/row 1 of \d{3}/))
  })

  it('says so when nothing matches', async () => {
    const view = renderWithProviders(<SettingsPane onBack={() => {}} width={100} listHeight={30} />)
    await flush(40)
    await sendInput('/')
    await type('zzzzqq')
    await waitForExpectation(() => expect(view.lastFrame()).toContain('No settings match "zzzzqq"'))
    expect(view.lastFrame()).toContain('0 of')
  })

  it('keys typed into the search box do not move the cursor or leave the pane', async () => {
    const onBack = vi.fn()
    renderWithProviders(<SettingsPane onBack={onBack} width={100} listHeight={30} />)
    await flush(40)
    await sendInput('/')
    await type('qjjG')
    await flush(20)
    expect(onBack).not.toHaveBeenCalled()
  })

  it('Enter on a read-only setting says where to change it', async () => {
    const view = renderWithProviders(<SettingsPane onBack={() => {}} width={100} listHeight={30} />)
    await flush(40)
    await sendInput('/')
    await type('ipc allow_writes')
    await sendInput('', { return: true })
    await flush(20)
    await sendInput('', { return: true })
    await waitForExpectation(() => expect(view.lastFrame()).toContain('Read-only: grants authority'))
  })

  it('jumps between groups with n and p', async () => {
    const view = renderWithProviders(<SettingsPane onBack={() => {}} width={100} listHeight={30} />)
    await flush(40)
    await sendInput('n')
    await waitForExpectation(() => expect(view.lastFrame()).not.toMatch(/row 1 of/))
    await sendInput('p')
    await waitForExpectation(() => expect(view.lastFrame()).toMatch(/row 1 of/))
  })

  it('keeps the selected row on screen while stepping through the whole list', async () => {
    const view = renderWithProviders(<SettingsPane onBack={() => {}} width={100} listHeight={9} />)
    await flush(40)
    for (let i = 0; i < 40; i += 1) {
      await sendInput('j')
      expect(view.lastFrame()).toContain('▶')
    }
    for (let i = 0; i < 6; i += 1) {
      await sendInput('n')
      expect(view.lastFrame()).toContain('▶')
    }
  })

  it('Esc clears a kept filter first and only then leaves the pane', async () => {
    const onBack = vi.fn()
    const view = renderWithProviders(<SettingsPane onBack={onBack} width={100} listHeight={30} />)
    await flush(40)
    await sendInput('/')
    await type('sidebar')
    await sendInput('', { return: true })
    await waitForExpectation(() => expect(view.lastFrame()).toContain('clears the filter'))
    await sendInput('', { escape: true })
    await waitForExpectation(() => expect(view.lastFrame()).toMatch(/row 1 of \d{3}/))
    expect(onBack).not.toHaveBeenCalled()
    await sendInput('', { escape: true })
    expect(onBack).toHaveBeenCalledTimes(1)
  })

  it('fits a narrow pane: no line is wider than the terminal', async () => {
    const view = renderWithProviders(<SettingsPane onBack={() => {}} width={50} listHeight={20} />, { columns: 50 })
    await flush(40)
    await sendInput('n')
    await sendInput('n')
    await flush(30)
    for (const l of lines(view.lastFrame())) expect([...l].length).toBeLessThanOrEqual(50)
    expect(view.lastFrame()).toContain('▶')
  })
})

describe('the last window of the list (N4)', () => {
  it('never leaves blank rows at the end', async () => {
    const { SettingsLines } = await import('./list.jsx')
    const entries = Array.from({ length: 4 }, (_, i) => ({ path: `a.b${i}`, group: 'a', label: `Row ${i}`, value: 'x', source: 'default', type: 'string' }))
    const lines = [{ type: 'header', group: 'a', count: 4 }, ...entries.map((_, index) => ({ type: 'row', index }))]
    const view = renderWithProviders(<SettingsLines lines={lines} entries={entries} start={4} size={4} cursor={3} inner={60} groups={new Map([['a', { title: 'A', count: 4 }]])} />)
    const rows = view.lastFrame().split('\n').filter(l => l.trim())
    expect(rows.length).toBe(4)
    expect(rows[rows.length - 1]).toContain('Row 3')
  })
})
