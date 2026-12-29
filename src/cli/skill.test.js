import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync, statSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runSkill } from './skill.js'
import { renderAgentsMd, renderSkill, SKILL_COMMANDS } from '../skill/skill.js'
import { USAGE } from './usage.js'
import { TOOLS } from '../daemon/mcp-adapter.js'

let tmp, home, repo, outBuf, errBuf, io
const sink = buf => ({ write: s => { buf.push(s) } })

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), 'lazyhub-skill-'))
  home = join(tmp, 'home')
  repo = join(tmp, 'repo')
  mkdirSync(home)
  mkdirSync(join(repo, '.git'), { recursive: true })
  mkdirSync(join(repo, 'sub'))
  outBuf = []
  errBuf = []
  io = { home, cwd: join(repo, 'sub'), stdout: sink(outBuf), stderr: sink(errBuf) }
})
afterEach(() => rmSync(tmp, { recursive: true, force: true }))

const homeFiles = {
  claude: ['.claude', 'skills', 'lazyhub', 'SKILL.md'],
  codex: ['.agents', 'skills', 'lazyhub', 'SKILL.md'],
  agy: ['.gemini', 'config', 'skills', 'lazyhub', 'SKILL.md'],
}

describe('lazyhub skill install', () => {
  for (const [flag, parts] of Object.entries(homeFiles)) {
    it(`--${flag} writes the SKILL.md under HOME`, async () => {
      expect(await runSkill(['install', `--${flag}`], io)).toBe(0)
      const file = join(home, ...parts)
      expect(readFileSync(file, 'utf8')).toBe(renderSkill())
      expect(statSync(file).mode & 0o777).toBe(0o644)
      expect(statSync(join(home, parts[0])).mode & 0o077).toBe(0)
      expect(outBuf.join('')).toContain(file)
    })
  }

  it('--print writes to stdout only', async () => {
    expect(await runSkill(['install', '--claude', '--print'], io)).toBe(0)
    expect(outBuf.join('')).toBe(renderSkill())
    expect(readdirSync(home)).toEqual([])
  })

  it('with no target flag prints usage and writes nothing', async () => {
    expect(await runSkill(['install'], io)).toBe(0)
    expect(outBuf.join('')).toContain('--claude')
    expect(readdirSync(home)).toEqual([])
    expect(readdirSync(repo)).toEqual(['.git', 'sub'])
  })

  it('refuses to overwrite an existing file without --force', async () => {
    const file = join(home, ...homeFiles.claude)
    mkdirSync(join(file, '..'), { recursive: true })
    writeFileSync(file, 'mine')
    expect(await runSkill(['install', '--claude'], io)).toBe(1)
    expect(errBuf.join('')).toMatch(/already exists.*--force/)
    expect(readFileSync(file, 'utf8')).toBe('mine')
  })

  it('--force replaces the file, and not through a symlink', async () => {
    const file = join(home, ...homeFiles.claude)
    mkdirSync(join(file, '..'), { recursive: true })
    const victim = join(tmp, 'victim')
    writeFileSync(victim, 'keep')
    const { symlinkSync } = await import('node:fs')
    symlinkSync(victim, file)
    expect(await runSkill(['install', '--claude', '--force'], io)).toBe(0)
    expect(readFileSync(file, 'utf8')).toBe(renderSkill())
    expect(readFileSync(victim, 'utf8')).toBe('keep')
  })

  it('--project writes into the repository root, not the home folder', async () => {
    expect(await runSkill(['install', '--claude', '--codex', '--agy', '--project'], io)).toBe(0)
    expect(existsSync(join(repo, '.claude', 'skills', 'lazyhub', 'SKILL.md'))).toBe(true)
    expect(existsSync(join(repo, '.agents', 'skills', 'lazyhub', 'SKILL.md'))).toBe(true)
    expect(existsSync(join(repo, 'sub', '.claude'))).toBe(false)
    expect(readdirSync(home)).toEqual([])
  })

  it('a clash on any target writes none of them', async () => {
    const file = join(home, ...homeFiles.codex)
    mkdirSync(join(file, '..'), { recursive: true })
    writeFileSync(file, 'mine')
    expect(await runSkill(['install', '--claude', '--codex'], io)).toBe(1)
    expect(existsSync(join(home, ...homeFiles.claude))).toBe(false)
  })

  it('rejects an unknown option and an unknown subcommand with exit 2', async () => {
    expect(await runSkill(['install', '--bogus'], io)).toBe(2)
    expect(errBuf.join('')).toContain('unknown option: --bogus')
    expect(await runSkill(['remove'], io)).toBe(2)
    expect(readdirSync(home)).toEqual([])
  })
})

describe('SKILL.md content', () => {
  it('names only commands that exist in USAGE and stays short', () => {
    const text = renderSkill()
    expect(text.split('\n').length).toBeLessThan(80)
    expect(text.startsWith('---\nname: lazyhub\ndescription: ')).toBe(true)
    for (const c of SKILL_COMMANDS) {
      expect(USAGE).toMatch(new RegExp(`^  ${c.name}( |$)`, 'm') )
      expect(text).toContain(`lazyhub ${c.name}`)
    }
    for (const m of text.matchAll(/`lazyhub ([a-z-]+)/g)) {
      expect(SKILL_COMMANDS.map(c => c.name)).toContain(m[1])
    }
  })
})

describe('lazyhub skill install --print --agents-md (#830)', () => {
  it('prints the AGENTS.md block with every command, and writes nothing', async () => {
    expect(await runSkill(['install', '--print', '--agents-md'], io)).toBe(0)
    const text = outBuf.join('')
    expect(text).toBe(renderAgentsMd())
    expect(text.startsWith('## GitHub reviews with lazyhub\n')).toBe(true)
    expect(text.trimEnd().split('\n').length).toBeLessThanOrEqual(25)
    expect(SKILL_COMMANDS).toHaveLength(9)
    for (const c of SKILL_COMMANDS) {
      expect(text).toContain(c.sample)
      expect(USAGE).toMatch(new RegExp(`^ {2}${c.name}\\b`, 'm'))
    }
    expect(text).toMatch(/read-only/)
    expect(text).toMatch(/untrusted/)
    expect(text).toContain('schema_version')
    expect(readdirSync(home)).toEqual([])
  })

  it('--agents-md without --print is an error (exit 2) and writes nothing', async () => {
    expect(await runSkill(['install', '--claude', '--agents-md'], io)).toBe(2)
    expect(errBuf.join('')).toContain('--agents-md only works with --print')
    expect(outBuf.join('')).toBe('')
    expect(readdirSync(home)).toEqual([])
  })

  it('SKILL.md lists all nine commands, including merge-readiness, file-history and merged', () => {
    const text = renderSkill()
    for (const name of ['queue', 'evidence', 'why-red', 'claims', 'collisions', 'story', 'merge-readiness', 'file-history', 'merged']) {
      expect(text).toContain(`lazyhub ${name}`)
    }
  })
})

describe('skill table MCP names (#830)', () => {
  it('every command names a canonical MCP tool that exists, and SKILL.md shows it', () => {
    const names = new Set(TOOLS.map(t => t.name))
    for (const c of SKILL_COMMANDS) {
      expect(names.has(c.mcp), c.mcp).toBe(true)
      expect(renderSkill()).toContain(`\`${c.mcp}\``)
    }
    expect(renderSkill()).toContain('With the lazyhub MCP server configured, call the tool; otherwise run the command.')
    expect(renderSkill()).toContain('lazyhub never approves, merges or comments')
  })
})
