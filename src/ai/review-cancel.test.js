// #900 T2: cancelling a review (AbortSignal reaches the provider), "use X once", and the plain provider states.
import { describe, it, expect, vi, beforeEach } from 'vitest'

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
const { getAICodeReview, listProviders } = await import('./index.js')
const { logAiUsage } = await import('./usage.js')
const claude = await import('./providers/claude-code.js')
const codex = await import('./providers/codex.js')
const gemini = await import('./providers/gemini-cli.js')
const api = await import('./providers/anthropic-api.js')
const compat = await import('./providers/openai-compatible.js')

const ready = { available: true }
const review = (extra = {}) => getAICodeReview({ diff: 'x', prTitle: 't', prBody: '', ...extra })

beforeEach(() => {
  clearDetectionCache()
  delete process.env.LAZYHUB_AI_PROVIDER
  cfg.value = { ai: { review: { provider: 'auto', timeout_ms: 120000, fallback: false } }, defaults: {} }
  claude.detect.mockResolvedValue(ready)
  codex.detect.mockResolvedValue(ready)
  gemini.detect.mockResolvedValue({ available: false, reason: 'gemini CLI not found on PATH' })
  api.detect.mockResolvedValue({ available: false, reason: 'no Anthropic API key: set [ai].anthropic_api_key or ANTHROPIC_API_KEY' })
  compat.detect.mockResolvedValue({ available: false, reason: '[ai.openai_compatible].base_url is empty' })
  for (const m of [claude, codex, gemini, api, compat]) m.complete.mockClear()
  logAiUsage.mockClear()
})

describe('cancel', () => {
  it('passes the abort signal to the provider; aborting rejects with "cancelled" and logs a failed call', async () => {
    const ac = new AbortController()
    claude.complete.mockImplementationOnce(({ signal }) => new Promise((_, reject) => {
      signal.addEventListener('abort', () => reject(Object.assign(new Error('Aborted'), { name: 'AbortError' })))
    }))
    const run = review({ signal: ac.signal })
    await vi.waitFor(() => expect(claude.complete).toHaveBeenCalled())
    expect(claude.complete.mock.calls[0][0].signal).toBe(ac.signal)
    ac.abort()
    await expect(run).rejects.toMatchObject({ code: 'cancelled' })
    expect(logAiUsage).toHaveBeenCalledWith(expect.objectContaining({ provider: 'claude-code', success: false }))
  })

  it('an already-aborted signal calls no provider', async () => {
    const ac = new AbortController(); ac.abort()
    await expect(review({ signal: ac.signal })).rejects.toMatchObject({ code: 'cancelled' })
    expect(claude.complete).not.toHaveBeenCalled()
  })

  it('tells the caller which provider was chosen', async () => {
    const onProvider = vi.fn()
    await review({ onProvider })
    expect(onProvider).toHaveBeenCalledWith({ id: 'claude-code', displayName: 'Claude Code' })
  })
})

describe('use X once', () => {
  it('runs that ready provider for this call only and changes nothing in the config', async () => {
    cfg.value.ai.review.provider = 'gemini-cli'   // the configured choice is not ready ...
    const before = JSON.stringify(cfg.value)
    const r = await review({ useProvider: 'codex' })
    expect(r.suggestions).toEqual([])
    expect(codex.complete).toHaveBeenCalledTimes(1)
    expect(claude.complete).not.toHaveBeenCalled()
    expect(JSON.stringify(cfg.value)).toBe(before)
    expect((await selectProvider().catch(e => e)).code).toBe('provider-unavailable')  // ... and still is
  })

  it('a provider that is not ready fails with the structured error and is never called', async () => {
    const err = await review({ useProvider: 'gemini-cli' }).catch(e => e)
    expect(err.code).toBe('provider-unavailable')
    expect(err.reason).toBe('gemini CLI not found on PATH')
    expect(gemini.complete).not.toHaveBeenCalled()
  })

  it('the openai-compatible chat provider is not a review choice', async () => {
    compat.detect.mockResolvedValue(ready)
    expect((await review({ useProvider: 'openai-compatible' }).catch(e => e)).code).toBe('no-provider')
  })
})

describe('provider states', () => {
  it('reports ready, not installed, not logged in and disabled in plain words', async () => {
    claude.detect.mockResolvedValue({ available: false, reason: 'unavailable: run `claude setup-token`' })
    const byId = Object.fromEntries((await listProviders()).map(p => [p.id, p.state]))
    expect(byId).toMatchObject({
      codex: 'ready', 'claude-code': 'not logged in', 'gemini-cli': 'not installed', 'openai-compatible': 'disabled',
    })
  })
})
