// `lazyhub ai status` / doctor AI report (#364): modes and reasons only, never a credential.
// Provider detection and the consent lookup are stubbed, so no AI CLI or config file is touched.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { listProviderStatus } from '../../ai/detect.js'
import { hasLoginConsent } from '../../ai/login.js'
import { formatAiReport } from './ai.js'

vi.mock('../../ai/detect.js', () => ({ listProviderStatus: vi.fn() }))
vi.mock('../../ai/login.js', () => ({ hasLoginConsent: vi.fn(() => false) }))

afterEach(() => { vi.resetAllMocks(); vi.unstubAllEnvs() })

const row = (id, extra) => ({ id, displayName: id, available: false, ...extra })
const lineFor = (text, id) => text.split('\n').find(l => l.startsWith(`  ${id}:`))

describe('formatAiReport', () => {
  it('names each provider with its mode, and the reason when it is unavailable', async () => {
    listProviderStatus.mockResolvedValue([
      row('codex', { available: true, authMode: 'login' }),
      row('anthropic-api', { available: true, authMode: 'api-key' }),
      row('gemini-cli', { reason: 'gemini not found on PATH' }),
      row('openai-compatible', {}),
    ])
    const text = await formatAiReport()
    expect(text.split('\n')[0]).toBe('AI providers')
    expect(lineFor(text, 'codex')).toBe('  codex: login mode (consented)')
    expect(lineFor(text, 'anthropic-api')).toBe('  anthropic-api: ready')
    expect(lineFor(text, 'gemini-cli')).toBe('  gemini-cli: gemini not found on PATH')
    expect(lineFor(text, 'openai-compatible')).toBe('  openai-compatible: unavailable')
    expect(text).toContain('claude setup-token')
    expect(text).toContain('lazyhub ai login enable codex')
    expect(text.endsWith('\n')).toBe(true)
  })

  it('says CLAUDE_CODE_OAUTH_TOKEN is set for claude-code without printing its value', async () => {
    const secret = 'sk-ant-oat01-test-only-not-a-real-token'
    vi.stubEnv('CLAUDE_CODE_OAUTH_TOKEN', secret)
    listProviderStatus.mockResolvedValue([row('claude-code', { available: true }), row('anthropic-api', { available: true })])
    const text = await formatAiReport()
    expect(lineFor(text, 'claude-code')).toBe('  claude-code: CLAUDE_CODE_OAUTH_TOKEN set')
    // The token only changes the claude-code line, never another provider's.
    expect(lineFor(text, 'anthropic-api')).toBe('  anthropic-api: ready')
    expect(text).not.toContain(secret)
  })

  it('reports claude-code as ready when no OAuth token is exported', async () => {
    vi.stubEnv('CLAUDE_CODE_OAUTH_TOKEN', '')
    listProviderStatus.mockResolvedValue([row('claude-code', { available: true })])
    expect(lineFor(await formatAiReport(), 'claude-code')).toBe('  claude-code: ready')
  })

  it('tags a consented login that is not the active mode, and not one that is', async () => {
    hasLoginConsent.mockImplementation(id => id === 'codex' || id === 'gemini-cli')
    listProviderStatus.mockResolvedValue([
      row('codex', { available: true, authMode: 'login' }),
      row('gemini-cli', { reason: 'login mode needs a newer gemini' }),
      row('anthropic-api', { reason: 'ANTHROPIC_API_KEY not set' }),
    ])
    const text = await formatAiReport()
    expect(lineFor(text, 'codex')).toBe('  codex: login mode (consented)')
    expect(lineFor(text, 'gemini-cli')).toBe('  gemini-cli: login mode needs a newer gemini [login consented]')
    expect(lineFor(text, 'anthropic-api')).toBe('  anthropic-api: ANTHROPIC_API_KEY not set')
  })

  it('cleans terminal control sequences out of a provider reason before printing it', async () => {
    listProviderStatus.mockResolvedValue([row('codex', { reason: 'bad\u001b[31m output\u0007 from codex' })])
    const line = lineFor(await formatAiReport(), 'codex')
    expect(line).not.toMatch(/[\u0000-\u001f\u007f]/)
    expect(line).toContain('codex')
  })
})
