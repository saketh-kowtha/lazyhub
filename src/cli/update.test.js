import { describe, expect, it, vi } from 'vitest'
import { runUpdate } from './update.js'

const brew = { method: 'brew', commands: [{ cmd: 'brew', args: ['upgrade', 'lazyhub'] }] }
const npm = { method: 'npm', commands: [{ cmd: 'npm', args: ['install', '-g', 'lazyhub@latest'] }] }
const sink = () => { const chunks = []; return { write: (s) => chunks.push(s), text: () => chunks.join('') } }
const tty = { isTTY: true }
const none = {}

function setup(over = {}) {
  const out = sink()
  const err = sink()
  const exec = vi.fn().mockResolvedValue({ exitCode: 0 })
  const ask = vi.fn().mockResolvedValue(true)
  const check = vi.fn().mockResolvedValue({ cache: { latest: '27.0.5' } })
  const io = { out, err, stdin: tty, stdout: tty, exec, ask, check, install: () => brew, current: '27.0.4', ...over }
  return { io, out, err, exec, ask, check }
}

describe('lazyhub update', () => {
  it('prints the command, asks, and on yes runs it as an argument array (no shell)', async () => {
    const { io, out, exec, ask, check } = setup()
    expect(await runUpdate([], io)).toBe(0)
    expect(check).toHaveBeenCalledWith({ force: true })
    expect(out.text()).toContain('lazyhub 27.0.5 is out')
    expect(out.text()).toContain('Upgrade command: brew upgrade lazyhub')
    expect(ask).toHaveBeenCalledWith('Run "brew upgrade lazyhub" now? [y/N] ')
    expect(exec).toHaveBeenCalledWith('brew', ['upgrade', 'lazyhub'])
  })

  it('runs the npm command for an npm install', async () => {
    const { io, exec } = setup({ install: () => npm })
    await runUpdate(['--yes'], io)
    expect(exec).toHaveBeenCalledWith('npm', ['install', '-g', 'lazyhub@latest'])
  })

  it('a no answer runs nothing and exits 1', async () => {
    const { io, exec, ask } = setup()
    ask.mockResolvedValue(false)
    expect(await runUpdate([], io)).toBe(1)
    expect(exec).not.toHaveBeenCalled()
  })

  it('--yes skips the question', async () => {
    const { io, exec, ask } = setup()
    expect(await runUpdate(['-y'], io)).toBe(0)
    expect(ask).not.toHaveBeenCalled()
    expect(exec).toHaveBeenCalledTimes(1)
  })

  it('refuses without a terminal and without --yes: reads nothing, runs nothing', async () => {
    const { io, err, exec, ask, check } = setup({ stdin: none, stdout: none })
    expect(await runUpdate([], io)).toBe(1)
    expect(err.text()).toMatch(/not a terminal/)
    expect(check).not.toHaveBeenCalled() // refused before any network read
    expect(exec).not.toHaveBeenCalled()
    expect(ask).not.toHaveBeenCalled()
  })

  it('--yes works without a terminal', async () => {
    const { io, exec } = setup({ stdin: none, stdout: none })
    expect(await runUpdate(['--yes'], io)).toBe(0)
    expect(exec).toHaveBeenCalledTimes(1)
  })

  it('passes the exit code of the command through', async () => {
    const { io, exec } = setup()
    exec.mockResolvedValue({ exitCode: 3 })
    expect(await runUpdate(['--yes'], io)).toBe(3)
  })

  it('a missing package manager is reported, not thrown', async () => {
    const { io, exec, err } = setup()
    exec.mockRejectedValue(new Error('spawn brew ENOENT'))
    expect(await runUpdate(['--yes'], io)).toBe(127)
    expect(err.text()).toMatch(/could not run brew/)
  })

  it('does nothing when already current', async () => {
    const { io, out, exec } = setup({ current: '27.0.5' })
    expect(await runUpdate(['--yes'], io)).toBe(0)
    expect(out.text()).toMatch(/up to date/)
    expect(exec).not.toHaveBeenCalled()
  })

  it('an unreadable release still offers the command, saying it could not check', async () => {
    const { io, out, exec } = setup({ check: vi.fn().mockResolvedValue({ cache: { latest: null } }) })
    await runUpdate(['--yes'], io)
    expect(out.text()).toMatch(/Could not read the latest release/)
    expect(exec).toHaveBeenCalledTimes(1)
  })

  it('an unknown install prints both commands, says so, and runs neither', async () => {
    const { io, out, exec } = setup({ install: () => ({ method: 'unknown', note: 'could not tell how lazyhub was installed', commands: [brew.commands[0], npm.commands[0]] }) })
    expect(await runUpdate(['--yes'], io)).toBe(1)
    expect(out.text()).toContain('could not tell how lazyhub was installed')
    expect(out.text()).toContain('brew upgrade lazyhub')
    expect(out.text()).toContain('npm install -g lazyhub@latest')
    expect(exec).not.toHaveBeenCalled()
  })

  it('under npx there is nothing to run', async () => {
    const { io, out, exec } = setup({ install: () => ({ method: 'npx', commands: [] }) })
    expect(await runUpdate(['--yes'], io)).toBe(0)
    expect(out.text()).toMatch(/npx/)
    expect(exec).not.toHaveBeenCalled()
  })

  it('rejects unknown arguments with exit 2 and prints help for --help', async () => {
    const { io, err, exec, check } = setup()
    expect(await runUpdate(['--force'], io)).toBe(2)
    expect(err.text()).toMatch(/unknown argument/)
    expect(await runUpdate(['--help'], io)).toBe(0)
    expect(exec).not.toHaveBeenCalled()
    expect(check).not.toHaveBeenCalled()
  })
})
