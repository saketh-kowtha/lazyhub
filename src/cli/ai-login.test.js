import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mkdtempSync, readFileSync, existsSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parse } from 'smol-toml'
import { runAi } from './ai-login.js'
import { validateConfig } from '../config/schema.js'
import { listProviderStatus } from '../ai/detect.js'
import { createInterface } from 'node:readline'

// The interactive prompt is stubbed at readline: no real stdin is read.
vi.mock('node:readline', () => ({ createInterface: vi.fn() }))
// Provider detection is stubbed for `ai status`: no AI CLI is probed. The cache clears stay real.
vi.mock('../ai/detect.js', async () => ({ ...await vi.importActual('../ai/detect.js'), listProviderStatus: vi.fn(async () => []) }))

const sink = () => { const c = []; return { write: s => c.push(s), text: () => c.join('') } }
let dir, configPath
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'lh-ailogin-')); configPath = join(dir, 'lazyhub.toml') })
afterEach(() => rmSync(dir, { recursive: true, force: true }))
const login = () => parse(readFileSync(configPath, 'utf8')).ai?.login

describe('lazyhub ai login', () => {
  it('enables only after a typed yes and shows the consent text first', async () => {
    const out = sink()
    expect(await runAi(['login', 'enable', 'codex'], { out, err: sink(), answer: async () => 'yes', configPath })).toBe(0)
    expect(out.text()).toContain('REAL home directory')
    expect(login()).toEqual({ codex: true })
  })

  it('does not enable on anything but yes', async () => {
    expect(await runAi(['login', 'enable', 'codex'], { out: sink(), err: sink(), answer: async () => 'y', configPath })).toBe(1)
    expect(existsSync(configPath)).toBe(false)
  })

  it('disable revokes without asking', async () => {
    await runAi(['login', 'enable', 'codex'], { out: sink(), err: sink(), answer: async () => 'yes', configPath })
    expect(await runAi(['login', 'disable', 'codex'], { out: sink(), err: sink(), answer: async () => { throw new Error('asked') }, configPath })).toBe(0)
    expect(login()).toEqual({ codex: false })
  })

  it('rejects CLIs without a shipped login mode', async () => {
    const err = sink()
    expect(await runAi(['login', 'enable', 'gemini-cli'], { out: sink(), err, answer: async () => 'yes', configPath })).toBe(2)
    expect(err.text()).toContain('not supported')
  })
})

describe('lazyhub ai status and usage', () => {
  it('status prints the provider report and exits 0 without asking anything', async () => {
    listProviderStatus.mockResolvedValueOnce([{ id: 'codex', available: false, reason: 'codex not found on PATH' }])
    const out = sink()
    expect(await runAi(['status'], { out, err: sink(), answer: async () => { throw new Error('asked') }, configPath })).toBe(0)
    expect(out.text()).toMatch(/^AI providers\n {2}codex: codex not found on PATH\n/)
    expect(existsSync(configPath)).toBe(false)
  })

  it('--help and -h print usage and exit 0; no command prints usage and exits 2', async () => {
    for (const flag of ['--help', '-h']) {
      const out = sink()
      expect(await runAi([flag], { out, err: sink(), configPath })).toBe(0)
      expect(out.text()).toContain('login enable <cli>')
      expect(out.text()).toContain('Supported <cli>: codex')
    }
    const out = sink()
    expect(await runAi([], { out, err: sink(), configPath })).toBe(2)
    expect(out.text()).toContain('Usage: lazyhub ai <command>')
  })

  it('an unknown command or login subcommand prints usage to stderr and exits 2 without writing config', async () => {
    for (const argv of [['bogus'], ['login'], ['login', 'toggle', 'codex']]) {
      const out = sink()
      const err = sink()
      expect(await runAi(argv, { out, err, answer: async () => 'yes', configPath }), argv.join(' ')).toBe(2)
      expect(err.text()).toContain('Usage: lazyhub ai <command>')
      expect(out.text()).toBe('')
    }
    expect(existsSync(configPath)).toBe(false)
  })

  it('names the missing CLI when login enable is given none', async () => {
    const err = sink()
    expect(await runAi(['login', 'enable'], { out: sink(), err, answer: async () => 'yes', configPath })).toBe(2)
    expect(err.text()).toBe('lazyhub ai login enable: "" is not supported (supported: codex)\n')
  })
})

describe('lazyhub ai login interactive prompt', () => {
  // A readline stand-in: replies with `reply`, or closes without one (Ctrl+D) when reply is null.
  function fakeReadline(reply) {
    const rl = { closed: 0, prompts: [], onClose: null }
    rl.question = (q, cb) => { rl.prompts.push(q); if (reply === null) setImmediate(() => rl.onClose()); else cb(reply) }
    rl.close = () => { rl.closed += 1; rl.onClose?.() }
    rl.on = (event, fn) => { if (event === 'close') rl.onClose = fn }
    createInterface.mockReturnValueOnce(rl)
    return rl
  }

  it('asks on the terminal and accepts a typed yes regardless of case and spacing', async () => {
    const rl = fakeReadline('  YES \n')
    expect(await runAi(['login', 'enable', 'codex'], { out: sink(), err: sink(), configPath })).toBe(0)
    expect(rl.prompts).toEqual(['Type "yes" to enable: '])
    expect(rl.closed).toBe(1)
    expect(login()).toEqual({ codex: true })
  })

  it('treats a closed prompt (Ctrl+D) as no and writes nothing', async () => {
    fakeReadline(null)
    const out = sink()
    expect(await runAi(['login', 'enable', 'codex'], { out, err: sink(), configPath })).toBe(1)
    expect(out.text()).toContain('Not enabled.')
    expect(existsSync(configPath)).toBe(false)
  })
})

describe('[ai.login] schema', () => {
  it('defaults to all false and validates booleans', () => {
    const { config, warnings } = validateConfig({ ai: { login: { codex: true, agy: 'yes', bogus: true } } })
    expect(config.ai.login).toEqual({ codex: true })
    expect(warnings.join('\n')).toContain('[ai.login].agy')
    expect(warnings.join('\n')).toContain('bogus')
  })
})
