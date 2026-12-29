import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, rmSync, readdirSync, readFileSync, writeFileSync, statSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { fork } from 'child_process'
import { fileURLToPath } from 'url'
import { add, update, remove, clear, list, SCHEMA_VERSION } from './store.js'

const H = 'github.com'
const R = 'o/r'
const mk = (body, extra = {}) => ({ host: H, repo: R, pr: 7, body, path: 'a.js', line: 3, side: 'RIGHT', label: 'nit', headSha: 'abc', ...extra })

let dir
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'lh-drafts-')) })
afterEach(() => { rmSync(dir, { recursive: true, force: true }) })

const jsonFiles = () => readdirSync(dir).filter((f) => f.endsWith('.json'))
const asides = () => readdirSync(dir).filter((x) => x.includes('.corrupt-'))

describe('draft store', () => {
  it('round trips add, update, remove, clear', async () => {
    const { draft } = await add(mk('one'), { dir })
    expect(draft.id).toBeTruthy()
    expect(draft.createdAt).toBe(draft.updatedAt)
    await add(mk('two', { startLine: 1, line: 4 }), { dir })
    expect((await list(H, R, 7, { dir })).drafts.map((d) => d.body)).toEqual(['one', 'two'])
    expect((await list(H, R, 8, { dir })).drafts).toEqual([])

    const up = await update(H, R, 7, draft.id, { body: 'edited', id: 'evil', createdAt: 'x' }, { dir })
    expect(up.draft.body).toBe('edited')
    expect(up.draft.id).toBe(draft.id)
    expect(up.draft.createdAt).toBe(draft.createdAt)
    expect((await update(H, R, 7, 'nope', {}, { dir })).draft).toBeNull()

    expect((await remove(H, R, 7, draft.id, { dir })).removed).toBe(true)
    expect((await remove(H, R, 7, draft.id, { dir })).removed).toBe(false)
    expect((await clear(H, R, 7, { dir })).cleared).toBe(1)
    expect((await list(H, R, 7, { dir })).drafts).toEqual([])
  })

  it('writes the file 0600 in a 0700 directory with a schema version', async () => {
    await add(mk('secret'), { dir })
    const [f] = jsonFiles()
    expect(statSync(join(dir, f)).mode & 0o777).toBe(0o600)
    expect(statSync(dir).mode & 0o777).toBe(0o700)
    expect(JSON.parse(readFileSync(join(dir, f), 'utf8')).schemaVersion).toBe(SCHEMA_VERSION)
    expect(readdirSync(dir).filter((x) => x.endsWith('.tmp') || x.endsWith('.lock'))).toEqual([])
  })

  it('keeps a corrupt file aside, warns, and does not lose it', async () => {
    await add(mk('one'), { dir })
    const [f] = jsonFiles()
    writeFileSync(join(dir, f), '{"schemaVersion":1,"drafts":[{"bo')
    const res = await list(H, R, 7, { dir })
    expect(res.drafts).toEqual([])
    expect(res.warning).toMatch(/corrupt-/)
    const aside = asides()
    expect(aside).toHaveLength(1)
    expect(readFileSync(join(dir, aside[0]), 'utf8')).toContain('"drafts":[{"bo')
    const r = await add(mk('two'), { dir })
    expect(r.warning).toBeUndefined()
    expect(asides()).toEqual(aside)
  })

  it('sets an unknown schema version aside instead of overwriting it', async () => {
    await add(mk('one'), { dir })
    const [f] = jsonFiles()
    const future = JSON.stringify({ schemaVersion: 99, drafts: [{ body: 'from the future' }] })
    writeFileSync(join(dir, f), future)
    const r = await add(mk('two'), { dir })
    expect(r.warning).toMatch(/schema version 99/)
    expect(readFileSync(join(dir, asides()[0]), 'utf8')).toBe(future)
    expect((await list(H, R, 7, { dir })).drafts.map((d) => d.body)).toEqual(['two'])
  })

  it('breaks a stale lock from a dead pid once, with no overlap between acquirers', async () => {
    await add(mk('seed'), { dir })
    const [f] = jsonFiles()
    writeFileSync(join(dir, `${f}.lock`), '2147483646:dead')
    const results = await Promise.all([add(mk('a'), { dir }), add(mk('b'), { dir }), add(mk('c'), { dir })])
    expect(results.every((r) => r.draft)).toBe(true)
    expect((await list(H, R, 7, { dir })).drafts.map((d) => d.body).sort()).toEqual(['a', 'b', 'c', 'seed'])
    expect(readdirSync(dir).filter((x) => x.includes('.lock'))).toEqual([])
  })

  it('never removes a live holder lock', async () => {
    await add(mk('seed'), { dir })
    const [f] = jsonFiles()
    const lock = join(dir, `${f}.lock`)
    writeFileSync(lock, `${process.pid}:other`)
    let done = false
    const p = add(mk('late'), { dir }).then(() => { done = true })
    await new Promise((r) => setTimeout(r, 200))
    expect(done).toBe(false)
    rmSync(lock)
    await p
    expect(done).toBe(true)
  })

  it('does not lose drafts when two processes write the same PR concurrently', async () => {
    const worker = fileURLToPath(new URL('./store.concurrency-worker.js', import.meta.url))
    const N = 15
    const run = (tag) => new Promise((resolve, reject) => {
      const c = fork(worker, [dir, tag, String(N)], { stdio: 'ignore' })
      c.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`worker ${tag} exit ${code}`))))
    })
    await Promise.all([run('A'), run('B')])
    const { drafts } = await list(H, R, 7, { dir })
    expect(drafts).toHaveLength(2 * N)
    expect(new Set(drafts.map((d) => d.body)).size).toBe(2 * N)
  }, 30_000)
})
