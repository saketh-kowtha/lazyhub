import { describe, expect, it } from 'vitest'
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

describe('syntax cache memory bound (#621)', () => {
  it('stays inside its byte budget with huge lines, and a trim under pressure empties it', async () => {
    const { clearSyntaxCache, syntaxCacheStats, SYNTAX_CACHE_MAX_BYTES } = await import('./highlight.js')
    const { setPressureProbe } = await import('../../../memory/pressure.js')
    clearSyntaxCache()
    for (let i = 0; i < 60; i++) syntaxHighlight(`const v${i} = "${'x'.repeat(60_000)}${i}"`, 'javascript', null, t)
    const stats = syntaxCacheStats()
    expect(stats.bytes).toBeLessThanOrEqual(SYNTAX_CACHE_MAX_BYTES + 60_100 * 4 * 8) // the newest entry is always kept
    expect(stats.entries).toBeLessThan(60)
    expect(stats.entries).toBeGreaterThan(0)
    const release = setPressureProbe(() => ({ used: 90, limit: 100 }))
    try {
      syntaxHighlight('const y = 2', 'javascript', null, t)
      expect(syntaxCacheStats().entries).toBe(0)
    } finally { release() }
  })
})
