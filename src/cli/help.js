/**
 * cli/help.js - `lazyhub help agents` (#828): a short guide to what an agent should call
 * instead of raw gh. Built from the command table and notes the SKILL.md uses
 * (src/skill/skill.js), so there is one copy of the prose. Pure text, no network.
 */

import { AGENT_NOTES, SKILL_COMMANDS } from '../skill/skill.js'

const CALL_WIDTH = 38

/**
 * @param {string[][]} list one entry per bullet, each a list of wrapped lines
 * @returns {string[]}
 */
const bullets = list => list.map(lines => lines.map((l, i) => (i === 0 ? `  - ${l}` : `    ${l}`)).join('\n'))

/** @returns {string} the guide printed by `lazyhub help agents` */
export function renderAgentGuide() {
  const rows = SKILL_COMMANDS.map(c => {
    const call = `lazyhub ${c.name}${c.args ? ` ${c.args}` : ''} --json`
    return `  ${call.padEnd(CALL_WIDTH)}${c.when}`
  })
  return [
    'lazyhub help agents - when to call lazyhub instead of gh or gh api',
    '',
    'Each command replaces several gh calls with one read-only call and one JSON document:',
    ...rows,
    '',
    'Every command takes --repo owner/name (default: the repository of the current directory).',
    '`lazyhub <command> --help` shows its flags and a worked example with sample output.',
    '',
    'JSON contract:',
    ...bullets(AGENT_NOTES.contract),
    '',
    'Rules:',
    ...bullets(AGENT_NOTES.rules),
    '',
    'Set up:',
    '  MCP server   {"command": "lazyhub", "args": ["--mcp"]}   (same tools, read-only)',
    '  Skill file   lazyhub skill install --claude | --codex | --agy',
    '',
  ].join('\n')
}

/** Topics of `lazyhub help <topic>`. */
const TOPICS = { agents: renderAgentGuide }

export const HELP_USAGE = 'Usage: lazyhub help [agents]\n\n  agents    when to call lazyhub instead of gh, the JSON contract and setup for agents\n'

/**
 * `lazyhub help [topic]`.
 *
 * @param {string[]} args arguments after `help`
 * @param {{stdout: {write: (s: string) => any}, stderr: {write: (s: string) => any}}} [io]
 * @param {string} [usage] printed for a bare `lazyhub help`
 * @returns {number} exit code
 */
export function runHelp(args, io = process, usage = HELP_USAGE) {
  if (args.length === 0) { io.stdout.write(usage); return 0 }
  const render = args.length === 1 && Object.hasOwn(TOPICS, args[0]) ? TOPICS[/** @type {'agents'} */ (args[0])] : null
  if (!render) {
    io.stderr.write(`lazyhub help: unknown topic ${JSON.stringify(args.join(' ').slice(0, 40))}\n\n${HELP_USAGE}`)
    return 2
  }
  io.stdout.write(render())
  return 0
}
