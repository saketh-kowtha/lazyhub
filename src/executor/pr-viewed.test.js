// #794: viewed state through the real runGh() and the fixture gh shim (test/support/gh-shim/viewed.mjs).
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

vi.mock('../daemon/audit.js', () => ({ writeAuditEntry: vi.fn(), hashArgs: vi.fn(() => 'h') }))
vi.mock('../cache.js', () => ({ invalidateRepoCache: vi.fn() }))

import { writeAuditEntry } from '../daemon/audit.js'
import { installShim } from '../../test/support/gh-shim/shim.mjs'
import { listPRFileViewedStates, markFileAsViewed, unmarkFileAsViewed } from '../executor.js'
import { REGISTRY } from '../ipc/registry.js'
import { effectiveWriteMethods } from '../ipc/contract.js'

let dir
let log
const saved = { PATH: process.env.PATH, LOG: process.env.LAZYHUB_GH_LOG, FAIL: process.env.LAZYHUB_GH_VIEWED_FAIL, STUCK: process.env.LAZYHUB_GH_VIEWED_STUCK, SOCK: process.env.LAZYHUB_DAEMON_SOCKET }
const calls = () => readFileSync(log, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l))

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'lh-viewed-'))
  installShim(join(dir, 'bin'), 'viewed')
  log = join(dir, 'gh.log')
  process.env.PATH = `${join(dir, 'bin')}:${saved.PATH}`
  process.env.LAZYHUB_GH_LOG = log
  delete process.env.LAZYHUB_DAEMON_SOCKET
})
afterAll(() => {
  for (const [k, v] of [['PATH', saved.PATH], ['LAZYHUB_GH_LOG', saved.LOG], ['LAZYHUB_GH_VIEWED_FAIL', saved.FAIL], ['LAZYHUB_GH_VIEWED_STUCK', saved.STUCK], ['LAZYHUB_DAEMON_SOCKET', saved.SOCK]]) {
    if (v === undefined) delete process.env[k]; else process.env[k] = v
  }
  delete process.env.LAZYHUB_GH_VIEWED_NOCURSOR
  rmSync(dir, { recursive: true, force: true })
})
beforeEach(() => {
  writeFileSync(log, '')
  delete process.env.LAZYHUB_GH_VIEWED_FAIL
  delete process.env.LAZYHUB_GH_VIEWED_STUCK
  delete process.env.LAZYHUB_GH_VIEWED_NOCURSOR
  vi.mocked(writeAuditEntry).mockClear()
})

describe('listPRFileViewedStates', () => {
  it('reads every cursor page and every state', async () => {
    const { pullRequestId, states } = await listPRFileViewedStates('o/r', 7)
    expect(pullRequestId).toBe('PR_node7')
    expect([...states]).toEqual([['a.js', 'VIEWED'], ['b.js', 'UNVIEWED'], ['c.js', 'DISMISSED'], ['d.js', 'VIEWED'], ['e.js', 'UNVIEWED']])
    const sent = calls()
    expect(sent).toHaveLength(3)
    expect(sent.map(a => a.find(x => x.startsWith('after='))?.slice(6))).toEqual([undefined, 'c1', 'c2'])
    for (const a of sent) {
      expect(a).toContain('number=7')
      expect(a[a.indexOf('number=7') - 1]).toBe('-F')
      expect(a).toContain('owner=o')
      expect(a[a.indexOf('owner=o') - 1]).toBe('-f')
    }
  })

  it('throws instead of returning a partial map when the cursor never advances', async () => {
    process.env.LAZYHUB_GH_VIEWED_STUCK = '1'
    await expect(listPRFileViewedStates('o/r', 7)).rejects.toThrow(/could not be read to the end/)
    // Stopped by the next === after check on the second page, not by the MAX_PAGES cap.
    expect(calls()).toHaveLength(2)
  })

  it('throws when GitHub says there is a next page but gives no cursor', async () => {
    process.env.LAZYHUB_GH_VIEWED_NOCURSOR = '1'
    await expect(listPRFileViewedStates('o/r', 7)).rejects.toThrow(/could not be read to the end/)
    expect(calls()).toHaveLength(1)
  })
})

