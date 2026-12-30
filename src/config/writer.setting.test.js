/**
 * Golden-file tests for the settings page's writes (epic #900, T4): one edit changes one line and
 * keeps every comment, blank line and key order; a missing key or section lands where a reader expects it.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync, statSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { parse } from 'smol-toml'
import { removeScalar, removeSetting, writeConfig, writeSetting } from './writer.js'

const REALISTIC = `# lazyhub configuration (TOML).
# Only settings you choose are stored here.

[theme]
name = "tokyo-night"   # my favourite

[app]
# Panes shown in the sidebar.
active_panes = [
  "focus",
  "prs",
]
mouse = false

# --- layout tweaks ---
[layout]
sidebar_width = 28
sidebar = true

# Agent limits: do not touch.
[agent]
default_scope = "read-only"

[features.prs]
page_size = 25
# trailing note that belongs to the next section header
[ai]
provider = "anthropic"
anthropic_api_key = "sk-ant-KEEP-ME"

# Everything below is lazyhub's own.
[state]
last_pane = "prs"

[state.tabs]
open = 2
`

let dir
let configPath
const read = () => readFileSync(configPath, 'utf8')
const lineDiff = (a, b) => {
  const x = a.split('\n')
  const y = b.split('\n')
  return { removed: x.filter(l => !y.includes(l)), added: y.filter(l => !x.includes(l)) }
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'lazyhub-writer-setting-'))
  configPath = join(dir, 'lazyhub.toml')
  writeFileSync(configPath, REALISTIC)
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

describe('writeSetting keeps the file as it was', () => {
  it('editing one key changes exactly that line (comments, blank lines and order intact)', () => {
    writeSetting('layout.sidebar_width', '32', { configPath })
    const after = read()
    expect(after).toBe(REALISTIC.replace('sidebar_width = 28', 'sidebar_width = 32'))
    expect(lineDiff(REALISTIC, after)).toEqual({ removed: ['sidebar_width = 28'], added: ['sidebar_width = 32'] })
  })

  it('a trailing comment on the edited line and every other comment survive', () => {
    writeSetting('theme.name', 'github-dark', { configPath })
    const after = read()
    expect(after).toContain('name = "github-dark"   # my favourite')
    for (const keep of ['# lazyhub configuration (TOML).', '# Panes shown in the sidebar.', '# --- layout tweaks ---', '# Agent limits: do not touch.', '# trailing note that belongs to the next section header', '# Everything below is lazyhub\'s own.']) {
      expect(after).toContain(keep)
    }
    expect(parse(after).theme.name).toBe('github-dark')
  })

  it('a multi-line array is replaced whole and the key after it is untouched', () => {
    writeSetting('app.active_panes', ['prs', 'issues'], { configPath })
    const after = read()
    expect(after).toContain('active_panes = [ "prs", "issues" ]\nmouse = false\n')
    expect(parse(after).app).toEqual({ active_panes: ['prs', 'issues'], mouse: false })
  })

  it('a missing key goes after the last assignment of its section, above the next section\'s comments', () => {
    writeSetting('layout.preview_panel', false, { configPath })
    const after = read()
    expect(after).toContain('sidebar = true\npreview_panel = false\n\n# Agent limits')
  })

  it('a missing key in the last section before a comment block is not placed under that comment', () => {
    writeSetting('features.prs.default_filter', 'merged', { configPath })
    const after = read()
    expect(after).toContain('page_size = 25\ndefault_filter = "merged"\n# trailing note')
  })

  it('a missing section is added after its family, not at the end past [state]', () => {
    writeSetting('ai.review.provider', 'codex', { configPath })
    const after = read()
    const at = (s) => after.indexOf(s)
    expect(at('[ai.review]')).toBeGreaterThan(at('anthropic_api_key'))
    expect(at('[ai.review]')).toBeLessThan(at('# Everything below is lazyhub'))
    expect(parse(after).ai.review).toEqual({ provider: 'codex' })
    expect(parse(after).state.tabs.open).toBe(2)
  })

  it('a section with no relatives goes before [state], keeping the comment that introduces [state] with it', () => {
    writeSetting('diff.default_view', 'split', { configPath })
    const after = read()
    expect(after).toContain('[diff]\ndefault_view = "split"\n\n# Everything below is lazyhub\'s own.\n[state]')
  })

  it('creates a file with the section when there is none', () => {
    const fresh = join(dir, 'fresh.toml')
    writeSetting('ui.show_hints', false, { configPath: fresh })
    expect(readFileSync(fresh, 'utf8')).toBe('[ui]\nshow_hints = false\n')
    expect(statSync(fresh).mode & 0o077).toBe(0)
  })

  it('values round-trip through the schema types', () => {
    writeSetting('layout.sidebar', false, { configPath })
    writeSetting('ai.review.timeout_ms', '45000', { configPath })
    writeSetting('ai.budget.monthly_usd_cap', '12.5', { configPath })
    writeSetting('ai.model', 'claude-opus', { configPath })
    const parsed = parse(read())
    expect(parsed.layout.sidebar).toBe(false)
    expect(parsed.ai.review.timeout_ms).toBe(45000)
    expect(parsed.ai.budget.monthly_usd_cap).toBe(12.5)
    expect(parsed.ai.model).toBe('claude-opus')
    expect(parsed.ai.anthropic_api_key).toBe('sk-ant-KEEP-ME') // keys already in the file keep working
  })
})

describe('writeSetting refuses what must not be written', () => {
  it.each([
    ['layout.sidebar_width', '5', /between 16 and 40/],
    ['layout.sidebar_width', 'wide', /must be a number/],
    ['layout.sidebar_width', '', /enter a number/],
    ['layout.sidebar_width', '20.5', /whole number/],
    ['ai.review.timeout_ms', '5000', /between 10000 and 300000/],
    ['layout.border_style', 'fancy', /one of/],
    ['theme.name', 'nope', /one of/],
  ])('invalid input never reaches the file: %s = %j', (path, input, why) => {
    expect(() => writeSetting(path, input, { configPath })).toThrow(why)
    expect(read()).toBe(REALISTIC)
  })

  it.each([
    'agent.default_scope', 'agent.require_confirm', 'ipc.allow_writes', 'ipc.write_methods',
    'daemon.idle_timeout_minutes', 'scopes.full.allow_writes', 'meta.config_url', 'defaults.repo',
    'editor.command', 'editor.custom_command', 'ai.openai_base_url', 'ai.openai_compatible.base_url',
    'ai.login.codex', 'ai.anthropic_api_key', 'ai.openai_api_key', 'ai.openai_compatible.api_key', 'state.last_pane',
  ])('read-only setting %s is refused (T8: no authority or secret writes from the page)', (path) => {
    expect(() => writeSetting(path, true, { configPath })).toThrow()
    expect(() => writeSetting(path, 'x', { configPath })).toThrow()
    expect(() => removeSetting(path, { configPath })).toThrow()
    expect(read()).toBe(REALISTIC)
  })

  it('refuses a file that is not valid TOML and writes nothing', () => {
    writeFileSync(configPath, 'this is = = not toml')
    expect(() => writeSetting('layout.sidebar', false, { configPath })).toThrow(/not valid TOML/)
    expect(read()).toBe('this is = = not toml')
  })

  it('writeConfig no longer writes API keys', () => {
    writeConfig({ ai: { anthropic_api_key: 'sk-new', openai_api_key: 'sk-o', openai_compatible: { api_key: 'k', model: 'm' } } }, { configPath })
    const after = read()
    expect(after).not.toContain('sk-new')
    expect(after).not.toContain('sk-o')
    expect(parse(after).ai.anthropic_api_key).toBe('sk-ant-KEEP-ME')
    expect(parse(after).ai.openai_compatible).toEqual({ model: 'm' })
  })
})

describe('the write guard: only the edited path may change', () => {
  const MULTILINE = '[ai]\nmodel = """\n[layout]\nsidebar_width = 20\n"""\n\n[layout]\nsidebar_width = 30\n'

  it('reset never deletes a line inside a multi-line string, and leaves the file untouched', () => {
    writeFileSync(configPath, MULTILINE)
    expect(() => removeSetting('layout.sidebar_width', { configPath })).toThrow(/cannot be edited safely/)
    expect(read()).toBe(MULTILINE)
  })

  it('an edit never turns multi-line string content into new keys', () => {
    const evil = '[ai]\nmodel = """\nprovider = "openai" #"""\n'
    writeFileSync(configPath, evil)
    expect(() => writeSetting('ai.model', 'x', { configPath })).toThrow(/cannot be edited safely/)
    expect(read()).toBe(evil)
  })

  it('a huge integer is refused, not written as a float', () => {
    expect(() => writeSetting('features.prs.page_size', '99999999999999999999', { configPath })).toThrow(/too large/)
    expect(read()).toBe(REALISTIC)
  })

  it('reset of a dotted-form key says it cannot be reset, not "already default"', () => {
    const dotted = 'layout.sidebar_width = 30\n'
    writeFileSync(configPath, dotted)
    expect(() => removeSetting('layout.sidebar_width', { configPath })).toThrow(/cannot be reset from here/)
    expect(read()).toBe(dotted)
  })

  it('reset also tightens the config directory like a write does', () => {
    chmodSync(dir, 0o775)
    removeSetting('app.mouse', { configPath })
    expect(statSync(dir).mode & 0o077).toBe(0)
  })

  it('a layout that fails to parse after the edit gives a short plain message', () => {
    writeFileSync(configPath, 'layout.sidebar_width = 30\n')
    let message = ''
    try { writeSetting('layout.sidebar_width', '31', { configPath }) } catch (err) { message = err.message }
    expect(message).toMatch(/cannot be edited safely/)
    expect(message).not.toContain('\n')
  })
})

describe('removeSetting resets a key to its default', () => {
  it('removes only that line and keeps comments', () => {
    expect(removeSetting('app.mouse', { configPath })).toBe(true)
    expect(read()).toBe(REALISTIC.replace('mouse = false\n', ''))
  })

  it('removes a multi-line value whole', () => {
    removeSetting('app.active_panes', { configPath })
    const after = read()
    expect(after).not.toContain('"focus"')
    expect(after).toContain('# Panes shown in the sidebar.')
    expect(parse(after).app).toEqual({ mouse: false })
  })

  it('drops a section that had only that key, keeps one that has a comment or another key', () => {
    writeSetting('ai.review.provider', 'codex', { configPath })
    removeSetting('ai.review.provider', { configPath })
    expect(read()).toBe(REALISTIC)
    removeSetting('theme.name', { configPath })
    expect(read()).not.toContain('[theme]')
    expect(read().startsWith('# lazyhub configuration (TOML).\n# Only settings you choose are stored here.\n\n[app]')).toBe(true)
    removeSetting('layout.sidebar_width', { configPath })
    removeSetting('layout.sidebar', { configPath })
    expect(read()).toContain('# --- layout tweaks ---') // the comment stays
    expect(read()).not.toMatch(/sidebar(_width)? =/)
  })

  it('a key that is not in the file is a no-op', () => {
    expect(removeSetting('layout.preview_width', { configPath })).toBe(false)
    expect(read()).toBe(REALISTIC)
  })

  it('removeScalar leaves other sections with the same key alone', () => {
    const text = '[a]\npage_size = 1\n[b]\npage_size = 2\n'
    expect(removeScalar(text, 'b', 'page_size')).toBe('[a]\npage_size = 1\n')
  })
})
