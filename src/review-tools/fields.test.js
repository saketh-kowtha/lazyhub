// `fields` / `compact` (#826): selection of a review tool's `data`, the always-kept envelope, the
// untrusted list, errors, the MCP inputs and the size reduction of the compact preset. Real core,
// only `gh` is the fixture.
import { describe, expect, it, vi } from 'vitest'

vi.mock('execa', async () => {
  const { ghFixture } = await import('../test/review-gh-fixture.js')
  return {
    execa: vi.fn((_cmd, args = []) => {
      const r = ghFixture(args)
      const result = 'err' in r ? { stdout: r.err.stdout || '', stderr: r.err.stderr, exitCode: r.err.code } : { stdout: r.out, stderr: '', exitCode: 0 }
      return Object.assign(Promise.resolve(result), { stdin: { write() {}, end() {} } })
    }),
  }
})

import { REPO } from '../test/review-gh-fixture.js'
import { validateSchema } from '../test/json-schema-lite.js'
import { REVIEW_TOOLS, ReviewToolError, errorEnvelope, inputSchema, runReviewTool } from './index.js'
import { COMPACT_FIELDS, checkFields, hasPath, relaxSchema, selectFields } from './fields.js'
import { DATA_SCHEMAS, ENVELOPE_SCHEMA, ERROR_SCHEMA } from './schemas.js'

const NOW = Date.parse('2026-11-20T10:05:00Z')
const run = (/** @type {string} */ name, /** @type {any} */ args) => runReviewTool(name, args, { defaultRepo: REPO, now: () => NOW })
const CALLS = /** @type {Record<string, any>} */ ({
  review_queue: {},
  pr_evidence: { number: 7 },
  why_ci_red: { number: 7 },
  claims_check: { number: 7 },
  collisions: { number: 7 },
  review_story: { number: 7 },
  merge_readiness: { number: 7 },
  file_history: { path: 'src/app.js' },
  merged_prs: { since: '2026-11-01' },
})
const bytes = (/** @type {any} */ v) => JSON.stringify(v).length

describe('selectFields (pure)', () => {
  const data = { a: 1, o: { x: 1, y: { z: 2, w: 3 } }, list: [{ id: 1, t: 'a', n: { k: 1, j: 2 } }, { id: 2, t: 'b', n: null }], keep: [1, 2] }

  it('picks nested paths and applies a path through a list to every item', () => {
    expect(selectFields(data, ['o.y.z', 'list.id', 'list.n.k'])).toEqual({ o: { y: { z: 2 } }, list: [{ id: 1, n: { k: 1 } }, { id: 2, n: null }] })
  })

  it('a path naming an object or list keeps all of it, and a longer path inside it adds nothing', () => {
    expect(selectFields(data, ['o', 'o.x', 'keep'])).toEqual({ o: data.o, keep: [1, 2] })
  })

  it('never reorders or renames: keys keep the document order', () => {
    expect(Object.keys(selectFields(data, ['keep', 'a']))).toEqual(['a', 'keep'])
  })
})

describe('checkFields', () => {
  it('accepts documented paths, including nested and through arrays', () => {
    expect(checkFields('why_ci_red', ['state', 'checks.name', 'checks.excerpt.lines', 'checks.base_branch.verdict', 'state'])).toEqual({ fields: ['state', 'checks.name', 'checks.excerpt.lines', 'checks.base_branch.verdict'] })
    expect(checkFields('review_queue', ['groups.items.because']).problem).toBeUndefined()
  })

  it('accepts anything below an object the contract does not describe', () => {
    expect(checkFields('review_queue', ['scope.org']).problem).toBeUndefined()
  })

  it('an unknown name lists the valid top-level names', () => {
    const { problem } = checkFields('merge_readiness', ['nope'])
    expect(problem).toMatch(/unknown field "nope" for merge_readiness; valid top-level fields: ready, blockers, reviews, checks, mergeable, queue/)
  })

  it('an unknown nested name also lists what is valid there', () => {
    expect(checkFields('merge_readiness', ['reviews.nope']).problem).toMatch(/under reviews: decision, given, requested, truncated/)
  })

  it('refuses empty, non-list, malformed and oversized lists', () => {
    for (const bad of [[], 'state', null, [''], ['a..b'], [3], ['a b'], Array(61).fill('state')]) {
      expect(checkFields('why_ci_red', bad).problem, JSON.stringify(bad).slice(0, 40)).toBeTruthy()
    }
  })

  it('every compact preset is a valid field list for its tool', () => {
    expect(Object.keys(COMPACT_FIELDS)).toEqual(Object.keys(CALLS))
    for (const [tool, fields] of Object.entries(COMPACT_FIELDS)) expect(checkFields(tool, fields), tool).toEqual({ fields })
  })
})

