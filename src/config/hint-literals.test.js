/**
 * hint-literals.test.js -- hint strings typed by hand are how hints came to lie (#445, #449, #511).
 *
 * Hints must come from the registry (`hintLine`, `effectiveHintKey`, `actionHints`,
 * `contextFooterHints`). Files that still hold a hand-typed `[key] label` literal are
 * listed here with their count: the table can only shrink. A new literal (or a new file
 * with one) fails the test; removing one fails it too until the count is lowered, so the
 * ratchet cannot go slack. Migration of the remaining views belongs to #487 (R9).
 */

import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { DEFAULT_CONFIG } from './schema.js'
import { buildEffectiveActionKeys } from './keymap.js'

const HINT = /\[(?:Esc|Enter|Tab|Space|Shift\+Tab|Ctrl\+[A-Za-z]|[A-Za-z0-9?/@,.;:+-]|[A-Za-z]( ?\/ ?[A-Za-z]+)+)\] ?[a-z]/
const SKIP_DIRS = new Set(['test', 'config', 'render-checks', 'node_modules'])

const BASELINE = {
  'src/components/AIAssistant.jsx': 2,
  'src/components/AIReviewPane.jsx': 5,
  'src/components/CustomPane.jsx': 3,
  'src/components/ErrorBoundary.jsx': 1,
  'src/features/branches/index.jsx': 1,
  'src/features/issues/detail-view.jsx': 2,
  'src/features/issues/list-view.jsx': 1,
  'src/features/logs/index.jsx': 2,
  'src/features/prs/ConflictView.jsx': 9,
  'src/features/prs/NewPRDialogView.jsx': 6,
  'src/features/prs/collisions/view.jsx': 1,
  'src/features/prs/comments.jsx': 2,
  'src/features/prs/detail.jsx': 3,
  'src/features/prs/diff/render.jsx': 7,
  'src/features/prs/list-view.jsx': 3,
  'src/features/settings/index.jsx': 7,
}

function sources(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) {
      if (!SKIP_DIRS.has(name)) sources(path, out)
    } else if (/\.(jsx?|mjs)$/.test(name) && !/\.test\./.test(name)) out.push(path)
  }
  return out
}

function literalCounts() {
  const counts = {}
  for (const file of sources('src')) {
    const lines = readFileSync(file, 'utf8').split('\n')
    const n = lines.filter(line => !/^\s*(\*|\/\/|\/\*)/.test(line) && HINT.test(line)).length
    if (n) counts[file] = n
  }
  return counts
}

describe('hand-typed key hints (ratchet)', () => {
  it('no file gains a hint literal and none stays above its recorded count', () => {
    expect(literalCounts()).toEqual(BASELINE)
  })

  it('the preview popover and the registry-derived bars hold no literal', () => {
    const counts = literalCounts()
    // The dialog and picker footers, the palette and the help overlay are derived too (#485).
    for (const file of ['src/features/prs/list-row.jsx', 'src/components/Sidebar.jsx', 'src/ui/WhichKey.jsx', 'src/components/dialogs/MultiSelect.jsx', 'src/components/dialogs/FuzzySearch.jsx',
      'src/components/dialogs/OptionPicker.jsx', 'src/components/dialogs/ConfirmDialog.jsx', 'src/components/dialogs/FormCompose.jsx', 'src/components/CommandPalette.jsx',
      'src/app-panels.jsx', 'src/app-views.jsx', 'src/features/issues/dialogs.jsx', 'src/features/prs/list-dialogs.jsx']) {
      expect(counts[file], file).toBeUndefined()
    }
  })
})

// The literals that remain (their views move to the registry in R9, #487) must still be true:
// every key named in a `[key] label` literal is bound to an action the view's handler
// dispatches, or is a key that handler reads directly (#485). Generated from the source.
const HANDLERS = {
  'src/features/prs/NewPRDialogView.jsx': ['src/features/prs/useNewPRForm.js'],
  'src/features/prs/diff/render.jsx': ['src/features/prs/diff/state.js'],
  'src/features/issues/detail-view.jsx': ['src/features/issues/detail.jsx'],
  'src/features/issues/list-view.jsx': ['src/features/issues/list.jsx'],
  'src/features/prs/list-view.jsx': ['src/features/prs/list.jsx'],
  'src/features/prs/detail.jsx': ['src/features/prs/detail.jsx'],
}
// The last-resort error screen must not depend on the config (it renders when config may be broken).
const NOT_REGISTRY = new Set(['src/components/ErrorBoundary.jsx'])
// Keys a handler reads without the registry; `onEnter=` is the shared TextInput's Enter.
const LITERAL_KEYS = [[/key\.escape/, 'Esc'], [/key\.return|onEnter=/, 'Enter'], [/key\.tab\b/, 'Tab'], [/input === ' '/, 'Space']]

function handledKeys(files) {
  const keys = new Set()
  const effective = buildEffectiveActionKeys(DEFAULT_CONFIG)
  for (const file of files) {
    const code = readFileSync(file, 'utf8')
    // An action id quoted in the handler (matchesAction('x'), id === 'x', a resolver's answer).
    for (const [id, bound] of Object.entries(effective)) if (code.includes(`'${id}'`)) for (const k of bound) keys.add(k)
    for (const [re, k] of LITERAL_KEYS) if (re.test(code)) keys.add(k)
    for (const m of code.matchAll(/input === '(.)'/g)) keys.add(m[1])
  }
  return keys
}

function literalKeys(line) {
  return [...line.matchAll(/\[([^\]$`{]+)\]/g)].flatMap(m => m[1].split(/\s*\/\s*|\s+/)).filter(Boolean)
}

describe('hand-typed hints that remain name keys their view handles (#485)', () => {
  for (const file of Object.keys(BASELINE)) {
    if (NOT_REGISTRY.has(file)) continue
    it(file, () => {
      const keys = handledKeys([file, ...(HANDLERS[file] || [])])
      const lies = []
      readFileSync(file, 'utf8').split('\n').forEach((line, i) => {
        if (/^\s*(\*|\/\/|\/\*)/.test(line) || !HINT.test(line)) return
        for (const k of literalKeys(line)) if (!keys.has(k)) lies.push(`${file}:${i + 1} [${k}]`)
      })
      expect(lies).toEqual([])
    })
  }
})

describe('shell footers are generated (#485)', () => {
  it('no view in app-views.jsx hands <Shell> a typed { key, label } footer item', () => {
    const typed = readFileSync('src/app-views.jsx', 'utf8').split('\n')
      .map((line, i) => [i + 1, line]).filter(([, line]) => /\{\s*key:\s*['"`]/.test(line)).map(([n, line]) => `${n}: ${line.trim()}`)
    expect(typed).toEqual([])
  })
})
