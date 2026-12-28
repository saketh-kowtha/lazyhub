import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { describe, expect, it, vi } from 'vitest'
import {
  applyHeapCap, buildExecve, DEFAULT_HEAP_CAP_MB, hasUserHeapFlag, nodeHasExecve, parseCapSetting, planHeapCap,
} from './heap-cap.js'

const BIN = fileURLToPath(new URL('../../bin/lazyhub.js', import.meta.url))
const base = { argv: ['/n', '/bin/lazyhub.js'], execArgv: [], env: {}, platform: 'linux', nodeVersion: 'v22.20.0' }

describe('nodeHasExecve', () => {
  it('is true from Node 22.15 and 23.11 on, false before', () => {
    expect(nodeHasExecve('v22.15.0')).toBe(true)
    expect(nodeHasExecve('v22.14.9')).toBe(false)
    expect(nodeHasExecve('v23.11.0')).toBe(true)
    expect(nodeHasExecve('v23.10.0')).toBe(false)
    expect(nodeHasExecve('v24.0.0')).toBe(true)
    expect(nodeHasExecve('v20.19.0')).toBe(false)
    expect(nodeHasExecve('nonsense')).toBe(false)
  })
})

describe('parseCapSetting', () => {
  it('defaults to 256, honours a whole MB value in range, and 0/off disables', () => {
    expect(parseCapSetting(undefined)).toEqual({ off: false, mb: DEFAULT_HEAP_CAP_MB })
    expect(parseCapSetting('512')).toEqual({ off: false, mb: 512 })
    expect(parseCapSetting('0').off).toBe(true)
    expect(parseCapSetting('OFF').off).toBe(true)
    expect(parseCapSetting('12')).toEqual({ off: false, mb: DEFAULT_HEAP_CAP_MB }) // below the floor
    expect(parseCapSetting('1e9')).toEqual({ off: false, mb: DEFAULT_HEAP_CAP_MB })
    expect(parseCapSetting('lots')).toEqual({ off: false, mb: DEFAULT_HEAP_CAP_MB })
  })
})

describe('hasUserHeapFlag', () => {
  it('sees the flag in execArgv and NODE_OPTIONS, in either spelling', () => {
    expect(hasUserHeapFlag(['--max-old-space-size=100'], {})).toBe(true)
    expect(hasUserHeapFlag([], { NODE_OPTIONS: '--max_old_space_size=100' })).toBe(true)
    expect(hasUserHeapFlag(['--inspect'], { NODE_OPTIONS: '--no-warnings' })).toBe(false)
  })
})

describe('planHeapCap', () => {
  it('re-execs the TUI with the default cap', () => {
    expect(planHeapCap(base)).toEqual({ action: 'exec', capMb: DEFAULT_HEAP_CAP_MB })
    expect(planHeapCap({ ...base, argv: [...base.argv, 'o/r#12', '--mouse'] }).action).toBe('exec')
  })

  it('never loops: the guard variable stops a second re-exec', () => {
    expect(planHeapCap({ ...base, env: { LAZYHUB_HEAP_CAPPED: '1' } })).toEqual({ action: 'skip', reason: 'already-capped' })
  })

  it('skips for the kill switch, a user flag, one-shot commands, Windows and old Node', () => {
    expect(planHeapCap({ ...base, env: { LAZYHUB_HEAP_CAP: '0' } }).reason).toBe('disabled')
    expect(planHeapCap({ ...base, execArgv: ['--max-old-space-size=900'] }).reason).toBe('user-flag')
    expect(planHeapCap({ ...base, env: { NODE_OPTIONS: '--max-old-space-size=900' } }).reason).toBe('user-flag')
    for (const cmd of ['doctor', 'status', 'queue', 'mcp-server', 'serve', 'watch-only']) {
      expect(planHeapCap({ ...base, argv: [...base.argv, cmd] }).reason).toBe('one-shot')
    }
    for (const flag of ['--version', '--help', '--mcp']) {
      expect(planHeapCap({ ...base, argv: [...base.argv, flag] }).reason).toBe('one-shot')
    }
    expect(planHeapCap({ ...base, platform: 'win32' }).reason).toBe('unsupported')
    expect(planHeapCap({ ...base, nodeVersion: 'v20.19.0' }).reason).toBe('unsupported')
  })
})

describe('buildExecve / applyHeapCap', () => {
  it('puts the cap flag first and keeps argv, execArgv and env, adding only the guard', () => {
    const out = buildExecve(256, { execPath: '/n', argv: ['/n', '/bin/lazyhub.js', 'o/r'], execArgv: ['--no-warnings'], env: { A: '1' } })
    expect(out.file).toBe('/n')
    expect(out.args).toEqual(['/n', '--max-old-space-size=256', '--no-warnings', '/bin/lazyhub.js', 'o/r'])
    expect(out.env).toEqual({ A: '1', LAZYHUB_HEAP_CAPPED: '1' })
  })

  it('calls execve once with those arguments, and falls back to uncapped when it throws', () => {
    const execve = vi.fn()
    const proc = { ...base, version: base.nodeVersion, execPath: '/n', execve }
    expect(applyHeapCap(/** @type {any} */ (proc)).action).toBe('exec')
    expect(execve).toHaveBeenCalledWith('/n', ['/n', '--max-old-space-size=256', '/bin/lazyhub.js'], { LAZYHUB_HEAP_CAPPED: '1' })
    const failing = { ...proc, execve: () => { throw new Error('EPERM') } }
    expect(applyHeapCap(/** @type {any} */ (failing))).toEqual({ action: 'skip', reason: 'exec-failed' })
    expect(applyHeapCap(/** @type {any} */ ({ ...proc, execve: undefined })).reason).toBe('unsupported')
  })
})

// The real bin, as a child: the heap limit it reports is the V8 limit of the TUI process.
describe('the real bin', () => {
  const heapLimit = (env = {}, extra = []) => JSON.parse(execFileSync(process.execPath, [...extra, BIN, '--print-heap-limit'], {
    env: { PATH: process.env.PATH, HOME: process.env.HOME, ...env }, encoding: 'utf8',
  }))
  const canExec = nodeHasExecve(process.version) && process.platform !== 'win32'

  it.runIf(canExec)('runs with the old-space cap applied (heap limit is the cap plus V8 young-generation headroom)', () => {
    const { heapLimitMb, capped } = heapLimit()
    expect(capped).toBe(true)
    expect(heapLimitMb).toBeGreaterThanOrEqual(DEFAULT_HEAP_CAP_MB)
    expect(heapLimitMb).toBeLessThanOrEqual(DEFAULT_HEAP_CAP_MB + 64)
  })

  it.runIf(canExec)('LAZYHUB_HEAP_CAP overrides the value, and the guard variable stops a second re-exec', () => {
    const custom = heapLimit({ LAZYHUB_HEAP_CAP: '512' })
    expect(custom.heapLimitMb).toBeGreaterThanOrEqual(512)
    expect(custom.heapLimitMb).toBeLessThanOrEqual(512 + 64)
    const guarded = heapLimit({ LAZYHUB_HEAP_CAPPED: '1' })
    expect(guarded.heapLimitMb).toBeGreaterThan(1024) // no re-exec: V8's own default for this machine
  })

  it('LAZYHUB_HEAP_CAP=0 and a user --max-old-space-size leave the run alone', () => {
    expect(heapLimit({ LAZYHUB_HEAP_CAP: '0' }).capped).toBe(false)
    const user = heapLimit({}, ['--max-old-space-size=700'])
    expect(user.capped).toBe(false)
    expect(user.heapLimitMb).toBeGreaterThanOrEqual(700)
  })
})
