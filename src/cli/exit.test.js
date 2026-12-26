import { spawnSync } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { describe, expect, it, vi } from 'vitest'
import { exitWhenFlushed, flushOutput } from './exit.js'

const EXIT_URL = new URL('./exit.js', import.meta.url).href

/**
 * A stream double whose queued writes complete when `finish()` is called.
 * @param {number} [queued] bytes already waiting to be written
 */
function fakeStream(queued = 0) {
  const s = Object.assign(new EventEmitter(), {
    writableLength: queued,
    writable: true,
    destroyed: false,
    /** @type {Array<(err?: Error | null) => void>} */
    pending: [],
    write: vi.fn((/** @type {string} */ _text, /** @type {(err?: Error | null) => void} */ cb) => { s.pending.push(cb); return true }),
    finish(/** @type {Error | undefined} */ err) { s.writableLength = 0; for (const cb of s.pending.splice(0)) cb(err) },
  })
  return s
}

describe('exitWhenFlushed', () => {
  // The real bug: a reply bigger than a pipe buffer, written right before exit, reached the
  // reader cut at 8 KB (Node 20) or 64 KB (Node 22) on macOS.
  it('a child that writes > 64 KB to piped stdout and stderr then exits delivers every byte', () => {
    const script = `
      import { exitWhenFlushed } from ${JSON.stringify(EXIT_URL)}
      const rows = Array.from({ length: 300 }, (_, i) => ({ i, text: 'x'.repeat(1000) }))
      process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: 7, result: rows }) + '\\n')
      process.stderr.write('e'.repeat(100000) + '\\n')
      await exitWhenFlushed(3)
      process.stdout.write('not reached\\n')
    `
    const r = spawnSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8', timeout: 20_000, maxBuffer: 10 * 1024 * 1024 })
    expect(r.status).toBe(3)
    expect(r.stdout.length).toBeGreaterThan(300_000)
    const reply = JSON.parse(r.stdout.trim())
    expect(reply.result).toHaveLength(300)
    expect(reply.result[299].text).toHaveLength(1000)
    expect(r.stderr).toBe(`${'e'.repeat(100000)}\n`)
  })

  it('exits at once when nothing is queued', async () => {
    const exit = vi.fn()
    const out = fakeStream()
    await exitWhenFlushed(2, { streams: [out, null, undefined], exit })
    expect(exit).toHaveBeenCalledWith(2)
    expect(out.write).not.toHaveBeenCalled()
  })

  it('waits for queued writes before exiting', async () => {
    const exit = vi.fn()
    const out = fakeStream(100_000)
    const err = fakeStream(10)
    const done = exitWhenFlushed(0, { streams: [out, err], exit })
    await new Promise(r => setImmediate(r))
    expect(exit).not.toHaveBeenCalled()
    out.finish()
    await new Promise(r => setImmediate(r))
    expect(exit).not.toHaveBeenCalled()
    err.finish()
    await done
    expect(exit).toHaveBeenCalledWith(0)
  })

  it('a reader that went away (EPIPE) or a closed stream still lets the process exit, without an uncaught error', async () => {
    const out = fakeStream(5)
    const err = fakeStream(5)
    const flushed = flushOutput([out, err])
    out.emit('error', Object.assign(new Error('write EPIPE'), { code: 'EPIPE' }))
    out.finish(new Error('write EPIPE'))
    err.emit('close')
    await expect(flushed).resolves.toBeUndefined()
  })

  it('gives up on a reader that stays connected but never reads', async () => {
    const stalled = fakeStream(5)
    const started = Date.now()
    await flushOutput([stalled], { timeoutMs: 50 })
    expect(Date.now() - started).toBeLessThan(2000)
  })

  it('skips destroyed or non-writable streams', async () => {
    const gone = Object.assign(fakeStream(5), { destroyed: true })
    const closed = Object.assign(fakeStream(5), { writable: false })
    await flushOutput([gone, closed])
    expect(gone.write).not.toHaveBeenCalled()
    expect(closed.write).not.toHaveBeenCalled()
  })
})
