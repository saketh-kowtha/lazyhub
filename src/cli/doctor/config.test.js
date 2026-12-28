/**
 * cli/doctor/config.test.js — config doctor tests.
 */

import { mkdtempSync, writeFileSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'
import { describe, expect, it } from 'vitest'
import { checkConfig, formatConfigReport } from './config.js'

describe('checkConfig', () => {
  it('reports valid config summaries', () => {
    const dir = mkdtempSync(join(tmpdir(), 'lazyhub-doctor-'))
    const configPath = join(dir, 'lazyhub.toml')
    writeFileSync(configPath, '[theme]\nname = "lazyhub-dark"\n', 'utf8')

    const report = checkConfig({ configPath })

    expect(report.ok).toBe(true)
    expect(report.summary.theme).toBe('lazyhub-dark')
    expect(report.summary.actions).toBeGreaterThan(0)
  })

  it('formats JSON output for agents', () => {
    const text = formatConfigReport({
      ok: true,
      configPath: '/tmp/lazyhub.toml',
      checks: [{ ok: true, label: 'Valid TOML syntax' }],
      warnings: [],
      summary: { theme: 'lazyhub-dark', actions: 1, keyBindings: 2, tabs: 1 },
    }, { json: true })

    expect(JSON.parse(text).summary.tabs).toBe(1)
  })
})

describe('checkConfig failures and summaries', () => {
  const write = (body) => {
    const dir = mkdtempSync(join(tmpdir(), 'lazyhub-doctor-'))
    const configPath = join(dir, 'lazyhub.toml')
    writeFileSync(configPath, body, 'utf8')
    return configPath
  }

  it('fails on invalid TOML and names the file, line and column, without validating further', () => {
    const configPath = write('[theme]\nname = "lazyhub-dark"\nbroken = \n')
    const report = checkConfig({ configPath })
    expect(report.ok).toBe(false)
    expect(report.checks.map(c => c.ok)).toEqual([true, false])
    expect(report.checks[1].label).toMatch(new RegExp(`^Invalid TOML in ${configPath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} \\(line 3, column \\d+\\): `))
    expect(report.summary).toEqual({})
  })

  it('fails the schema check and carries the warnings when a value is the wrong type', () => {
    const report = checkConfig({ configPath: write('[keymaps]\nglobal = "not a table"\n') })
    expect(report.ok).toBe(false)
    expect(report.checks.at(-1)).toEqual({ ok: false, label: 'Schema validation has warnings' })
    expect(report.warnings).toContain('[keymaps.global] must be a table — ignored')
  })

  it('counts a new keymap binding once and a binding the action already has not at all', () => {
    const base = checkConfig({ configPath: '/nonexistent-lazyhub-dir/lazyhub.toml' }).summary.keyBindings
    const added = checkConfig({ configPath: write('[keymaps.pr-list]\n"Ctrl+Y" = "list.refresh"\n') })
    expect(added.ok).toBe(true)
    expect(added.summary.keyBindings).toBe(base + 1)
    const same = checkConfig({ configPath: write('[keymaps.pr-list]\nr = "list.refresh"\n') })
    expect(same.summary.keyBindings).toBe(base)
  })
})

describe('formatConfigReport text', () => {
  it('marks each check, falls back to defaults for an empty summary, and lists warnings', () => {
    const text = formatConfigReport({
      ok: false,
      configPath: '/tmp/lazyhub.toml',
      checks: [{ ok: true, label: 'File exists' }, { ok: false, label: 'Schema validation has warnings' }],
      warnings: ['[theme].name unknown theme'],
      summary: {},
    })
    expect(text).toBe([
      'Config file: /tmp/lazyhub.toml', '',
      '✓ File exists', '✗ Schema validation has warnings', '',
      'Theme: default', 'Actions: 0', 'Key bindings: 0', 'Custom tabs: 0', '',
      'Warnings:', '⚠ [theme].name unknown theme',
    ].join('\n') + '\n')
  })

  it('omits the warnings block when there are none', () => {
    const text = formatConfigReport({ ok: true, configPath: '/tmp/x.toml', checks: [], warnings: [], summary: { theme: 'lazyhub-dark', actions: 3, keyBindings: 4, tabs: 1 } })
    expect(text).toContain('Theme: lazyhub-dark\nActions: 3\nKey bindings: 4\nCustom tabs: 1\n')
    expect(text).not.toContain('Warnings:')
  })
})

describe('checkConfig saved host (#751)', () => {
  it('reports the saved repo_host so doctor can check the host lazyhub uses', () => {
    const dir = mkdtempSync(join(tmpdir(), 'lazyhub-doctor-'))
    const configPath = join(dir, 'lazyhub.toml')
    writeFileSync(configPath, '[defaults]\nrepo = "acme/app"\nrepo_host = "galaxy"\n', 'utf8')
    expect(checkConfig({ configPath }).summary.repoHost).toBe('galaxy')
    expect(checkConfig({ configPath: join(dir, 'missing.toml') }).summary.repoHost).toBe('')
  })
})
