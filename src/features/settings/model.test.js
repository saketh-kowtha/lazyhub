import { describe, expect, it } from 'vitest'
import { readFileSync } from 'fs'
import { parse } from 'smol-toml'
import { DEFAULT_CONFIG, mergeConfig, isPlainObject } from '../../config/schema.js'
import { DEFAULT_CONFIG_TOML_PATH } from '../../config/loader.js'
import { windowStart } from '../onboarding/flow.js'
import { buildRows, filterRows, layoutLines, formatValue, isSecretPath, pad, fit } from './model.js'
import { parseHelp } from './layers.js'

const defaultsToml = parse(readFileSync(DEFAULT_CONFIG_TOML_PATH, 'utf8'))
const defaults = mergeConfig(DEFAULT_CONFIG, defaultsToml)

// Rows for a user file (partial config) with optional remote keys and env.
function rowsFor({ user = {}, remote = {}, env = {}, help = {} } = {}) {
  const local = mergeConfig(defaults, user)
  const effective = mergeConfig(local, remote)
  return buildRows({ defaults, user, local, effective, env, help })
}
const byPath = (rows, path) => rows.find(r => r.path === path)

// Every leaf path of a config tree; an empty table counts as a leaf.
function leaves(node, prefix = [], out = []) {
  for (const [k, v] of Object.entries(node)) {
    const p = [...prefix, k]
    if (p[0] === 'state') continue
    if (Array.isArray(v) || !isPlainObject(v) || Object.keys(v).length === 0) out.push(p.join('.'))
    else leaves(v, p, out)
  }
  return out
}

describe('settings rows: every key appears', () => {
  const rows = rowsFor()
  const paths = rows.map(r => r.path)
  // A row covers a leaf when it is the leaf itself or a table that stands in for it (an action, a pane, a tab).
  const covered = (leaf) => paths.some(p => leaf === p || leaf.startsWith(`${p}.`))

  it('has a row for every key in defaultConfig.toml', () => {
    const missing = leaves(defaultsToml).filter(l => !l.startsWith('tabs') && !covered(l))
    expect(missing).toEqual([])
  })

  it('has a row for every key in the schema defaults', () => {
    const missing = leaves(DEFAULT_CONFIG).filter(l => !l.startsWith('tabs') && !covered(l))
    expect(missing).toEqual([])
  })

  it('has one row per default tab and one per action', () => {
    expect(paths).toContain('tabs.focus')
    for (const id of Object.keys(DEFAULT_CONFIG.actions)) expect(paths).toContain(`actions.${id}`)
  })

  it('never lists [state], which is runtime data', () => {
    expect(paths.some(p => p === 'state' || p.startsWith('state.'))).toBe(false)
  })

  it('picks up keys the user added that the defaults do not have', () => {
    const extra = rowsFor({ user: { queue: { sets: { work: ['a/b'] } }, panes: { mine: { label: 'Mine', icon: 'x', description: 'd' } } } })
    expect(byPath(extra, 'queue.sets.work').source).toBe('file')
    expect(byPath(extra, 'panes.mine').source).toBe('file')
  })

  it('keeps rows of one group together, with Keys last', () => {
    const groups = rows.map(r => r.group)
    const seen = new Set()
    let prev = null
    for (const g of groups) {
      if (g !== prev) { expect(seen.has(g)).toBe(false); seen.add(g); prev = g }
    }
    expect(groups[groups.length - 1]).toBe('actions')
  })
})

