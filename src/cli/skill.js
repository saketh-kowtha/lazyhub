/**
 * cli/skill.js - `lazyhub skill install [--claude|--codex|--agy] [--print] [--force] [--project]` (#829).
 *
 * Writes one SKILL.md so an agent knows when to use lazyhub. Nothing is written unless a
 * target flag is given, an existing file is never replaced without --force, and nothing
 * touches the network.
 */

import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, parse, resolve } from 'node:path'
import { SKILL_TARGETS, renderAgentsMd, renderSkill } from '../skill/skill.js'

export const SKILL_USAGE = `Usage: lazyhub skill install [--claude|--codex|--agy] [--print [--agents-md]] [--force] [--project]

Write a short SKILL.md that tells a coding agent when to use lazyhub instead of raw gh.

Targets (pick at least one; with none, nothing is written):
  --claude     Claude Code: ~/.claude/skills/lazyhub/SKILL.md
  --codex      Codex:       ~/.agents/skills/lazyhub/SKILL.md
  --agy        Antigravity: ~/.gemini/config/skills/lazyhub/SKILL.md

Options:
  --project    install into the current repository instead of your home folder
               (.claude/skills for Claude Code, .agents/skills for Codex and agy)
  --print      write the SKILL.md to stdout and nothing else
  --agents-md  with --print: a short block to paste into your own AGENTS.md instead (never edited by lazyhub)
  --force      replace an existing file (never done without this flag)
  -h, --help   print this help
`

/**
 * Nearest ancestor of dir holding a .git entry, else dir.
 *
 * @param {string} dir
 * @returns {string}
 */
function repoRoot(dir) {
  let cur = resolve(dir)
  const { root } = parse(cur)
  for (;;) {
    if (existsSync(join(cur, '.git'))) return cur
    if (cur === root) return resolve(dir)
    cur = dirname(cur)
  }
}

/**
 * @param {string[]} args arguments after `install`
 * @returns {{error?: string, targets?: string[], print?: boolean, 'agents-md'?: boolean, force?: boolean, project?: boolean}}
 */
function parseInstallArgs(args) {
  const targets = []
  const flags = { print: false, force: false, project: false, 'agents-md': false }
  for (const arg of args) {
    const name = arg.slice(2)
    if (arg.startsWith('--') && Object.hasOwn(flags, name)) flags[name] = true
    else if (arg.startsWith('--') && Object.hasOwn(SKILL_TARGETS, name)) targets.push(name)
    else return { error: `unknown option: ${arg.slice(0, 40)}` }
  }
  return { targets, ...flags }
}

/**
 * @param {string[]} args arguments after `skill`
 * @param {{cwd?: string, home?: string, stdout?: {write: Function}, stderr?: {write: Function}}} [io]
 * @returns {Promise<number>} exit code
 */
export async function runSkill(args, io = {}) {
  const out = io.stdout ?? process.stdout
  const err = io.stderr ?? process.stderr
  const cwd = io.cwd ?? process.cwd()
  const home = io.home ?? homedir()
  const fail = msg => { err.write(`lazyhub skill: ${msg}\n`); return 2 }

  if (args.includes('-h') || args.includes('--help') || args.length === 0) {
    out.write(SKILL_USAGE)
    return 0
  }
  if (args[0] !== 'install') return fail(`unknown command ${JSON.stringify(args[0].slice(0, 40))}; expected "install"\n\n${SKILL_USAGE.trimEnd()}`)

  const parsed = parseInstallArgs(args.slice(1))
  if (parsed.error) return fail(`${parsed.error}\n\n${SKILL_USAGE.trimEnd()}`)
  const { targets, print, force, project } = parsed
  if (parsed['agents-md'] && !print) return fail(`--agents-md only works with --print; lazyhub never edits your AGENTS.md\n\n${SKILL_USAGE.trimEnd()}`)

  if (print) {
    out.write(parsed['agents-md'] ? renderAgentsMd() : renderSkill())
    return 0
  }
  if (targets.length === 0) {
    out.write(SKILL_USAGE)
    return 0
  }

  const base = project ? repoRoot(cwd) : home
  const jobs = [...new Set(targets)].map(name => {
    const t = SKILL_TARGETS[name]
    const dir = join(base, ...(project ? t.project : t.home), 'lazyhub')
    return { label: t.label, dir, file: join(dir, 'SKILL.md') }
  })
  // Two targets can share a project path (codex and agy): write each path once.
  const unique = jobs.filter((j, i) => jobs.findIndex(o => o.file === j.file) === i)

  const clashes = force ? [] : unique.filter(j => existsSync(j.file))
  if (clashes.length > 0) {
    for (const c of clashes) err.write(`lazyhub skill: ${c.file} already exists; nothing written. Use --force to replace it.\n`)
    return 1
  }

  const text = renderSkill()
  for (const j of unique) {
    try {
      mkdirSync(j.dir, { recursive: true, mode: project ? 0o755 : 0o700 })
      // Remove first so --force never writes through a symlink; 'wx' then refuses a racing file.
      if (force) rmSync(j.file, { force: true })
      writeFileSync(j.file, text, { flag: 'wx', mode: 0o644 })
    } catch (e) {
      err.write(`lazyhub skill: could not write ${j.file}: ${e.code ?? e.message}\n`)
      return 1
    }
    out.write(`Installed the lazyhub skill for ${j.label}: ${j.file}\n`)
  }
  return 0
}