describe('runReviewTool with fields (#826)', () => {
  it('selects nested fields, keeps the envelope and says what was selected', async () => {
    const full = await run('why_ci_red', { number: 7 })
    const out = await run('why_ci_red', { number: 7, fields: ['state', 'checks.name', 'checks.failing_step'] })
    expect(out.data).toEqual({ state: full.data.state, checks: full.data.checks.map((/** @type {any} */ c) => ({ name: c.name, failing_step: c.failing_step })) })
    for (const k of ['schema_version', 'tool', 'repo', 'generated_at', 'complete', 'notices']) expect(out[k]).toEqual(full[k])
    expect(out.selection).toEqual({ mode: 'fields', fields: ['state', 'checks.name', 'checks.failing_step'] })
    expect(full).not.toHaveProperty('selection')
  })

  it('the default output is unchanged by the feature (full document, no selection key)', async () => {
    const a = await run('merge_readiness', { number: 7 })
    const b = await run('merge_readiness', { number: 7, compact: false })
    expect(b).toEqual(a)
    expect(a).not.toHaveProperty('selection')
  })

  it('the selected result validates against the relaxed schema (fields optional)', async () => {
    const out = await run('why_ci_red', { number: 7, fields: ['checks.name'] })
    expect(validateSchema(out, ENVELOPE_SCHEMA)).toEqual([])
    expect(validateSchema(out.data, DATA_SCHEMAS.why_ci_red, '$.data')).not.toEqual([])
    expect(validateSchema(out.data, relaxSchema(DATA_SCHEMAS.why_ci_red), '$.data')).toEqual([])
  })

  it('relaxing keeps a property that is itself named required', () => {
    const relaxed = relaxSchema(DATA_SCHEMAS.merge_readiness)
    expect(relaxed.properties.checks.properties).toHaveProperty('required')
    expect(relaxed).not.toHaveProperty('required')
  })

  it('untrusted.fields lists only the paths still present after selection', async () => {
    const full = await run('why_ci_red', { number: 7 })
    expect(full.untrusted.fields).toContain('data.checks[].excerpt.lines')
    const noText = await run('why_ci_red', { number: 7, fields: ['state', 'total_failing'] })
    expect(noText.untrusted.fields).toEqual([])
    const some = await run('why_ci_red', { number: 7, fields: ['checks.name', 'checks.excerpt.lines'] })
    expect(some.untrusted.fields).toEqual(['data.checks[].name', 'data.checks[].excerpt.lines'])
  })

  it('selecting an untrusted field keeps it listed and drops its siblings', async () => {
    const out = await run('pr_evidence', { number: 7, fields: ['record.untrusted.title', 'head'] })
    expect(out.untrusted.fields).toEqual(['data.record.untrusted'])
    expect(Object.keys(out.data.record.untrusted)).toEqual(['title'])
    const bare = await run('pr_evidence', { number: 7, fields: ['head'] })
    expect(bare.untrusted.fields).toEqual([])
  })

  it('selection never hides that a list is cut: complete, notices and the cursor survive', async () => {
    const full = await run('review_queue', {})
    const out = await run('review_queue', { fields: ['truncation'] })
    expect(out.complete).toBe(false)
    expect(out.notices).toEqual(full.notices)
    expect(out.data.truncation.authored.next_cursor).toBe(full.data.truncation.authored.next_cursor)
  })

  it('fields wins over compact', async () => {
    const out = await run('merge_readiness', { number: 7, compact: true, fields: ['ready'] })
    expect(out.data).toEqual({ ready: expect.any(Boolean) })
    expect(out.selection.mode).toBe('fields')
  })

  it.each([
    [{ fields: ['nope'] }, /unknown field "nope" for pr_evidence; valid top-level fields: evidence_version, record, files, required_checks, head, errors, fetched_at/],
    [{ fields: [] }, /non-empty list/],
    [{ fields: 'state' }, /non-empty list/],
    [{ compact: 'yes' }, /compact must be true or false/],
  ])('refuses %j with INVALID_ARGUMENTS', async (extra, message) => {
    const err = await run('pr_evidence', { number: 7, ...extra }).catch(e => e)
    expect(err).toBeInstanceOf(ReviewToolError)
    expect(err.code).toBe('INVALID_ARGUMENTS')
    expect(err.message).toMatch(message)
    const doc = errorEnvelope('pr_evidence', err)
    expect(doc.error.class).toBe('invalid_args')
    expect(validateSchema(doc, ERROR_SCHEMA)).toEqual([])
  })
})