describe('settings rows: source', () => {
  it('is default when nothing sets the key', () => {
    expect(byPath(rowsFor(), 'layout.sidebar_width').source).toBe('default')
  })

  it('is file when the user file sets it, and shows the default beside it', () => {
    const row = byPath(rowsFor({ user: { layout: { sidebar_width: 40 } } }), 'layout.sidebar_width')
    expect(row).toMatchObject({ source: 'file', value: '40', def: '24' })
  })

  it('stays file when the user file sets the value to the default', () => {
    expect(byPath(rowsFor({ user: { layout: { sidebar_width: 24 } } }), 'layout.sidebar_width').source).toBe('file')
  })

  it('is remote when only the remote config changed it, and remote beats file', () => {
    expect(byPath(rowsFor({ remote: { layout: { border_style: 'single' } } }), 'layout.border_style').source).toBe('remote')
    const both = rowsFor({ user: { layout: { border_style: 'double' } }, remote: { layout: { border_style: 'single' } } })
    expect(byPath(both, 'layout.border_style')).toMatchObject({ source: 'remote', value: 'single' })
  })

  it('is env when an environment variable overrides it', () => {
    const row = byPath(rowsFor({ env: { NO_COLOR: '1' } }), 'ui.no_color')
    expect(row).toMatchObject({ source: 'env', envVar: 'NO_COLOR', value: 'on' })
  })

  it('maps LAZYHUB_AI_PROVIDER to [ai.review].provider and shows the variable\'s value, even over the file', () => {
    expect(byPath(rowsFor(), 'ai.review.provider').source).toBe('default')
    const row = byPath(rowsFor({ env: { LAZYHUB_AI_PROVIDER: 'codex' } }), 'ai.review.provider')
    expect(row).toMatchObject({ source: 'env', envVar: 'LAZYHUB_AI_PROVIDER', value: 'codex' })
    const withFile = rowsFor({ user: { ai: { review: { provider: 'claude-code' } } }, env: { LAZYHUB_AI_PROVIDER: 'codex' } })
    expect(byPath(withFile, 'ai.review.provider')).toMatchObject({ source: 'env', value: 'codex' })
  })

  it('treats an empty environment variable as unset', () => {
    expect(byPath(rowsFor({ env: { NO_COLOR: '' } }), 'ui.no_color').source).toBe('default')
  })

  it('lets the file win over an env var that only fills an empty key', () => {
    const fromFile = rowsFor({ user: { ai: { openai_base_url: 'http://file.example/v1' } }, env: { OPENAI_BASE_URL: 'http://env.example/v1' } })
    expect(byPath(fromFile, 'ai.openai_base_url')).toMatchObject({ source: 'file', value: 'http://file.example/v1' })
    const fromEnv = rowsFor({ env: { OPENAI_BASE_URL: 'http://env.example/v1' } })
    expect(byPath(fromEnv, 'ai.openai_base_url')).toMatchObject({ source: 'env', value: 'http://env.example/v1' })
  })

  it('marks an action the user rebound as file and one they did not as default', () => {
    const rows = rowsFor({ user: { actions: { 'app.help': { keys: ['H'] } } } })
    expect(byPath(rows, 'actions.app.help')).toMatchObject({ source: 'file', value: 'H' })
    expect(byPath(rows, 'actions.app.settings').source).toBe('default')
  })
})

describe('settings rows: secrets', () => {
  const CANARY = 'sk-ant-CANARY-0123456789'

  it('knows which paths are secret', () => {
    expect(['ai.anthropic_api_key', 'ai.openai_api_key', 'ai.openai_compatible.api_key'].every(isSecretPath)).toBe(true)
    expect(isSecretPath('ai.model')).toBe(false)
    expect(isSecretPath('layout.sidebar_width')).toBe(false)
  })

  it('shows set / not set only, never the value, in any field', () => {
    const rows = rowsFor({ user: { ai: { anthropic_api_key: CANARY, openai_compatible: { api_key: CANARY } } }, env: { OPENAI_API_KEY: CANARY } })
    expect(byPath(rows, 'ai.anthropic_api_key')).toMatchObject({ value: 'set', source: 'file', secret: true })
    expect(byPath(rows, 'ai.openai_compatible.api_key').value).toBe('set')
    expect(JSON.stringify(rows)).not.toContain('CANARY')
  })

  it('reads not set when empty, and set from the environment when only the env has it', () => {
    expect(byPath(rowsFor(), 'ai.anthropic_api_key')).toMatchObject({ value: 'not set', source: 'default' })
    const env = byPath(rowsFor({ env: { ANTHROPIC_API_KEY: CANARY } }), 'ai.anthropic_api_key')
    expect(env).toMatchObject({ value: 'set', source: 'env', envVar: 'ANTHROPIC_API_KEY' })
    expect(JSON.stringify(env)).not.toContain('CANARY')
  })

  it('has no default shown for a secret and search cannot find its value', () => {
    const rows = rowsFor({ user: { ai: { anthropic_api_key: CANARY } } })
    expect(byPath(rows, 'ai.anthropic_api_key').def).toBeUndefined()
    expect(filterRows(rows, 'CANARY')).toEqual([])
  })
})

