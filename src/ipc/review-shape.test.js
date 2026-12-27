// P4a (#716, D2): the IPC `data` payload of each review kind equals what `lazyhub <kind> --json` prints for the
// same input. Both sides run the real executor and engines over the same stubbed `gh` (execa mocked, no network,
// no installed binary); only the transport differs.
import { beforeEach, describe, expect, it, vi } from 'vitest'

const gh = vi.hoisted(() => ({ calls: /** @type {string[][]} */ ([]) }))
vi.mock('execa', async () => {
  const { ghFixture } = await import('../test/review-gh-fixture.js')
  return {
    execa: vi.fn((_cmd, args = []) => {
      gh.calls.push([...args])
      const r = ghFixture(args)
      const result = 'err' in r ? { stdout: r.err.stdout || '', stderr: r.err.stderr, exitCode: r.err.code } : { stdout: r.out, stderr: '', exitCode: 0 }
      return Object.assign(Promise.resolve(result), { stdin: { write() {}, end() {} } })
    }),
  }
})

import { runReviewCli } from '../cli/review.js'
import { runReviewTool } from '../review-tools/index.js'
import { REPO } from '../test/review-gh-fixture.js'
import { REGISTRY, planRequest } from './registry.js'
import { createReads } from './reads.js'

const NOW = Date.parse('2026-11-20T10:05:00Z')
const now = () => NOW

// `lazyhub <command> <argv> --json`, in-process, returning the parsed stdout document.
async function cli(command, argv) {
  let out = ''
  const io = { stdout: { write: (s, cb) => { out += s; cb?.() } }, stderr: { write: (_s, cb) => cb?.() } }
  const code = await runReviewCli(command, [...argv, '--json'], {
    io,
    preflight: async () => ({ ok: true }),
    run: (name, args, o) => runReviewTool(name, args, { ...o, defaultRepo: REPO, now }),
  })
  expect(code).toBe(0)
  return JSON.parse(out)
}

// The IPC method, dispatched through the registry like the socket does.
async function ipc(name, params) {
  const plan = planRequest(REGISTRY, { id: 1, type: name, ...params }, { writesEnabled: false })
  expect(plan.reply).toBeUndefined()
  const reads = createReads(() => ({ repo: REPO }), { now })
  return REGISTRY.get(name).run(plan.params, { reads })
}

beforeEach(() => { gh.calls.length = 0 })

describe('IPC review methods return the --json envelope', () => {
  it.each([
    ['review-queue', { allRepos: true }, 'queue', []],
    ['review-queue', {}, 'queue', ['--repo', REPO]],
    ['evidence', { pr: 7 }, 'evidence', ['7']],
    ['why-red', { pr: 7 }, 'why-red', ['7']],
    ['why-red', { pr: 7, baseRuns: 2 }, 'why-red', ['7', '--base-runs', '2']],
    ['claims', { pr: 7 }, 'claims', ['7']],
    ['story', { pr: 7 }, 'story', ['7']],
    ['collisions', { pr: 7 }, 'collisions', ['7']],
    ['collisions', {}, 'collisions', []],
  ])('%s %j equals lazyhub %s --json', async (method, params, command, argv) => {
    const expected = await cli(command, argv)
    const out = await ipc(method, params)
    expect(out.ok).toBe(true)
    expect(out.data).toEqual(expected)
    expect(out.data.schema_version).toBe(1)
  })
})
