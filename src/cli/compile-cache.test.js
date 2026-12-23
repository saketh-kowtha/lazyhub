// #617: Node's on-disk compile cache at startup. Every test uses a temp HOME (setup-hermetic) or an
// injected one, so nothing touches the real cache or config dir.
import { describe, it, expect, vi } from 'vitest'
import { spawnSync } from 'child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { dirname, join, sep } from 'path'
import { compileCacheDir, enableCompileCache } from './compile-cache.js'

const ROOT = new URL('../..', import.meta.url).pathname
const BIN = join(ROOT, 'dist', 'lazyhub.js')
const HOME = '/home/u'

describe('compileCacheDir', () => {
  it('uses XDG_CACHE_HOME when set, on every platform', () => {
    expect(compileCacheDir({ XDG_CACHE_HOME: '/x/cache' }, 'darwin', HOME)).toBe(join('/x/cache', 'lazyhub', 'compile'))
    expect(compileCacheDir({ XDG_CACHE_HOME: '/x/cache' }, 'linux', HOME)).toBe(join('/x/cache', 'lazyhub', 'compile'))
  })

  it('falls back to the OS cache dir', () => {
    expect(compileCacheDir({}, 'linux', HOME)).toBe(join(HOME, '.cache', 'lazyhub', 'compile'))
    expect(compileCacheDir({}, 'darwin', HOME)).toBe(join(HOME, 'Library', 'Caches', 'lazyhub', 'compile'))
    expect(compileCacheDir({ LOCALAPPDATA: 'C:\\Users\\u\\AppData\\Local' }, 'win32', HOME)).toBe(join('C:\\Users\\u\\AppData\\Local', 'lazyhub', 'compile'))
  })

  it.each(['linux', 'darwin', 'win32'])('is never under the repo or ~/.config/lazyhub (%s)', platform => {
    const dir = compileCacheDir({}, platform, HOME)
    expect(dir.startsWith(ROOT)).toBe(false)
    expect(dir.startsWith(join(HOME, '.config'))).toBe(false)
  })
})

describe('enableCompileCache', () => {
  it('calls nothing when this Node has no module.enableCompileCache (Node 20)', () => {
    expect(enableCompileCache({ module: {}, env: {}, platform: 'linux', home: () => HOME })).toBeNull()
  })

  it('is not called when LAZYHUB_NO_COMPILE_CACHE is set', () => {
    const mod = { enableCompileCache: vi.fn() }
    expect(enableCompileCache({ module: mod, env: { LAZYHUB_NO_COMPILE_CACHE: '1' }, platform: 'linux', home: () => HOME })).toBeNull()
    expect(mod.enableCompileCache).not.toHaveBeenCalled()
  })

  it('is called once with a dir under the OS cache dir otherwise', () => {
    const mod = { enableCompileCache: vi.fn(() => ({ status: 0 })) }
    const dir = enableCompileCache({ module: mod, env: {}, platform: 'linux', home: () => HOME })
    expect(mod.enableCompileCache).toHaveBeenCalledTimes(1)
    expect(mod.enableCompileCache).toHaveBeenCalledWith(join(HOME, '.cache', 'lazyhub', 'compile'))
    expect(dir).toBe(join(HOME, '.cache', 'lazyhub', 'compile'))
    expect(dir.startsWith(ROOT)).toBe(false)
    expect(dir.includes(`${sep}.config${sep}lazyhub`)).toBe(false)
  })

  it('swallows a throw from Node', () => {
    const mod = { enableCompileCache: () => { throw new Error('EACCES') } }
    expect(enableCompileCache({ module: mod, env: {}, platform: 'linux', home: () => HOME })).toBeNull()
  })

  it('defaults to the test HOME, not the real one', () => {
    const mod = { enableCompileCache: vi.fn() }
    const dir = enableCompileCache({ module: mod, env: process.env })
    expect(dir.startsWith(process.env.XDG_CACHE_HOME)).toBe(true)
  })
})

// The built entry (src/test/global-build.js builds dist/ before any test file), end to end.
const real = typeof (await import('node:module')).default.enableCompileCache === 'function'
describe('built entry', () => {
  const run = (env) => spawnSync(process.execPath, [BIN, '--help'], {
    env: { PATH: dirname(process.execPath), USER: 'lazyhub', LAZYHUB_NO_DAEMON: '1', ...env },
    input: '', encoding: 'utf8', timeout: 30_000,
  })

  it.skipIf(!real)('writes the cache under XDG_CACHE_HOME', () => {
    const home = mkdtempSync(join(tmpdir(), 'lazyhub-cc-'))
    try {
      const r = run({ HOME: home, XDG_CACHE_HOME: join(home, 'cache') })
      expect(r.status).toBe(0)
      expect(r.stderr).toBe('')
      expect(readdirSync(join(home, 'cache', 'lazyhub', 'compile')).length).toBeGreaterThan(0)
      expect(existsSync(join(home, '.config', 'lazyhub'))).toBe(false)
    } finally { rmSync(home, { recursive: true, force: true }) }
  })

  it('starts cleanly when the cache dir cannot be written', () => {
    const home = mkdtempSync(join(tmpdir(), 'lazyhub-cc-'))
    const cache = join(home, 'cache')
    mkdirSync(cache)
    chmodSync(cache, 0o500)
    try {
      const r = run({ HOME: home, XDG_CACHE_HOME: cache })
      expect(r.status).toBe(0)
      expect(r.stderr).toBe('')
      expect(r.stdout).toContain('Usage:')
    } finally { chmodSync(cache, 0o700); rmSync(home, { recursive: true, force: true }) }
  })

  it('writes nothing with LAZYHUB_NO_COMPILE_CACHE=1', () => {
    const home = mkdtempSync(join(tmpdir(), 'lazyhub-cc-'))
    try {
      const r = run({ HOME: home, XDG_CACHE_HOME: join(home, 'cache'), LAZYHUB_NO_COMPILE_CACHE: '1' })
      expect(r.status).toBe(0)
      expect(existsSync(join(home, 'cache', 'lazyhub', 'compile'))).toBe(false)
    } finally { rmSync(home, { recursive: true, force: true }) }
  })
})
