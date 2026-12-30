import { describe, expect, it } from 'vitest'
import { DEFAULT_CONFIG, validateConfig, isPlainObject, FIELD_SPECS } from './schema.js'
import { settingEdit, validateSetting, isSecretPath } from './setting-edit.js'

/**
 * Every leaf path of a config tree, stopping at arrays and at the tables that are lists of things.
 * @param {Record<string, any>} node tree to walk
 * @param {string[]} [prefix] path so far
 * @returns {string[]} dotted leaf paths
 */
function leaves(node, prefix = []) {
  return Object.entries(node).flatMap(([k, v]) => {
    const path = [...prefix, k]
    return isPlainObject(v) && Object.keys(v).length > 0 && !['actions', 'keymaps', 'panes'].includes(path[0]) ? leaves(v, path) : [path.join('.')]
  })
}

describe('settingEdit', () => {
  it('classifies the common kinds', () => {
    expect(settingEdit('app.mouse').kind).toBe('bool')
    expect(settingEdit('layout.border_style').kind).toBe('enum')
    expect(settingEdit('layout.sidebar_width').kind).toBe('text')
    expect(settingEdit('features.prs.page_size').kind).toBe('text')
    expect(settingEdit('theme.name').kind).toBe('enum')
    expect(settingEdit('ai.review.provider').kind).toBe('enum')
    expect(settingEdit('ai.openai_compatible.model').kind).toBe('text')
    expect(settingEdit('app.active_panes').kind).toBe('panes')
    expect(settingEdit('features.prs.generated_files').kind).toBe('editor')
    expect(settingEdit('actions.app.help').kind).toBe('editor')
    expect(settingEdit('does.not.exist').kind).toBe('editor')
  })

  it('T8: nothing under [agent], [daemon], [ipc], [scopes], [meta], [state] or [ai.login] is editable here', () => {
    const risky = leaves(DEFAULT_CONFIG).filter(p => /^(agent|daemon|ipc|scopes|meta|state|ai\.login)\./.test(p))
    expect(risky.length).toBeGreaterThan(10)
    for (const p of risky) expect(settingEdit(p).kind, p).toBe('readonly')
    for (const section of ['agent', 'daemon', 'ipc']) {
      for (const key of Object.keys(FIELD_SPECS[section])) expect(settingEdit(`${section}.${key}`).kind, `${section}.${key}`).toBe('readonly')
    }
  })

  it('architect decision: settings that run a command or decide where a key is sent are read-only', () => {
    for (const p of ['editor.command', 'editor.custom_command', 'ai.openai_base_url', 'ai.openai_compatible.base_url']) expect(settingEdit(p).kind, p).toBe('readonly')
  })

  it('no secret is editable, whatever section it is in', () => {
    const secrets = leaves(DEFAULT_CONFIG).filter(isSecretPath)
    expect(secrets).toEqual(expect.arrayContaining(['ai.anthropic_api_key', 'ai.openai_api_key', 'ai.openai_compatible.api_key']))
    for (const p of secrets) expect(settingEdit(p).kind, p).toBe('readonly')
  })

  it('every editable default setting accepts its own default value (the page and the loader agree)', () => {
    let checked = 0
    for (const path of leaves(DEFAULT_CONFIG)) {
      const edit = settingEdit(path)
      if (!edit.spec) continue
      const value = path.split('.').reduce((cur, seg) => cur[seg], DEFAULT_CONFIG)
      const result = validateSetting(path, edit.spec.type === 'string' || edit.spec.type === 'boolean' ? value : String(value))
      // base_url and model have a "must not be empty" rule: their defaults are non-empty, the others may be ''.
      expect({ path, ok: result.ok }).toEqual({ path, ok: true })
      checked += 1
    }
    expect(checked).toBeGreaterThan(30)
  })
})

describe('validateSetting uses the loader\'s own rules', () => {
  const cases = [
    ['layout.sidebar_width', '15'], ['layout.sidebar_width', '16'], ['layout.sidebar_width', '40'], ['layout.sidebar_width', '41'],
    ['ai.review.timeout_ms', '9999'], ['ai.review.timeout_ms', '10000'], ['ai.review.timeout_ms', '300001'],
    ['features.issues.refresh_seconds', '14'], ['features.issues.refresh_seconds', '15'],
    ['queue.stale_days', '0'], ['queue.stale_days', '365'], ['queue.stale_days', '366'],
    ['ai.budget.monthly_usd_cap', '-1'], ['ai.budget.monthly_usd_cap', '2.5'],
    ['ai.openai_compatible.model', ' '], ['ai.openai_compatible.model', 'qwen'], ['features.prs.page_size', '9007199254740991'],
  ]
  it.each(cases)('%s = %s gives the same verdict as loading a file with it', (path, text) => {
    const result = validateSetting(path, text)
    const [section, key] = [path.split('.').slice(0, -1), path.split('.').at(-1)]
    const value = result.ok ? result.value : (Number.isNaN(Number(text)) ? text : Number(text))
    const tree = section.reduceRight((inner, seg) => ({ [seg]: inner }), { [key]: value })
    const { config, warnings } = validateConfig(tree)
    const kept = section.reduce((cur, seg) => cur?.[seg], config)?.[key] !== undefined
    expect(result.ok, `${path}=${text}: ${warnings.join('; ')}`).toBe(kept)
  })

  it('says why in plain words', () => {
    expect(validateSetting('layout.sidebar_width', '5')).toEqual({ ok: false, error: 'must be between 16 and 40' })
    expect(validateSetting('layout.sidebar_width', 'x')).toEqual({ ok: false, error: 'must be a number' })
    expect(validateSetting('layout.sidebar_width', '')).toEqual({ ok: false, error: 'enter a number' })
    expect(validateSetting('layout.sidebar_width', '2.5')).toEqual({ ok: false, error: 'must be a whole number' })
    expect(validateSetting('app.mouse', 'yes')).toEqual({ ok: false, error: 'must be a boolean' })
    expect(validateSetting('ipc.allow_writes', true).ok).toBe(false)
    expect(validateSetting('features.prs.page_size', '99999999999999999999')).toEqual({ ok: false, error: 'number is too large' })
  })
})