describe('markFileAsViewed / unmarkFileAsViewed', () => {
  it('sends the mutation with string variables as -f, through the audited write path', async () => {
    expect(await markFileAsViewed('PR_node7', 'src/a.js')).toEqual({ ok: true })
    expect(await unmarkFileAsViewed('PR_node7', '@weird path.js')).toEqual({ ok: true })
    const [mark, unmark] = calls()
    expect(mark.find(a => a.startsWith('query='))).toMatch(/markFileAsViewed\(input: \{ pullRequestId: \$pullRequestId, path: \$path \}\)/)
    expect(unmark.find(a => a.startsWith('query='))).toContain('unmarkFileAsViewed(')
    for (const [a, path] of [[mark, 'src/a.js'], [unmark, '@weird path.js']]) {
      expect(a[a.indexOf('pullRequestId=PR_node7') - 1]).toBe('-f')
      expect(a[a.indexOf(`path=${path}`) - 1]).toBe('-f')
    }
    expect(writeAuditEntry.mock.calls.filter(([e]) => e.phase === 'intent')).toHaveLength(2)
  })

  it('is blocked, with no gh call, when the audit log is unavailable (#795)', async () => {
    vi.mocked(writeAuditEntry).mockImplementationOnce(() => { throw new Error('disk full') })
    const result = await markFileAsViewed('PR_node7', 'a.js')
    expect(result.ok).toBe(false)
    expect(typeof result.failure.cause).toBe('string')
    expect(calls()).toHaveLength(0)
  })

  it.each([
    ['sso_graphql', 'sso'],
    ['not_signed_in', 'not_signed_in'],
    ['rate_graphql', 'rate_limit'],
    ['repo_not_found_graphql', 'repo_not_found'],
    ['scope_unnamed', 'scope'],
    ['offline', 'offline'],
  ])('classifies a %s failure as %s and never returns raw stderr', async (fixture, kind) => {
    process.env.LAZYHUB_GH_VIEWED_FAIL = fixture
    const result = await markFileAsViewed('PR_node7', 'a.js')
    expect(result.ok).toBe(false)
    expect(result.failure.kind).toBe(kind)
    expect(typeof result.failure.cause).toBe('string')
    expect(result).not.toHaveProperty('stderr')
    expect(JSON.stringify(result)).not.toMatch(/https?:\/\/[^\s"]*\?/)
  })
})

describe('private per-user write: not on any agent or IPC surface (#794)', () => {
  it('is not an IPC method, in the write allow-list, or referenced by any agent-facing surface', () => {
    expect([...REGISTRY.keys()].filter(n => /viewed/i.test(n))).toEqual([])
    expect(effectiveWriteMethods(REGISTRY, true).filter(n => /viewed/i.test(n))).toEqual([])
    const surfaces = ['src/mcp.js', 'src/ipc.js', 'src/ipc-bridge.js', 'src/review-tools', 'src/ai-assistant.js', 'src/approval', 'src/ipc', 'src/daemon', 'src/cli']
    expect(surfaces.filter(p => !existsSync(p)), 'agent-facing surface no longer exists: update this list').toEqual([])
    const offenders = []
    const scan = p => {
      if (statSync(p).isDirectory()) { for (const f of readdirSync(p)) scan(join(p, f)); return }
      if (/\.(js|jsx|mjs)$/.test(p) && !/\.test\.jsx?$/.test(p) && /pr-viewed|markFileAsViewed|unmarkFileAsViewed|setFileViewedDeclared|prs\.setViewed|data\/mutations\/prs/.test(readFileSync(p, 'utf8'))) offenders.push(p)
    }
    surfaces.forEach(scan)
    expect(offenders).toEqual([])
  })
})
