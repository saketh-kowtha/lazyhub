// #779: a fire-and-forget writeCache must not outlive a test's cache-dir cleanup.
import { existsSync, mkdtempSync, readdirSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { afterEach, describe, expect, it, vi } from 'vitest'

afterEach(() => {
  vi.doUnmock('fs/promises')
  vi.resetModules()
  delete process.env.LAZYHUB_CACHE_DIR
})

describe('cache directory cleanup (#779)', () => {
  it('waits for a flush that is mid-write, and nothing is recreated afterwards', async () => {
    vi.resetModules()
    const dir = join(mkdtempSync(join(tmpdir(), 'lazyhub-779-')), 'data')
    process.env.LAZYHUB_CACHE_DIR = dir
    let release
    const gate = new Promise(resolve => { release = resolve })
    let entered
    const renameEntered = new Promise(resolve => { entered = resolve })
    vi.doMock('fs/promises', async (orig) => {
      const real = await orig()
      return { ...real, rename: async (...args) => { entered(); await gate; return real.rename(...args) } }
    })
    const cache = await import('./cache.js')
    const { resetCacheDir } = await import('./test/test-helpers.jsx')

    cache.writeCache(cache.cacheKey(['a']), { n: 1 }, { repo: 'o/r' })
    const flushing = cache.flushCache()
    await renameEntered // the temp file exists, the rename has not happened
    expect(readdirSync(dir).some(n => n.endsWith('.tmp'))).toBe(true)

    let cleaned = false
    const cleaning = resetCacheDir(dir).then(() => { cleaned = true })
    await new Promise(resolve => setTimeout(resolve, 50))
    expect(cleaned).toBe(false) // still waiting for the in-flight write
    release()
    await flushing
    await cleaning
    expect(existsSync(dir)).toBe(false)
  })
})
