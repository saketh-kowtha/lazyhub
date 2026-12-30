// #900 T2: aborting a review kills the Claude Code child. A fake `claude` shim stands in; no real CLI runs.
import { describe, it, expect, afterEach } from 'vitest'
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { complete } from './claude-code.js'
import { cleanupAllIsolated } from './_base.js'

const SAVED = { PATH: process.env.PATH, ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY }
let dir
afterEach(() => {
  cleanupAllIsolated()
  process.env.PATH = SAVED.PATH
  if (SAVED.ANTHROPIC_API_KEY === undefined) delete process.env.ANTHROPIC_API_KEY
  else process.env.ANTHROPIC_API_KEY = SAVED.ANTHROPIC_API_KEY
  if (dir) rmSync(dir, { recursive: true, force: true })
})

describe('claude-code complete() with an AbortSignal', () => {
  it('kills the child (and its helper) and throws AIError "cancelled"', async () => {
    dir = mkdtempSync(join(tmpdir(), 'lh-claude-abort-'))
    const pidFile = join(dir, 'pids')
    writeFileSync(join(dir, 'claude'), `#!/bin/sh\necho $$ > ${pidFile}\nsleep 30 &\necho $! >> ${pidFile}\nwait\n`)
    chmodSync(join(dir, 'claude'), 0o755)
    process.env.PATH = `${dir}:${SAVED.PATH}`
    process.env.ANTHROPIC_API_KEY = 'sk-test-not-real'

    const ac = new AbortController()
    const run = complete({ system: 's', user: 'u', timeoutMs: 20_000, signal: ac.signal })
    for (let i = 0; i < 60 && !(existsSync(pidFile) && readFileSync(pidFile, 'utf8').split('\n').filter(Boolean).length === 2); i++) {
      await new Promise(r => setTimeout(r, 50))
    }
    const pids = readFileSync(pidFile, 'utf8').split('\n').filter(Boolean).map(Number)
    expect(pids).toHaveLength(2)
    ac.abort()
    await expect(run).rejects.toMatchObject({ name: 'AIError', code: 'cancelled', provider: 'claude-code' })
    for (const pid of pids) {
      let alive = true
      for (let i = 0; i < 40 && alive; i++) {
        try { process.kill(pid, 0) } catch { alive = false }
        if (alive) await new Promise(r => setTimeout(r, 100))
      }
      expect(alive, `pid ${pid} still running`).toBe(false)
    }
  })
})
