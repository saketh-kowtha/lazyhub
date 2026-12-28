import { describe, expect, it } from 'vitest'
import { checkGh, resolveHosts } from './gh.js'
import { checkConfig } from './config.js'

describe('checkGh', () => {
  it('reports installed and logged in', async () => {
    const r = await checkGh({ probe: async () => ({ ok: true, version: '2.40.0' }), auth: async () => ({ ok: true }), env: {} })
    expect(r.ok).toBe(true)
    expect(r.checks.map(c => c.label)).toEqual(['gh installed (2.40.0)', 'Logged in to github.com'])
  })
  it('names the install step when gh is missing', async () => {
    const r = await checkGh({ probe: async () => ({ ok: false }) })
    expect(r.ok).toBe(false)
    expect(r.checks[0].label).toMatch(/not installed.*cli\.github\.com/)
  })
  it('says gh did not respond when it hangs', async () => {
    const r = await checkGh({ probe: async () => ({ ok: false, timedOut: true }) })
    expect(r.checks[0].label).toMatch(/did not respond/)
  })
  it('gives cause and command when not logged in', async () => {
    const failure = { cause: 'You are not signed in to GitHub.', fix: 'gh auth login', notes: [] }
    const r = await checkGh({ probe: async () => ({ ok: true }), auth: async () => ({ ok: false, failure }), env: {} })
    expect(r.ok).toBe(false)
    expect(r.checks[1].label).toBe('github.com: You are not signed in to GitHub.; Run: gh auth login')
  })
})

// #751: doctor checks the host lazyhub will use, not always github.com.
describe('checkGh host selection (#751)', () => {
  const probe = async () => ({ ok: true })
  const stub = loggedIn => {
    const asked = []
    const auth = async host => {
      asked.push(host)
      if (loggedIn.includes(host)) return { ok: true }
      return { ok: false, failure: { cause: 'You are not signed in to GitHub.', fix: host === 'github.com' ? 'gh auth login' : `gh auth login --hostname ${host}`, notes: [] } }
    }
    return { auth, asked }
  }

  it('resolves GH_HOST, then the saved repo_host, then github.com', () => {
    expect(resolveHosts({ env: { GH_HOST: 'ghe.example' }, savedHost: 'galaxy' })).toEqual({ used: 'ghe.example', source: 'GH_HOST', others: ['galaxy', 'github.com'] })
    expect(resolveHosts({ env: {}, savedHost: 'galaxy' })).toEqual({ used: 'galaxy', source: 'saved repo_host', others: ['github.com'] })
    expect(resolveHosts({ env: {}, savedHost: '' })).toEqual({ used: 'github.com', source: 'default', others: [] })
    expect(resolveHosts({ env: {}, savedHost: 'GitHub.com' })).toMatchObject({ used: 'GitHub.com', others: [] })
  })

  it('a broken login on the saved Enterprise host fails, names the host and gives the fix, though github.com is fine', async () => {
    const { auth, asked } = stub(['github.com'])
    const r = await checkGh({ probe, auth, env: {}, savedHost: 'galaxy' })
    expect(asked).toEqual(['galaxy', 'github.com'])
    expect(r.ok).toBe(false)
    const labels = r.checks.map(c => c.label)
    expect(labels.some(l => l.includes('Logged in to github.com') && l.includes('not the host lazyhub uses'))).toBe(true)
    const bad = r.checks.find(c => !c.ok)
    expect(bad.label).toContain('galaxy')
    expect(bad.label).toContain('gh auth login --hostname galaxy')
    expect(labels.join('\n')).not.toMatch(/^Logged in to github\.com$/m)
  })

  it('a good login on the saved host passes and github.com being logged out does not fail it', async () => {
    const { auth } = stub(['galaxy'])
    const r = await checkGh({ probe, auth, env: {}, savedHost: 'galaxy' })
    expect(r.ok).toBe(true)
    expect(r.checks.map(c => c.label)).toEqual(expect.arrayContaining([
      expect.stringMatching(/^Logged in to galaxy \(the host lazyhub uses, from saved repo_host\)$/),
      expect.stringMatching(/^Not logged in to github\.com \(not the host lazyhub uses/),
    ]))
  })

  it('GH_HOST wins over the saved host and is the one that can fail', async () => {
    const { auth, asked } = stub(['galaxy', 'github.com'])
    const r = await checkGh({ probe, auth, env: { GH_HOST: 'ghe.example' }, savedHost: 'galaxy' })
    expect(asked[0]).toBe('ghe.example')
    expect(r.ok).toBe(false)
    expect(r.checks.find(c => !c.ok).label).toContain('from GH_HOST')
  })

  it('an invalid host name is a failure and is never passed to gh', async () => {
    const { auth, asked } = stub([])
    const r = await checkGh({ probe, auth, env: { GH_HOST: '--bad host' }, savedHost: '' })
    expect(r.ok).toBe(false)
    expect(asked).toEqual([])
  })

  it('a hung gh on the used host names the host', async () => {
    const r = await checkGh({ probe, auth: async () => ({ ok: false, timedOut: true }), env: {}, savedHost: 'galaxy' })
    expect(r.checks.find(c => !c.ok).label).toMatch(/did not respond for galaxy/)
  })
})

describe('checkConfig on a fresh install (A6)', () => {
  it('a missing config file is not a failure', () => {
    const r = checkConfig({ configPath: '/nonexistent-lazyhub-dir/lazyhub.toml' })
    expect(r.ok).toBe(true)
    expect(r.checks[0]).toMatchObject({ ok: true })
    expect(r.checks[0].label).toMatch(/defaults are in use/)
  })
})
