// @ts-nocheck
/**
 * claude-plugin.test.js - the Claude Code plugin in integrations/claude-code (#604) must stay
 * valid JSON, start the real read-only MCP server, and mention only commands and tools that exist.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { USAGE } from './cli/usage.js'
import { TOOLS } from './daemon/mcp-adapter.js'

const ROOT = new URL('..', import.meta.url).pathname
const PLUGIN = join(ROOT, 'integrations/claude-code')
const readJson = rel => JSON.parse(readFileSync(join(ROOT, rel), 'utf8'))

/**
 * Every markdown file the plugin ships.
 *
 * @param {string} [dir]
 * @returns {string[]}
 */
function markdownFiles(dir = PLUGIN) {
  return readdirSync(dir, { withFileTypes: true }).flatMap(e =>
    e.isDirectory() ? markdownFiles(join(dir, e.name)) : e.name.endsWith('.md') ? [join(dir, e.name)] : [])
}

describe('Claude Code plugin (#604)', () => {
  it('its JSON files parse and name the plugin consistently', () => {
    const manifest = readJson('integrations/claude-code/.claude-plugin/plugin.json')
    const market = readJson('.claude-plugin/marketplace.json')
    readJson('integrations/claude-code/.mcp.json')
    expect(manifest.name).toBe('lazyhub')
    const entry = market.plugins.find(p => p.name === manifest.name)
    expect(entry, 'marketplace entry name must equal the plugin name').toBeTruthy()
    expect(existsSync(join(ROOT, entry.source, '.claude-plugin/plugin.json'))).toBe(true)
  })

  it('starts only `lazyhub --mcp` and carries no credentials', () => {
    const raw = readFileSync(join(PLUGIN, '.mcp.json'), 'utf8')
    const servers = JSON.parse(raw).mcpServers
    expect(Object.keys(servers)).toEqual(['lazyhub'])
    const { command, args, env } = servers.lazyhub
    expect(command).toBe('npx')
    // npx fetches the package; what lazyhub itself receives is exactly `--mcp`.
    expect(args).toEqual(['-y', 'lazyhub', '--mcp'])
    expect(args.slice(args.indexOf('lazyhub') + 1)).toEqual(['--mcp'])
    expect(env).toBeUndefined()
    expect(raw).not.toMatch(/token|secret|password|GH_|ANTHROPIC/i)
    expect(USAGE).toContain('--mcp')
  })

  it('ships the four commands and the skill', () => {
    for (const name of ['review-queue', 'why-red', 'claims', 'fix-ci']) {
      expect(existsSync(join(PLUGIN, 'commands', `${name}.md`)), name).toBe(true)
    }
    expect(existsSync(join(PLUGIN, 'skills/lazyhub/SKILL.md'))).toBe(true)
  })

  it('mentions only lazyhub commands that exist in --help and MCP tools the server offers', () => {
    const helpCommands = new Set([...USAGE.matchAll(/^ {2}([a-z][a-z-]*)\b/gm)].map(m => m[1]))
    const toolNames = new Set(TOOLS.map(t => t.name))
    const seen = new Set()
    for (const file of markdownFiles()) {
      const text = readFileSync(file, 'utf8')
      // A command is any word after `lazyhub ` that is followed by an argument, a flag or a closing quote.
      for (const [, cmd] of text.matchAll(/\blazyhub ([a-z][a-z-]*)(?= (?:<pr>|\[<pr>\]|--)|`)/g)) seen.add(cmd)
      for (const [, tool] of text.matchAll(/MCP tool `([a-z_]+)`/g)) {
        expect(toolNames.has(tool), `${file}: unknown MCP tool ${tool}`).toBe(true)
      }
      for (const [, tool] of text.matchAll(/^\| [^|]*\| `([a-z_]+)` \| `lazyhub ([a-z-]+)/gm)) {
        expect(toolNames.has(tool), `${file}: unknown MCP tool ${tool}`).toBe(true)
      }
    }
    for (const cmd of ['queue', 'why-red', 'claims']) expect(seen.has(cmd), cmd).toBe(true)
    for (const cmd of seen) expect(helpCommands.has(cmd), `lazyhub ${cmd} is not in --help`).toBe(true)
  })

  it('never tells the agent to write to GitHub', () => {
    for (const file of markdownFiles()) {
      expect(readFileSync(file, 'utf8'), file).not.toMatch(/gh (pr (merge|review|comment)|api -X (POST|PUT|PATCH|DELETE))/)
    }
    expect(readFileSync(join(PLUGIN, 'commands/fix-ci.md'), 'utf8')).toMatch(/Do not push/)
  })
})
