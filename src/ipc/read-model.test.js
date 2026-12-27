import { describe, expect, it } from 'vitest'
import {
  LIMITS, capPatch, checksShape, isRepoRelativePath, issueListFilter, noRepoError, notificationsShape, pageShape,
  prListFilter, reviewErrorToReply, stripControls, tailLines, upstreamError,
} from './read-model.js'

describe('error mapping', () => {
  it('maps a gh failure kind to fixed text, never gh words', () => {
    expect(upstreamError('repo_not_found')).toEqual({ ok: false, error: { code: 'not_found', message: 'not found, or not visible to the gh login' } })
    expect(upstreamError('offline').error).toEqual({ code: 'upstream', message: 'GitHub is unreachable' })
    expect(upstreamError('rate_limit').error.code).toBe('upstream')
    expect(upstreamError('unknown').error.message).toBe('GitHub request failed')
    expect(upstreamError(undefined).error.message).toBe('GitHub request failed')
    expect(upstreamError('__proto__').error.message).toBe('GitHub request failed')
    expect(noRepoError().error.code).toBe('not_found')
  })

  it('maps review-tool failures: input problems are bad_params, GitHub ones use the kind', () => {
    expect(reviewErrorToReply({ code: 'INVALID_NUMBER' }).error).toEqual({ code: 'bad_params', message: 'invalid parameters' })
    expect(reviewErrorToReply({ code: 'GITHUB_ERROR', extra: { kind: 'sso' } }).error.message).toMatch(/SAML/)
    expect(reviewErrorToReply({ code: 'SETUP' }).error.code).toBe('upstream')
    expect(reviewErrorToReply(new Error('token ghp_secret leaked')).error).toEqual({ code: 'upstream', message: 'GitHub request failed' })
    expect(reviewErrorToReply(null).error.code).toBe('upstream')
  })
})

describe('isRepoRelativePath (D3.5)', () => {
  it.each(['a.js', 'src/ipc/a.js', 'dir with space/f.txt', '.github/ci.yml', 'a/.b/c'])('accepts %j', (p) => {
    expect(isRepoRelativePath(p)).toBe(true)
  })
  it.each(['', '/etc/passwd', '../x', 'a/../b', 'a/./b', './a', 'a//b', 'a/', 'a\\b', 'C:\\x', 'C:/x', 'a\u0000b', 'a\nb', 'a\u001bb', 'a\u007f', 'x'.repeat(1025), 5, null, undefined])('rejects %j', (p) => {
    expect(isRepoRelativePath(p)).toBe(false)
  })
})

describe('stripControls', () => {
  it('drops escapes, NUL, DEL and C1 but keeps newline, tab and CR', () => {
    expect(stripControls('a\u001b[31mred\u001b[0m\u0000\u007f\u0085b\tc\r\nd')).toBe('a[31mred[0mb\tc\r\nd')
  })
})

describe('tailLines', () => {
  const log = Array.from({ length: 5000 }, (_, i) => `line ${i + 1}`).join('\n') + '\n'

  it('keeps the newest lines, defaulting to 200 and capping at 2000', () => {
    const d = tailLines(log)
    expect(d.lines).toHaveLength(LIMITS.RUN_LOG_DEFAULT_LINES)
    expect(d.lines.at(-1)).toBe('line 5000')
    expect(d).toMatchObject({ totalLines: 5000, truncated: true })
    expect(tailLines(log, { lines: 99999 }).lines).toHaveLength(2000)
    expect(tailLines(log, { lines: 3 }).lines).toEqual(['line 4998', 'line 4999', 'line 5000'])
  })

  it('is not truncated when everything fits, and handles empty input', () => {
    expect(tailLines('a\nb\n')).toEqual({ lines: ['a', 'b'], totalLines: 2, truncated: false })
    expect(tailLines('')).toEqual({ lines: [], totalLines: 0, truncated: false })
    expect(tailLines(undefined).lines).toEqual([])
  })

  it('cuts long lines, strips escapes and CR', () => {
    const r = tailLines(`x${'y'.repeat(5000)}\r\n\u001b[2Jhi\u0000\n`)
    expect(r.lines[0]).toHaveLength(LIMITS.RUN_LOG_LINE_CHARS)
    expect(r.lines[1]).toBe('[2Jhi')
    expect(r.truncated).toBe(true)
  })

  it('stays under the byte budget by dropping the oldest lines', () => {
    const big = Array.from({ length: 100 }, (_, i) => `${i}`.padEnd(900, 'z')).join('\n')
    const r = tailLines(big, { lines: 100, maxBytes: 5000 })
    expect(r.lines.length).toBeLessThan(100)
    expect(r.lines.at(-1)?.startsWith('99')).toBe(true)
    expect(Buffer.byteLength(r.lines.join('\n'))).toBeLessThanOrEqual(5000)
    expect(r.truncated).toBe(true)
  })
})

