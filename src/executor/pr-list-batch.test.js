// Several PR list first pages in one gh call (#622): the pure query builder and splitter, the
// coalescer's fallback to one call per request, and listPRs() asked twice in the same tick.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { GhError } from './gh-error.js'
import { MAX_BATCH, buildPRListBatchQuery, createPageBatcher, prListBatchArgs, splitPRListBatch } from './pr-list-batch.js'

const runGh = vi.fn()
vi.mock('./core.js', () => ({ getRepo: r => r, repoPath: r => r, runGh: (...a) => runGh(...a) }))
const { listPRs } = await import('./prs.js')

const argOf = (args, name) => args.find(a => String(a).startsWith(`${name}=`))?.slice(name.length + 1)
const req = (n) => ({ searchQuery: `repo:o/r is:pr q${n}`, limit: 25, owner: 'o', name: 'r' })
const conn = (...numbers) => ({ pageInfo: { hasNextPage: false, endCursor: null }, nodes: numbers.map(number => ({ __typename: 'PullRequest', number, title: `t${number}`, state: 'OPEN', commits: { nodes: [] } })) })

describe('buildPRListBatchQuery / prListBatchArgs', () => {
  it('aliases one search and one repository check per request over a shared row fragment', () => {
    const query = buildPRListBatchQuery(' number title ', 2)
    expect(query).toMatch(/query\(\$q0: String!, \$l0: Int!, \$o0: String!, \$n0: String!, \$q1: String!, \$l1: Int!, \$o1: String!, \$n1: String!\)/)
    expect(query).toMatch(/p0: search\(type: ISSUE, first: \$l0, query: \$q0\)/)
    expect(query).toMatch(/p1: search\(type: ISSUE, first: \$l1, query: \$q1\)/)
    expect(query).toMatch(/r1: repository\(owner: \$o1, name: \$n1\) \{ id \}/)
    expect(query).toMatch(/fragment PRListRow on PullRequest \{ number title \}/)
  })

  it('passes search text and names as variables, never inside the query text', () => {
    const args = prListBatchArgs('number', [{ ...req(0), searchQuery: 'repo:o/r "x" $y' }, req(1)])
    expect(args.slice(0, 2)).toEqual(['api', 'graphql'])
    expect(argOf(args, 'q0')).toBe('repo:o/r "x" $y')
    expect(argOf(args, 'l1')).toBe('25')
    expect(argOf(args, 'o1')).toBe('o')
    expect(argOf(args, 'query')).not.toContain('repo:o/r')
    expect(args[args.indexOf('l0=25') - 1]).toBe('-F')
  })
})

describe('splitPRListBatch', () => {
  it('returns each alias in the single-read shape and null for a missing or malformed one', () => {
    const out = splitPRListBatch({ data: { p0: conn(1), p2: { nodes: 'x' } } }, 3)
    expect(out[0]).toEqual({ data: { search: conn(1) } })
    expect(out[1]).toBeNull()
    expect(out[2]).toBeNull()
    expect(splitPRListBatch(null, 2)).toEqual([null, null])
  })
})