describe('settings rows: search', () => {
  const rows = rowsFor({ help: { 'layout.sidebar_width': 'Width of the sidebar in columns' } })

  it('returns everything for an empty query', () => {
    expect(filterRows(rows, '  ')).toBe(rows)
  })

  it('matches label, path, help text and value, ignoring case', () => {
    expect(filterRows(rows, 'SIDEBAR WIDTH').map(r => r.path)).toContain('layout.sidebar_width')
    expect(filterRows(rows, 'layout.sidebar_w').map(r => r.path)).toEqual(['layout.sidebar_width'])
    expect(filterRows(rows, 'in columns').map(r => r.path)).toEqual(['layout.sidebar_width'])
    expect(filterRows(rows, 'lazyhub-dark').map(r => r.path)).toContain('theme.name')
  })

  it('needs every word to match', () => {
    expect(filterRows(rows, 'sidebar zzzz')).toEqual([])
  })
})

describe('settings layout and windowing', () => {
  it('puts a header before each group and records where groups start', () => {
    const rows = rowsFor()
    const { lines, lineOf, groupStarts } = layoutLines(rows)
    expect(lines[0]).toMatchObject({ type: 'header', group: rows[0].group })
    expect(rows[0].group).not.toBe('meta') // the file's own bookkeeping is listed after the settings people change
    expect(lines.filter(l => l.type === 'row')).toHaveLength(rows.length)
    expect(lines.filter(l => l.type === 'header')).toHaveLength(groupStarts.length)
    expect(lineOf).toHaveLength(rows.length)
    expect(rows[groupStarts[1]].group).not.toBe(rows[groupStarts[1] - 1].group)
  })

  it('windows 300+ rows: only `size` lines are ever drawn and the cursor stays inside', () => {
    const many = Array.from({ length: 340 }, (_, i) => ({ group: `g${Math.floor(i / 20)}`, i }))
    const { lines, lineOf } = layoutLines(many)
    const size = 12
    for (const sel of [0, 1, 150, 338, 339]) {
      const start = windowStart(lines.length, lineOf[sel], size)
      expect(start).toBeGreaterThanOrEqual(0)
      expect(start + size).toBeLessThanOrEqual(lines.length)
      expect(lineOf[sel]).toBeGreaterThanOrEqual(start)
      expect(lineOf[sel]).toBeLessThan(start + size)
    }
  })
})

describe('settings text helpers', () => {
  it('formats values plainly', () => {
    expect(formatValue(true)).toBe('on')
    expect(formatValue(false)).toBe('off')
    expect(formatValue('')).toBe('(empty)')
    expect(formatValue([])).toBe('(none)')
    expect(formatValue(['a', 'b'])).toBe('a, b')
    expect(formatValue(42)).toBe('42')
  })

  it('fits and pads to an exact width', () => {
    expect(fit('abcdefgh', 5)).toBe('abcd…')
    expect(pad('ab', 5)).toBe('ab   ')
    expect([...pad('abcdefgh', 5)]).toHaveLength(5)
    expect(fit('abc', 0)).toBe('')
  })

  it('reads trailing comments of defaultConfig.toml as help', () => {
    const help = parseHelp('[layout]\nsidebar_width = 24   # columns\nother = 1\n[ai.login]\ncodex = false # opt in\n')
    expect(help).toEqual({ 'layout.sidebar_width': 'columns', 'ai.login.codex': 'opt in' })
  })
})