describe('capPatch', () => {
  it('passes a small patch through and cuts a big one at a line boundary', () => {
    expect(capPatch('@@ -1 +1 @@\n-a\n+b')).toEqual({ patch: '@@ -1 +1 @@\n-a\n+b', truncated: false, bytes: 17 })
    const big = Array.from({ length: 1000 }, (_, i) => `+line ${i}`).join('\n')
    const r = capPatch(big, 1000)
    expect(r.truncated).toBe(true)
    expect(Buffer.byteLength(r.patch)).toBeLessThanOrEqual(1000)
    expect(r.patch.split('\n').every(l => /^\+line \d+$/.test(l))).toBe(true)
    expect(r.bytes).toBe(Buffer.byteLength(big))
  })

  it('counts bytes, not characters, and strips escapes', () => {
    expect(capPatch('é'.repeat(100), 100).truncated).toBe(true)
    expect(capPatch('+\u001b]0;title\u0007x').patch).toBe('+]0;titlex')
    expect(LIMITS.PR_DIFF_MAX_BYTES).toBe(262144)
  })
})

describe('filters and shapes', () => {
  it('builds the PR list filter', () => {
    expect(prListFilter({})).toEqual({ states: ['open'], limit: 30 })
    expect(prListFilter({ state: 'all', scope: 'own', author: 'me', sort: 'oldest', limit: 5, cursor: 'abc' }))
      .toEqual({ states: ['open', 'closed', 'merged'], scope: 'own', author: 'me', sort: 'oldest', limit: 5, after: 'abc' })
    expect(prListFilter({ scope: 'all' })).not.toHaveProperty('scope')
  })

  it('builds the issue list filter', () => {
    expect(issueListFilter({})).toEqual({ state: 'open', limit: 30 })
    expect(issueListFilter({ state: 'closed', label: 'bug', assignee: 'a', author: 'b', cursor: 'c', limit: 2 }))
      .toEqual({ state: 'closed', label: 'bug', assignee: 'a', author: 'b', after: 'c', limit: 2 })
  })

  it('shapes pages with a cursor only when there is a next page', () => {
    expect(pageShape({ items: [1], hasNextPage: true, endCursor: 'x', totalCount: 9, exactTotal: false }))
      .toEqual({ items: [1], hasNextPage: true, nextCursor: 'x', totalCount: 9, exactTotal: false })
    expect(pageShape({ items: [1], hasNextPage: false, endCursor: 'x' })).toEqual({ items: [1], hasNextPage: false, nextCursor: null, totalCount: 1 })
  })

  it('turns array flags into booleans and never carries gh error text', () => {
    const n = Object.assign([{ id: '1' }], { truncated: true, partialError: 'HTTP 502: secret-ish stderr' })
    expect(notificationsShape(n)).toEqual({ notifications: [{ id: '1' }], truncated: true, partial: true })
    const c = Object.assign([{ name: 'a', status: 'completed' }, { name: '⚠ checks incomplete', status: 'incomplete' }], { truncated: false, error: 'boom' })
    expect(checksShape(c)).toEqual({ checks: [{ name: 'a', status: 'completed' }], truncated: false, partial: true })
  })
})
