// The IPC registry and the committed contract snapshot must agree (#716, D2). The Lua client reads the same file.
// Regenerate with `npm run ipc:contract`.
import { readdirSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { renderContract, renderMethodsIndex } from '../src/ipc/contract.js'
import { REGISTRY, planRequest } from '../src/ipc/registry.js'

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8')
const fixture = JSON.parse(read('./fixtures/ipc-contract.json'))
const HINT = 'run `npm run ipc:contract`'

describe('ipc contract fixture', () => {
  it(`matches the registry byte for byte (${HINT})`, () => {
    expect(read('./fixtures/ipc-contract.json')).toBe(renderContract(REGISTRY))
  })

  it(`methods/index.js lists every method file (${HINT})`, () => {
    const dir = new URL('../src/ipc/methods/', import.meta.url)
    expect(read('../src/ipc/methods/index.js')).toBe(renderMethodsIndex(readdirSync(dir)))
  })

  it('has the D2 shape: protocol, frame, closed error enum, sorted kebab-case methods', () => {
    expect(fixture.protocol).toEqual({ major: 1, minor: expect.any(Number) })
    expect(fixture.frame).toEqual({ v: 1, maxBytes: 1024 * 1024 })
    expect(fixture.errorCodes).toEqual([
      'unknown_method', 'bad_params', 'unauthorized', 'writes_disabled', 'not_found', 'rate_limited', 'stale', 'upstream', 'internal',
    ])
    const names = fixture.methods.map(m => m.name)
    expect(names).toEqual([...names].sort())
    for (const m of fixture.methods) {
      expect(m.name).toMatch(/^[a-z]+(-[a-z]+)*$/)
      expect(Object.keys(m).sort()).toEqual(['limits', 'name', 'params', 'response', 'since', 'write'])
      expect(typeof m.write).toBe('boolean')
      expect(m.since).toBeLessThanOrEqual(fixture.protocol.minor)
    }
  })

  it('every write method is refused without allow_writes, and every method rejects an unknown param', () => {
    for (const m of fixture.methods) {
      const refused = planRequest(REGISTRY, { id: 1, type: m.name, zzz: 1 }, { writesEnabled: false })
      if (m.write) expect(refused.reply).toMatchObject({ ok: false, code: 'writes_disabled' })
      const unknown = planRequest(REGISTRY, { id: 1, type: m.name, zzz: 1 }, { writesEnabled: true })
      expect(unknown.reply?.error).toEqual({ code: 'bad_params', message: 'unexpected param: zzz' })
    }
  })

  it('every method rejects a wrong-typed value for each declared param', () => {
    for (const m of fixture.methods) {
      for (const [key, spec] of Object.entries(m.params)) {
        const wrong = spec.type === 'string' ? 12345 : { nope: true }
        const r = planRequest(REGISTRY, { id: 1, type: m.name, [key]: wrong }, { writesEnabled: true })
        expect(r.reply?.error?.code, `${m.name}.${key}`).toBe('bad_params')
      }
    }
  })
})
