import { describe, expect, it } from 'vitest'
import { checkPaneFilter, isIsoDate } from './tab-filter.js'
import { validateConfig } from './schema.js'
import { filterToGh } from '../features/tabs/filter-to-gh.js'

describe('tab pane filters (#749)', () => {
  it('keeps every documented PR key', () => {
    const all = { author: '@me', reviewer: 'bob', assignee: 'amy', state: 'merged', label: 'bug', repo: 'o/r', search: 'foo', is_draft: false, has_changes_requested: true, merged_after: '2026-01-01', merged_before: '2026-02-01' }
    const { filter, warnings } = checkPaneFilter(all, 'prs')
    expect(warnings).toEqual([])
    expect(filter).toEqual(all)
  })

  it('drops bad values and PR-only keys on issue panes, saying why', () => {
    const { filter, warnings } = checkPaneFilter({ merged_after: '2026-02-30', is_draft: 'yes', search: 'a\nb', state: 'merged', reviewer: 'bob', search2: 1, assignee: '@me' }, 'issues')
    expect(filter).toEqual({ assignee: '@me' })
    const text = warnings.join('\n')
    expect(text).toMatch(/merged_after only applies to PR panes/)
    expect(text).toMatch(/is_draft only applies to PR panes/)
    expect(text).toMatch(/filter.search must not contain control characters/)
    expect(text).toMatch(/filter.state must be one of open, closed, all/)
    expect(text).toMatch(/unsupported filter key "search2"/)
  })

  it('validates dates as real calendar dates', () => {
    expect(isIsoDate('2026-02-28')).toBe(true)
    expect(isIsoDate('2026-02-30')).toBe(false)
    expect(isIsoDate('2026-2-3')).toBe(false)
    expect(checkPaneFilter({ merged_before: '2026-01-01 repo:x/y' }).warnings[0]).toMatch(/YYYY-MM-DD/)
  })

  it('config validation drops a rejected key with a clear warning and keeps the rest', () => {
    const { config, warnings } = validateConfig({ tabs: [{ id: 't', panes: [
      { kind: 'prs', filter: { search: 'x', merged_after: 'soon' } },
      { kind: 'issues', filter: { is_draft: true, label: 'bug' } },
    ] }] })
    expect(config.tabs[0].panes[0].filter).toEqual({ search: 'x' })
    expect(config.tabs[0].panes[1].filter).toEqual({ label: 'bug' })
    expect(warnings).toContain('[[tabs]] entry #0 pane #0 filter.merged_after must be a date written YYYY-MM-DD — ignored')
    expect(warnings).toContain('[[tabs]] entry #0 pane #1 filter.is_draft only applies to PR panes — ignored')
  })

  it('filterToGh hands the executor every accepted key', () => {
    const { filter } = filterToGh({ search: 's', is_draft: true, has_changes_requested: false, merged_after: '2026-01-01', merged_before: '2026-02-01' }, { limit: 7, kind: 'prs' })
    expect(filter).toEqual({ limit: 7, search: 's', isDraft: true, hasChangesRequested: false, mergedAfter: '2026-01-01', mergedBefore: '2026-02-01' })
  })
})

describe('[[tabs]] shape warnings (#759)', () => {
  it('warns for a non-table pane and an unknown tab key, keeping the drop and the other panes', () => {
    const { config, warnings } = validateConfig({ tabs: [{ id: 't', extra_qa: true, panes: [42, { kind: 'prs' }, 'x', { kind: 'issues', filter: { is_draft: true } }] }] })
    expect(config.tabs[0].panes).toEqual([{ kind: 'prs' }, { kind: 'issues', filter: {} }])
    expect(config.tabs[0]).not.toHaveProperty('extra_qa')
    expect(warnings).toContain('[[tabs]] entry #0 pane #0 must be a table — ignored')
    expect(warnings).toContain('[[tabs]] entry #0 pane #2 must be a table — ignored')
    expect(warnings).toContain('[[tabs]] entry #0 unknown key "extra_qa" — ignored')
    // pane numbers are file positions, not positions after a drop
    expect(warnings).toContain('[[tabs]] entry #0 pane #3 filter.is_draft only applies to PR panes — ignored')
  })

  it('a well-formed tab produces no warning', () => {
    const { warnings } = validateConfig({ tabs: [{ id: 't', label: 'T', key: '1', order: 2, panes: [{ kind: 'prs' }] }] })
    expect(warnings).toEqual([])
  })
})

