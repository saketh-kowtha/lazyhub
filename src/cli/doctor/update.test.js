import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('./gh.js', () => ({ checkGh: async () => ({ ok: true, checks: [] }) }))
vi.mock('./config.js', async () => ({
  ...(await vi.importActual('./config.js')),
  checkConfig: () => ({ ok: true, configPath: '/x', checks: [], warnings: [], summary: {} }),
}))
vi.mock('../../update/install.js', async () => ({ ...(await vi.importActual('../../update/install.js')), currentVersion: () => '27.0.4' }))

const { runDoctor } = await import('./index.js')
const { writeCache } = await import('../../update/state.js')
const { validateConfig } = await import('../../config/schema.js')

let dir
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'lh-doc-')); process.env.LAZYHUB_STATE_DIR = dir; delete process.env.CI; delete process.env.LAZYHUB_NO_UPDATE_CHECK })
afterEach(() => { delete process.env.LAZYHUB_STATE_DIR; delete process.env.LAZYHUB_NO_UPDATE_CHECK; rmSync(dir, { recursive: true, force: true }) })

async function doctor(argv = []) {
  let text = ''
  await runDoctor(argv, { write: (s) => { text += s } }, { write: () => {} })
  return text
}

describe('doctor and the update cache', () => {
  it('reports an available update from the cache, as a warning not a failure', async () => {
    writeCache({ checkedAt: Date.now(), latest: '27.0.5', url: null, notifiedVersion: null })
    const text = await doctor()
    expect(text).toContain('Update available: lazyhub 27.0.5 (you have 27.0.4). Run `lazyhub update`.')
    const json = JSON.parse(await doctor(['--json']))
    expect(json).toMatchObject({ ok: true })
    expect(JSON.stringify(json)).not.toContain('Update available')
  })

  it('says nothing when current, when nothing is cached, or when the check is off', async () => {
    expect(await doctor()).not.toContain('Update available')
    writeCache({ checkedAt: Date.now(), latest: '27.0.4', url: null, notifiedVersion: null })
    expect(await doctor()).not.toContain('Update available')
    writeCache({ checkedAt: Date.now(), latest: '27.0.5', url: null, notifiedVersion: null })
    process.env.LAZYHUB_NO_UPDATE_CHECK = '1'
    expect(await doctor()).not.toContain('Update available')
  })
})

describe('[updates].check', () => {
  it('is a boolean option', () => {
    expect(validateConfig({ updates: { check: false } })).toMatchObject({ config: { updates: { check: false } }, warnings: [] })
    expect(validateConfig({ updates: { check: 'no' } }).warnings.join('\n')).toMatch(/updates\.check|\[updates\]/)
  })
})
