// #900 T1: the review path uses the API key saved in [ai].anthropic_api_key, not only the env.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const cfg = { value: {} }
vi.mock('../../config/loader.js', () => ({ loadConfig: () => cfg.value }))

const { detect, complete } = await import('./anthropic-api.js')

const okFetch = () => vi.fn(async () => ({ ok: true, json: async () => ({ content: [{ text: 'hi' }], model: 'm', usage: {} }) }))

describe('anthropic-api key', () => {
  let saved
  beforeEach(() => { saved = process.env.ANTHROPIC_API_KEY; delete process.env.ANTHROPIC_API_KEY })
  afterEach(() => {
    if (saved === undefined) delete process.env.ANTHROPIC_API_KEY
    else process.env.ANTHROPIC_API_KEY = saved
    vi.unstubAllGlobals()
  })

  it('is available and used when only the saved key is set', async () => {
    cfg.value = { ai: { anthropic_api_key: 'sk-saved' } }
    expect((await detect()).available).toBe(true)
    const fetchMock = okFetch()
    vi.stubGlobal('fetch', fetchMock)
    await complete({ system: 's', user: 'u', maxTokens: 10 })
    expect(fetchMock.mock.calls[0][1].headers['x-api-key']).toBe('sk-saved')
  })

  it('the saved key wins over the env', async () => {
    cfg.value = { ai: { anthropic_api_key: 'sk-saved' } }
    process.env.ANTHROPIC_API_KEY = 'sk-env'
    const fetchMock = okFetch()
    vi.stubGlobal('fetch', fetchMock)
    await complete({ system: 's', user: 'u', maxTokens: 10 })
    expect(fetchMock.mock.calls[0][1].headers['x-api-key']).toBe('sk-saved')
  })

  it('falls back to the env, and is unavailable with neither', async () => {
    cfg.value = { ai: { anthropic_api_key: '' } }
    process.env.ANTHROPIC_API_KEY = 'sk-env'
    expect((await detect()).available).toBe(true)
    delete process.env.ANTHROPIC_API_KEY
    const d = await detect()
    expect(d.available).toBe(false)
    expect(d.reason).toMatch(/anthropic_api_key/)
  })

  it('applies timeoutMs to the request', async () => {
    cfg.value = { ai: { anthropic_api_key: 'sk-saved' } }
    const fetchMock = okFetch()
    vi.stubGlobal('fetch', fetchMock)
    await complete({ system: 's', user: 'u', maxTokens: 10, timeoutMs: 30000 })
    expect(fetchMock.mock.calls[0][1].signal).toBeInstanceOf(AbortSignal)
  })
})