describe('compact preset per tool (#826)', () => {
  it.each(Object.entries(CALLS))('%s: smaller than the default, same envelope, relaxed schema holds', async (name, args) => {
    const full = await run(name, args)
    const compact = await run(name, { ...args, compact: true })
    expect(bytes(compact.data), name).toBeLessThan(bytes(full.data))
    expect(bytes(compact)).toBeLessThan(bytes(full))
    expect(compact.selection).toEqual({ mode: 'compact' })
    for (const k of ['schema_version', 'tool', 'complete', 'notices']) expect(compact[k]).toEqual(full[k])
    expect(validateSchema(compact, ENVELOPE_SCHEMA)).toEqual([])
    expect(validateSchema(compact.data, relaxSchema(DATA_SCHEMAS[/** @type {keyof typeof DATA_SCHEMAS} */ (name)]), '$.data')).toEqual([])
    // Every listed untrusted path exists in what is returned, and none was invented.
    for (const p of compact.untrusted.fields) expect(hasPath({ data: compact.data }, p), p).toBe(true)
    for (const p of compact.untrusted.fields) expect(full.untrusted.fields).toContain(p)
  })

  it('compact drops the long log excerpt lines but keeps where the failure is', async () => {
    const c = (await run('why_ci_red', { number: 7, compact: true })).data.checks[0]
    expect(c.excerpt).not.toHaveProperty('lines')
    expect(c.excerpt.locations.length).toBeGreaterThan(0)
    expect(c.likely_changed_lines.items[0]).not.toHaveProperty('code')
  })

  it('compact pr_evidence drops the description body but keeps the title', async () => {
    const d = (await run('pr_evidence', { number: 7, compact: true })).data
    expect(d.record.untrusted).not.toHaveProperty('body')
    expect(d.record.untrusted.title).toBeTruthy()
    expect(d).not.toHaveProperty('files')
  })

  it('compact keeps paging data: next_cursor and truncation', async () => {
    const d = (await run('file_history', { path: 'src/app.js', limit: 1, compact: true })).data
    expect(d).toHaveProperty('truncation')
    expect(d).toHaveProperty('next_cursor')
    const q = (await run('review_queue', { compact: true })).data
    expect(q.truncation.authored.next_cursor).toBe('Y3Vyc29yOjE=')
  })
})

describe('MCP inputs', () => {
  it('every review tool advertises fields and compact', () => {
    for (const t of REVIEW_TOOLS) {
      const s = inputSchema(t)
      expect(s.properties.fields).toMatchObject({ type: 'array', items: { type: 'string' } })
      expect(s.properties.compact).toMatchObject({ type: 'boolean' })
    }
  })

  it('tools/call honours fields and compact and reports a bad field as MCP_INVALID_ARGUMENTS', async () => {
    const { handleRequest } = await import('../daemon/mcp-adapter.js')
    const call = async (/** @type {any} */ args) => {
      const out = /** @type {string[]} */ ([])
      const w = vi.spyOn(process.stdout, 'write').mockImplementation(s => { out.push(String(s)); return true })
      try { await handleRequest({ id: 1, method: 'tools/call', params: { name: 'merge_readiness', arguments: { repo: REPO, number: 7, ...args } } }) } finally { w.mockRestore() }
      return JSON.parse(out[0]).result
    }
    const sel = await call({ fields: ['ready'] })
    expect(JSON.parse(sel.content[0].text).data).toEqual({ ready: expect.any(Boolean) })
    const compact = await call({ compact: true })
    expect(JSON.parse(compact.content[0].text).selection).toEqual({ mode: 'compact' })
    const bad = await call({ fields: ['nope'] })
    expect(bad.isError).toBe(true)
    expect(bad.content[0].text).toMatch(/^Error \[MCP_INVALID_ARGUMENTS\]: unknown field "nope" for merge_readiness; valid top-level fields: ready, blockers/)
  })
})
