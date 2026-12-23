// #618: synchronized output (DEC mode 2026) around each frame, tested against a fake stdout.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Writable } from 'stream'
import { BSU, ESU, resetSyncOutputForTests, syncOutputActive, syncOutputSupported, wrapSyncOutput } from './sync-output.js'
import { terminalStdout } from './terminal.js'

/**
 * A fake terminal stdout that records every write as one string.
 * @param {object} [opts]
 * @param {boolean} [opts.isTTY]
 */
function fakeStdout({ isTTY = true } = {}) {
  const writes = []
  const stream = new Writable({ write(chunk, _enc, cb) { writes.push(chunk.toString('utf8')); cb() } })
  Object.assign(stream, { isTTY, columns: 80, rows: 24 })
  return { stream, writes }
}

const count = (text, seq) => text.split(seq).length - 1

afterEach(() => { resetSyncOutputForTests(); vi.restoreAllMocks() })

describe('syncOutputSupported', () => {
  it.each([
    [{ TERM: 'xterm-kitty' }],
    [{ TERM: 'xterm-ghostty' }],
    [{ TERM: 'foot' }],
    [{ TERM: 'alacritty' }],
    [{ TERM: 'xterm-256color', TERM_PROGRAM: 'WezTerm' }],
    [{ TERM: 'xterm-256color', TERM_PROGRAM: 'iTerm.app' }],
    [{ TERM: 'xterm-256color', TERM_PROGRAM: 'ghostty' }],
  ])('on for a listed terminal %j', env => {
    expect(syncOutputSupported(env, true)).toBe(true)
  })

  it.each([
    [{}],
    [{ TERM: 'xterm-256color' }],
    [{ TERM: 'xterm-256color', TERM_PROGRAM: 'Apple_Terminal' }],
    [{ TERM: 'xterm-256color', TERM_PROGRAM: 'vscode' }],
    [{ TERM: 'linux' }],
    [{ TERM: 'dumb', TERM_PROGRAM: 'WezTerm' }],
    [{ TERM: 'tmux-256color', TERM_PROGRAM: 'tmux' }],
    [{ TERM: 'screen-256color', TERM_PROGRAM: 'WezTerm' }],
    [{ TERM: 'xterm-kitty', TMUX: '/tmp/tmux-1/default,1,0' }],
    [{ TERM: 'xterm-kitty', STY: '1.pts-0.host' }],
  ])('off for an unknown or multiplexed terminal %j', env => {
    expect(syncOutputSupported(env, true)).toBe(false)
  })

  it('is off when the stream is not a TTY, even when forced on', () => {
    expect(syncOutputSupported({ TERM: 'xterm-kitty' }, false)).toBe(false)
    expect(syncOutputSupported({ TERM: 'xterm-kitty', LAZYHUB_SYNC_OUTPUT: '1' }, false)).toBe(false)
  })

  it('LAZYHUB_SYNC_OUTPUT=0 turns it off and =1 turns it on for an unlisted terminal', () => {
    expect(syncOutputSupported({ TERM: 'xterm-kitty', LAZYHUB_SYNC_OUTPUT: '0' }, true)).toBe(false)
    expect(syncOutputSupported({ TERM: 'xterm-256color', LAZYHUB_SYNC_OUTPUT: '1' }, true)).toBe(true)
  })
})

describe('wrapSyncOutput', () => {
  it('frames each write in begin and end, in the same write call', () => {
    const { stream, writes } = fakeStdout()
    const out = wrapSyncOutput(stream, { TERM: 'xterm-kitty' })
    out.write('frame one')
    out.write(Buffer.from('frame two'))
    expect(writes).toEqual([`${BSU}frame one${ESU}`, `${BSU}frame two${ESU}`])
    expect(syncOutputActive()).toBe(true)
  })

  it('passes an empty write through without an empty frame', () => {
    const { stream, writes } = fakeStdout()
    const out = wrapSyncOutput(stream, { TERM: 'xterm-kitty' })
    out.write('')
    expect(writes.join('')).not.toContain(BSU)
  })

  it('keeps the write callback and the stream properties', async () => {
    const { stream } = fakeStdout()
    const out = wrapSyncOutput(stream, { TERM: 'xterm-kitty' })
    await new Promise(resolve => out.write('x', resolve))
    expect(out.columns).toBe(80)
    expect(out.isTTY).toBe(true)
  })

  it('emits nothing on an unsupported terminal and returns the stream itself', () => {
    const { stream, writes } = fakeStdout()
    const out = wrapSyncOutput(stream, { TERM: 'xterm-256color' })
    expect(out).toBe(stream)
    out.write('frame')
    expect(writes).toEqual(['frame'])
    expect(syncOutputActive()).toBe(false)
  })

  it('emits nothing when stdout is not a TTY', () => {
    const { stream, writes } = fakeStdout({ isTTY: false })
    const out = wrapSyncOutput(stream, { TERM: 'xterm-kitty', LAZYHUB_SYNC_OUTPUT: '1' })
    out.write('frame')
    expect(writes).toEqual(['frame'])
  })
})

describe('terminalStdout with sync output', () => {
  it('sits inside the ASCII / no-color downgrade, so the downgrade never touches the 2026 escapes', () => {
    const { stream, writes } = fakeStdout()
    const out = terminalStdout(stream, { TERM: 'xterm-kitty', NO_COLOR: '1', LANG: 'C' })
    out.write('\x1b[31m●\x1b[39m')
    expect(writes).toEqual([`${BSU}*${ESU}`])
  })

  it('every begin has a matching end across many frames', () => {
    const { stream, writes } = fakeStdout()
    const out = terminalStdout(stream, { TERM: 'xterm-kitty' })
    for (let i = 0; i < 50; i++) out.write(`\x1b[2K row ${i}\n`)
    const all = writes.join('')
    expect(count(all, BSU)).toBe(50)
    expect(count(all, ESU)).toBe(50)
    for (const w of writes) {
      expect(w.startsWith(BSU)).toBe(true)
      expect(w.endsWith(ESU)).toBe(true)
    }
  })
})

describe('restoreTerminal ends sync mode', () => {
  afterEach(() => { vi.resetModules(); delete process.stdout.isTTY })

  it('writes end-sync first once sync output was on', async () => {
    Object.defineProperty(process.stdout, 'isTTY', { value: true, configurable: true, writable: true })
    const w = vi.spyOn(process.stdout, 'write').mockImplementation(() => true)
    const sync = await import('./sync-output.js')
    sync.wrapSyncOutput(fakeStdout().stream, { TERM: 'xterm-kitty' })
    const { restoreTerminal } = await import('../crash.js')
    restoreTerminal()
    expect(String(w.mock.calls[0][0]).startsWith(ESU)).toBe(true)
  })

  it('writes no 2026 sequence when sync output was never on', async () => {
    Object.defineProperty(process.stdout, 'isTTY', { value: true, configurable: true, writable: true })
    const w = vi.spyOn(process.stdout, 'write').mockImplementation(() => true)
    const { restoreTerminal } = await import('../crash.js')
    restoreTerminal()
    expect(String(w.mock.calls[0][0])).not.toContain('2026')
  })
})
