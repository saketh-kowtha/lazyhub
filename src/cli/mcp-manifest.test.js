import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { syncServerJson } from '../../scripts/sync-server-json.mjs'

const read = (f) => JSON.parse(readFileSync(fileURLToPath(new URL(`../../${f}`, import.meta.url)), 'utf8'))
const pkg = read('package.json')
const server = read('server.json')
const npmPkg = server.packages.find((p) => p.registryType === 'npm')

describe('MCP registry manifest (server.json)', () => {
  it('versions match package.json, so a release cannot publish a stale manifest', () => {
    expect(server.version).toBe(pkg.version)
    expect(npmPkg.version).toBe(pkg.version)
  })

  it('names the npm package and proves ownership through mcpName', () => {
    expect(npmPkg.identifier).toBe(pkg.name)
    expect(npmPkg.registryBaseUrl).toBe('https://registry.npmjs.org')
    expect(pkg.mcpName).toBe(server.name)
    expect(server.name).toMatch(/^io\.github\.saketh-kowtha\/[a-zA-Z0-9._-]+$/)
  })

  it('launches the stdio server with the real --mcp flag and carries no secrets', () => {
    expect(npmPkg.transport).toEqual({ type: 'stdio' })
    expect(npmPkg.packageArguments.map((a) => a.value)).toEqual(['--mcp'])
    expect(npmPkg.environmentVariables).toBeUndefined()
    expect(server.description.length).toBeLessThanOrEqual(100)
  })

  it('the version bump step rewrites both version fields', () => {
    expect(pkg.scripts.version).toContain('scripts/sync-server-json.mjs')
    const bumped = syncServerJson(server, '99.1.2')
    expect(bumped.version).toBe('99.1.2')
    expect(bumped.packages[0].version).toBe('99.1.2')
  })
})
