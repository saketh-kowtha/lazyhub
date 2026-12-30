// #900 T2: what the AI review loading line, error panel and coverage notice say.
import { describe, it, expect } from 'vitest'
import { loadingLine, errorPanel, coverageNotice, wrapWords, PANEL_ROWS_MAX } from './ai-review-panel.js'
import { contentRows, overlayRows } from './rows-budget.js'

const keys = { cancel: 'Esc', settings: ',', use: i => String(i + 1) }
const statuses = [
  { id: 'claude-code', displayName: 'Claude Code', state: 'ready' },
  { id: 'codex', displayName: 'Codex', state: 'not logged in' },
  { id: 'gemini-cli', displayName: 'Gemini CLI', state: 'not installed' },
  { id: 'anthropic-api', displayName: 'Anthropic API', state: 'disabled' },
]
const text = panel => [panel.title, ...panel.rows.map(r => r.text)].join('\n')

describe('loadingLine', () => {
  it('names the provider, the whole seconds and the cancel key', () => {
    expect(loadingLine('Codex', 12.9, 'Esc')).toBe('Reviewing with Codex · 12s · Esc cancel')
    expect(loadingLine('Codex', 0, 'Esc')).toBe('Reviewing with Codex · 0s · Esc cancel')
  })
  it('before a provider is chosen it does not name one', () => {
    expect(loadingLine(null, 1, 'Esc')).toBe('Choosing a reviewer · 1s · Esc cancel')
  })
  it('cleans a provider name that carries terminal escapes', () => {
    expect(loadingLine('Co\x1b[2Jdex', 0, 'Esc')).not.toContain('\x1b')
  })
})

describe('errorPanel', () => {
  const unavailable = {
    code: 'provider-unavailable', providerName: 'Codex', reason: 'unavailable: set CODEX_API_KEY',
    nextStep: 'Set CODEX_API_KEY, or set [ai.review].provider = "auto"',
    alternatives: [{ provider: 'claude-code', displayName: 'Claude Code' }], statuses,
  }

  it('provider-unavailable: provider, reason, next step, every provider state, one key per alternative, settings and close', () => {
    const p = errorPanel(unavailable, 74, keys)
    const t = text(p)
    expect(p.title).toBe('Codex is not ready')
    expect(t).toContain('Reason: unavailable: set CODEX_API_KEY')
    expect(t).toContain('Next: Set CODEX_API_KEY')
    for (const s of statuses) expect(t).toMatch(new RegExp(`${s.displayName}\\s+${s.state}`))
    expect(t).toContain('1 use Claude Code once')
    expect(t).toContain(', settings ([ai.review])')
    expect(t).toContain('Esc close')
    expect(p.alternatives).toEqual(unavailable.alternatives)
  })

  it('offers one numbered key for each ready alternative and none without one', () => {
    const two = errorPanel({ ...unavailable, alternatives: [{ provider: 'a', displayName: 'A' }, { provider: 'b', displayName: 'B' }] }, 74, keys)
    expect(text(two)).toContain('1 use A once')
    expect(text(two)).toContain('2 use B once')
    expect(text(errorPanel({ ...unavailable, alternatives: [] }, 74, keys))).not.toMatch(/use .* once/)
  })

  it.each([
    ['no-provider', 'No AI reviewer is set up'],
    ['auth-required', 'Codex needs a login'],
    ['spawn-failed', 'Codex could not be started'],
    ['timeout', 'The review timed out'],
    ['rate-limited', 'The reviewer is rate limited'],
    ['malformed-response', "The reviewer's answer could not be read"],
    ['something-else', 'AI review failed'],
  ])('%s gets its own title and shows the message', (code, title) => {
    const p = errorPanel({ code, message: 'fixed message', providerName: 'Codex', statuses, alternatives: [] }, 74, keys)
    expect(p.title).toBe(title)
    expect(text(p)).toContain('fixed message')
    expect(text(p)).toContain('Esc close')
  })

  it('lists the provider states for provider-class errors only', () => {
    expect(text(errorPanel({ code: 'no-provider', message: 'm', statuses }, 74, keys))).toContain('Gemini CLI')
    expect(text(errorPanel({ code: 'timeout', message: 'm', statuses }, 74, keys))).not.toContain('Gemini CLI')
  })

  it('wraps to the width, cleans terminal escapes, and its height counts every row', () => {
    const p = errorPanel({ ...unavailable, reason: 'x'.repeat(30) + ' ' + 'word '.repeat(40) + '\x1b[2J' }, 40, keys)
    for (const r of p.rows) expect(r.text.length).toBeLessThanOrEqual(40)
    expect(text(p)).not.toContain('\x1b')
    expect(p.height).toBe(p.rows.length + 3)
  })

  it('fits an 80x24 terminal with the diff body keeping rows, for the worst realistic message', () => {
    const worst = errorPanel({
      ...unavailable, reason: 'unavailable: set CODEX_API_KEY or OPENAI_API_KEY (a `codex login` ChatGPT session is not shared with the isolated run)',
      nextStep: 'Set CODEX_API_KEY, or run `lazyhub ai login enable codex` after `codex login`, or set [ai.review].provider = "auto" (ready now: claude-code, gemini-cli)',
      alternatives: [{ provider: 'claude-code', displayName: 'Claude Code' }, { provider: 'gemini-cli', displayName: 'Gemini CLI' }],
    }, 80 - 6, keys)
    expect(worst.height).toBeLessThanOrEqual(PANEL_ROWS_MAX)
    const body = contentRows({ terminalRows: 24, ciRow: false, annotationRow: false, evidenceRow: false, overlay: overlayRows({ aiRows: worst.height }) })
    expect(body).toBeGreaterThanOrEqual(3)
  })
})

describe('coverageNotice', () => {
  it('says how much of the diff was reviewed when it was cut', () => {
    const n = coverageNotice({ truncated: true, shownChars: 16000, totalChars: 48213 })
    expect(n).toContain('Reviewed 16,000 of 48,213 characters (diff too large)')
    expect(n).toContain('not sent')
  })
  it('is absent when the whole diff was sent', () => {
    expect(coverageNotice({ truncated: false, shownChars: 90, totalChars: 90 })).toBeNull()
    expect(coverageNotice(undefined)).toBeNull()
  })
})

describe('wrapWords', () => {
  it('cuts a word longer than the width and never returns no row', () => {
    expect(wrapWords('a'.repeat(25), 10)).toEqual(['a'.repeat(10), 'a'.repeat(10), 'a'.repeat(5)])
    expect(wrapWords('', 10)).toEqual([''])
  })
})