describe('createPageBatcher', () => {
  const tick = () => new Promise(resolve => setTimeout(resolve, 0))

  it('answers requests made in one tick with one batch call and a lone request with a single call', async () => {
    const runBatch = vi.fn(async reqs => ({ data: Object.fromEntries(reqs.map((r, i) => [`p${i}`, conn(i)])) }))
    const runSingle = vi.fn(async () => ({ data: { search: conn(99) } }))
    const ask = createPageBatcher({ runBatch, runSingle })
    const [a, b] = await Promise.all([ask(req(0)), ask(req(1))])
    expect(runBatch).toHaveBeenCalledTimes(1)
    expect(runSingle).not.toHaveBeenCalled()
    expect(a.data.search.nodes[0].number).toBe(0)
    expect(b.data.search.nodes[0].number).toBe(1)
    await tick()
    expect(await ask(req(2))).toEqual({ data: { search: conn(99) } })
    expect(runBatch).toHaveBeenCalledTimes(1)
  })

  it('rejects every request with the same error, and calls gh once, when gh itself fails', async () => {
    const boom = new GhError({ message: 'API rate limit exceeded', stderr: 'rate limit', exitCode: 1, args: [] })
    const runBatch = vi.fn(async () => { throw boom })
    const runSingle = vi.fn(async () => ({ data: { search: conn(1) } }))
    const ask = createPageBatcher({ runBatch, runSingle })
    const [a, b] = await Promise.allSettled([ask(req(0)), ask(req(1))])
    expect(a).toMatchObject({ status: 'rejected', reason: boom })
    expect(b).toMatchObject({ status: 'rejected', reason: boom })
    expect(runBatch).toHaveBeenCalledTimes(1)
    expect(runSingle).not.toHaveBeenCalled()
    // gh health counts this one failed call once (src/hooks/useGhHealth.js).
    expect(boom[Symbol.for('lazyhub.sharedGhCall')]).toMatch(/^pr-list-batch#\d+$/)
  })

  it('hands requests back to their own calls when an alias is dropped or the batch shape is refused', async () => {
    const runSingle = vi.fn(async r => ({ data: { search: conn(Number(r.searchQuery.at(-1))) } }))
    const dropping = createPageBatcher({ runBatch: async () => ({ data: { p0: conn(7) } }), runSingle })
    const [c, d] = await Promise.all([dropping(req(0)), dropping(req(1))])
    expect(c.data.search.nodes[0].number).toBe(7)
    expect(d.data.search.nodes[0].number).toBe(1)
    expect(runSingle).toHaveBeenCalledTimes(1)

    runSingle.mockClear()
    const refused = createPageBatcher({ runBatch: async () => { throw new Error('schema') }, runSingle, isShapeError: () => true })
    const [e, f] = await Promise.all([refused(req(0)), refused(req(1))])
    expect([e.data.search.nodes[0].number, f.data.search.nodes[0].number]).toEqual([0, 1])
    expect(runSingle).toHaveBeenCalledTimes(2)
  })

  it('gives each request the error of its own call after a refused batch', async () => {
    const runSingle = vi.fn(async r => { if (r.searchQuery.endsWith('1')) throw new Error('only this one'); return { data: { search: conn(0) } } })
    const ask = createPageBatcher({ runBatch: async () => { throw new Error('batch') }, runSingle, isShapeError: () => true })
    const [a, b] = await Promise.allSettled([ask(req(0)), ask(req(1))])
    expect(a.status).toBe('fulfilled')
    expect(b).toMatchObject({ status: 'rejected', reason: { message: 'only this one' } })
  })

  it('splits more than MAX_BATCH requests into several batches', async () => {
    const runBatch = vi.fn(async reqs => ({ data: Object.fromEntries(reqs.map((r, i) => [`p${i}`, conn(i)])) }))
    const ask = createPageBatcher({ runBatch, runSingle: async () => null })
    await Promise.all(Array.from({ length: MAX_BATCH + 2 }, (_, i) => ask(req(i))))
    expect(runBatch.mock.calls.map(([reqs]) => reqs.length)).toEqual([MAX_BATCH, 2])
  })
})

describe('listPRs', () => {
  beforeEach(() => { runGh.mockReset() })

  it('asks two lists started in the same tick in one gh call and returns each its own rows', async () => {
    runGh.mockImplementation(async () => ({ data: { p0: conn(1, 2), p1: conn(3) } }))
    const [mine, review] = await Promise.all([listPRs('o/r', { author: '@me', limit: 25 }), listPRs('o/r', { reviewer: '@me', limit: 25 })])
    expect(runGh).toHaveBeenCalledTimes(1)
    const args = runGh.mock.calls[0][0]
    expect(argOf(args, 'q0')).toContain('author:@me')
    expect(argOf(args, 'q1')).toContain('review-requested:@me')
    expect(mine.map(p => p.number)).toEqual([1, 2])
    expect(review.map(p => p.number)).toEqual([3])
  })

  it('keeps a single list on its own query (with the repository check) and pages with the single query', async () => {
    runGh.mockImplementation(async args => (argOf(args, 'after')
      ? { data: { search: conn(2) } }
      : { data: { search: { pageInfo: { hasNextPage: true, endCursor: 'c1' }, nodes: conn(1).nodes } } }))
    const rows = await listPRs('o/r', { limit: 150 })
    expect(rows.map(p => p.number)).toEqual([1, 2])
    const first = runGh.mock.calls[0][0]
    expect(argOf(first, 'query')).toMatch(/repository\(owner: \$owner, name: \$name\) \{ id \}/)
    expect(argOf(first, 'limit')).toBe('100')
    expect(argOf(runGh.mock.calls[1][0], 'after')).toBe('c1')
  })

  it('rejects both lists with the same error after one gh call when gh fails', async () => {
    const boom = new GhError({ message: 'boom', stderr: 'boom', exitCode: 1, args: [] })
    runGh.mockRejectedValue(boom)
    const [a, b] = await Promise.allSettled([listPRs('o/r', { author: '@me' }), listPRs('o/r', { reviewer: '@me' })])
    expect(runGh).toHaveBeenCalledTimes(1)
    expect(a).toMatchObject({ status: 'rejected', reason: boom })
    expect(b).toMatchObject({ status: 'rejected', reason: boom })
  })

  it('runs each list on its own call when the batch comes back without an alias', async () => {
    runGh.mockImplementation(async args => (argOf(args, 'q0') ? { data: { p0: conn(5) } } : { data: { search: conn(6) } }))
    const [a, b] = await Promise.all([listPRs('o/r', { author: '@me' }), listPRs('o/r', { reviewer: '@me' })])
    expect(runGh).toHaveBeenCalledTimes(2)
    expect([a[0].number, b[0].number]).toEqual([5, 6])
  })
})
