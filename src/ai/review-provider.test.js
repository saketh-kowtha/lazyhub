// #900 T1: review honours [ai.review].provider, the legacy [defaults].ai_provider alias, the
// saved timeout, and reports an unavailable choice with a reason and a next step.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { AIError } from './error.js'

const cfg = { value: {} }
vi.mock('../config/loader.js', () => ({ loadConfig: () => cfg.value }))
vi.mock('./usage.js', () => ({ logAiUsage: vi.fn() }))

const mk = (id, displayName) => ({
  id, displayName, authSource: id,
  capabilities: { systemPrompt: true, jsonMode: false, promptCaching: false },
  detect: vi.fn(),
  complete: vi.fn(async () => ({ text: '{"summary":"ok","suggestions":[]}', tokensIn: 1, tokensOut: 1 })),
})
vi.mock('./providers/claude-code.js', () => mk('claude-code', 'Claude Code'))
vi.mock('./providers/codex.js', () => mk('codex', 'Codex CLI'))
vi.mock('./providers/gemini-cli.js', () => mk('gemini-cli', 'Gemini CLI'))
vi.mock('./providers/anthropic-api.js', () => mk('anthropic-api', 'Anthropic API'))
vi.mock('./providers/openai-compatible.js', () => mk('openai-compatible', 'OpenAI-compatible HTTP'))

const { selectProvider, clearDetectionCache } = await import('./detect.js')
const { getAICodeReview } = await import('./index.js')
const claude = await import('./providers/claude-code.js')
const codex = await import('./providers/codex.js')
const gemini = await import('./providers/gemini-cli.js')
const api = await import('./providers/anthropic-api.js')
const compat = await import('./providers/openai-compatible.js')

const ready = { available: true }
beforeEach(() => {
  clearDetectionCache()
  delete process.env.LAZYHUB_AI_PROVIDER
  cfg.value = { ai: { review: { provider: 'auto', timeout_ms: 120000, fallback: false } }, defaults: {} }
  claude.detect.mockResolvedValue(ready)
  codex.detect.mockResolvedValue(ready)
  gemini.detect.mockResolvedValue({ available: false, reason: 'gemini CLI not found on PATH' })
  api.detect.mockResolvedValue({ available: false, reason: 'ANTHROPIC_API_KEY is not set' })
  compat.detect.mockResolvedValue({ available: false, reason: 'not configured' })
  for (const m of [claude, codex, gemini, api, compat]) m.complete.mockClear()
})

describe('review provider choice', () => {
  it('[ai.review].provider = "codex" selects codex although claude-code is ready', async () => {
    cfg.value.ai.review.provider = 'codex'
    expect((await selectProvider()).provider.id).toBe('codex')
  })

  it('auto keeps the priority order', async () => {
    expect((await selectProvider()).provider.id).toBe('claude-code')
  })

  it('legacy [defaults].ai_provider set in the user file selects that provider', async () => {
    cfg.value.defaults.ai_provider = 'codex'
    expect((await selectProvider()).provider.id).toBe('codex')
  })

  it('[ai.review].provider wins over the legacy alias', async () => {
    cfg.value.defaults.ai_provider = 'codex'
    cfg.value.ai.review.provider = 'claude-code'
    expect((await selectProvider()).provider.id).toBe('claude-code')
  })

  it('the old shipped default value "claude-code" in the legacy key is not an explicit choice', async () => {
    cfg.value.defaults.ai_provider = 'claude-code'
    claude.detect.mockResolvedValue({ available: false, reason: 'claude CLI not found on PATH' })
    expect((await selectProvider()).provider.id).toBe('codex')
  })

  it('LAZYHUB_AI_PROVIDER still beats the config', async () => {
    cfg.value.ai.review.provider = 'codex'
    process.env.LAZYHUB_AI_PROVIDER = 'claude-code'
    expect((await selectProvider()).provider.id).toBe('claude-code')
  })

  it('second opinion applies only under auto', async () => {
    const hint = 'claude[bot]'
    expect((await selectProvider({ authorHint: hint })).provider.id).toBe('codex')
    cfg.value.ai.review.provider = 'claude-code'
    const picked = await selectProvider({ authorHint: hint })
    expect(picked.provider.id).toBe('claude-code')
    expect(picked.secondOpinion).toBeNull()
  })
})

describe('unavailable choice', () => {
  it('fails with provider, reason, nextStep and alternatives; never silently falls back', async () => {
    cfg.value.ai.review.provider = 'gemini-cli'
    const err = await selectProvider().catch(e => e)
    expect(err).toBeInstanceOf(AIError)
    expect(err.code).toBe('provider-unavailable')
    expect(err.provider).toBe('gemini-cli')
    expect(err.reason).toBe('gemini CLI not found on PATH')
    expect(err.nextStep).toMatch(/\[ai\.review\]/)
    expect(err.alternatives.map(a => a.provider)).toEqual(['claude-code', 'codex'])
    expect(err.message).toContain('gemini CLI not found on PATH')
    expect(err.message).toContain(err.nextStep)
  })

  it('fallback = true tries the auto order instead', async () => {
    cfg.value.ai.review.provider = 'gemini-cli'
    cfg.value.ai.review.fallback = true
    expect((await selectProvider()).provider.id).toBe('claude-code')
  })

  it('agy is a known choice that is not built in yet: structured error, not "unknown"', async () => {
    cfg.value.ai.review.provider = 'agy'
    const err = await selectProvider().catch(e => e)
    expect(err.code).toBe('provider-unavailable')
    expect(err.provider).toBe('agy')
    expect(err.reason).toMatch(/not supported/)
    expect(err.alternatives.length).toBeGreaterThan(0)
  })
})

describe('getAICodeReview', () => {
  it('passes [ai.review].timeout_ms to the provider', async () => {
    cfg.value.ai.review.timeout_ms = 45000
    await getAICodeReview({ diff: 'x', prTitle: 't', prBody: '' })
    expect(claude.complete.mock.calls[0][0].timeoutMs).toBe(45000)
  })

  it('an explicit timeoutMs argument wins', async () => {
    await getAICodeReview({ diff: 'x', prTitle: 't', prBody: '', timeoutMs: 20000 })
    expect(claude.complete.mock.calls[0][0].timeoutMs).toBe(20000)
  })

  it('reports truncation instead of hiding it', async () => {
    const big = Array.from({ length: 3000 }, (_, i) => `+line ${i} of a very long added file`).join('\n')
    const r = await getAICodeReview({ diff: `diff --git a/f b/f\n--- a/f\n+++ b/f\n@@ -0,0 +1,3000 @@\n${big}`, prTitle: 't', prBody: '' })
    expect(r.coverage.truncated).toBe(true)
    expect(r.coverage.shownChars).toBe(16000)
    expect(r.coverage.totalChars).toBeGreaterThan(16000)
    const small = await getAICodeReview({ diff: '+a', prTitle: 't', prBody: '' })
    expect(small.coverage.truncated).toBe(false)
  })
})
