import { describe, expect, it } from 'vitest'
import { hasOverlongLine, MAX_HIGHLIGHT_LINE_CHARS } from '../../../highlight.js'
import { t } from '../../../theme.js'
import { stripAnsi } from '../../../utils-core.js'
import { expandTabs, syntaxHighlight } from './highlight.js'

describe('diff tab expansion (#426)', () => {
  it('expands tabs to the next tab stop', () => {
    expect(expandTabs('\tfoo')).toBe('    foo')
    expect(expandTabs('ab\tc')).toBe('ab  c')
    expect(expandTabs('abcd\tc')).toBe('abcd    c')
    expect(expandTabs('a\t\tb', 2)).toBe('a   b')
    expect(expandTabs('plain')).toBe('plain')
  })

  it('counts wide characters by display width when finding the tab stop', () => {
    expect(expandTabs('中\t', 4)).toBe('中  ')
  })

  it('emits no raw TAB from syntaxHighlight, with or without a language', () => {
    expect(syntaxHighlight('\tconst x = 1', 'javascript', null, t)).not.toContain('\t')
    expect(syntaxHighlight('\tconst x = 1', null, null, t)).not.toContain('\t')
  })
})

describe('entity decoding order', () => {
  it('round-trips literal entity text instead of double-decoding it', () => {
    const out = stripAnsi(syntaxHighlight('const s = "&lt;&amp;lt;&amp;amp;"', 'javascript', null, t))
    expect(out).toContain('&lt;&amp;lt;&amp;amp;')
    expect(syntaxHighlight('a < b && c', 'javascript', null, t)).toContain('&&')
  })
})

describe('long-line highlight cap (#625)', () => {
  const minified = 'var a=function(b,c){return b+c*"x"}+'.repeat(Math.ceil(500 * 1024 / 36)) + '0'

  it('renders a 500 KB minified line plain and within the per-row budget', () => {
    syntaxHighlight('const warm = 1', 'javascript', null, t) // load hljs outside the timed region
    const times = []
    let out
    for (let i = 0; i < 5; i++) {
      const s = performance.now()
      out = syntaxHighlight(minified + ' '.repeat(i), 'javascript', null, t)
      times.push(performance.now() - s)
    }
    times.sort((a, b) => a - b)
    expect(times[2]).toBeLessThan(25) // uncapped this is ~500 ms; 5 ms target, slack for loaded CI
    expect(stripAnsi(out).trimEnd()).toBe(minified)
    expect(out).toBe(syntaxHighlight(minified + '    ', null, null, t))
  })

  it('treats lines up to the cap as highlightable and leaves normal lines unchanged', () => {
    expect(hasOverlongLine('a'.repeat(MAX_HIGHLIGHT_LINE_CHARS))).toBe(false)
    expect(hasOverlongLine('a'.repeat(MAX_HIGHLIGHT_LINE_CHARS + 1))).toBe(true)
    expect(hasOverlongLine('ok\n' + 'a'.repeat(MAX_HIGHLIGHT_LINE_CHARS + 1) + '\nok')).toBe(true)
    expect(hasOverlongLine(('short line\n').repeat(2000))).toBe(false) // long block, short lines
    expect(stripAnsi(syntaxHighlight('const x = 1', 'javascript', null, t))).toBe('const x = 1')
  })
})

describe('syntax cache memory bound (#621)', () => {
  it('stays inside its byte budget with huge lines, and a trim under pressure empties it', async () => {
    const { clearSyntaxCache, syntaxCacheStats, SYNTAX_CACHE_MAX_BYTES } = await import('./highlight.js')
    const { setPressureProbe } = await import('../../../memory/pressure.js')
    clearSyntaxCache()
    // Lines stay under the #625 long-line cap (overlong lines are never highlighted or cached), so it takes
    // a few hundred ~4 KB lines to pass the byte budget.
    const n = 700
    for (let i = 0; i < n; i++) syntaxHighlight(`const v${i} = "${'x'.repeat(4_000)}${i}"`, 'javascript', null, t)
    const stats = syntaxCacheStats()
    expect(stats.bytes).toBeLessThanOrEqual(SYNTAX_CACHE_MAX_BYTES + 4_100 * 4 * 8) // the newest entry is always kept
    expect(stats.entries).toBeLessThan(n)
    expect(stats.entries).toBeGreaterThan(0)
    const release = setPressureProbe(() => ({ used: 90, limit: 100 }))
    try {
      syntaxHighlight('const y = 2', 'javascript', null, t)
      expect(syntaxCacheStats().entries).toBe(0)
    } finally { release() }
  })
})
