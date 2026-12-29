/**
 * lint-invariants.test.js — the AGENTS.md rules that ESLint enforces (#489). Each case
 * lints a snippet as if it lived in a UI directory, so deleting a rule from
 * .eslintrc.json fails here and not only in review.
 */

import { ESLint } from 'eslint'
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const eslint = new ESLint({ cwd: ROOT })

/**
 * @param {string} code
 * @param {string} filePath repo-relative path the snippet pretends to live at
 * @returns {Promise<string[]>} the messages of the errors raised
 */
async function errorsFor(code, filePath) {
  const [result] = await eslint.lintText(code, { filePath: `${ROOT}${filePath}` })
  return result.messages.filter(m => m.severity === 2).map(m => m.message)
}

// The snippets below are linted as .js; the source scan further down covers every .js and .jsx file
// under the UI directories, and the lint script itself covers both (see the warning budget).
const UI_DIRS = ['src/features/prs/x.js', 'src/components/x.js', 'src/ui/x.js']

describe('no process spawning in UI code (#470, #489)', () => {
  const banned = [
    ["import { execa } from 'execa'\nexeca('open', ['x'])", /spawn|services/i],
    ["import { spawnSync } from 'child_process'\nspawnSync('vi')", /spawn|services/i],
    ["import cp from 'node:child_process'\ncp.exec('x')", /spawn|services/i],
    ["import('execa').then(({ execa }) => execa('open', ['x']))", /spawn|services/i],
    ["import('node:child_process').then(m => m)", /spawn|services/i],
    ["const { execFile } = require('child_process')\nexecFile('x')", /spawn|services/i],
  ]
  for (const dir of UI_DIRS) {
    it.each(banned)(`rejects %s in ${dir}`, async (code, message) => {
      const errors = await errorsFor(code, dir)
      expect(errors.some(m => message.test(m)), errors.join(' | ')).toBe(true)
    })
  }

  it('still allows the services layer, the executor and bootstrap to spawn', async () => {
    for (const file of ['src/services/x.js', 'src/executor/x.js', 'src/bootstrap.js']) {
      expect(await errorsFor("import { execa } from 'execa'\nexeca('git', [])", file), file).toEqual([])
    }
  })

  it('allows UI code to import the services', async () => {
    expect(await errorsFor("import { openUrl } from '../../services/platform.js'\nopenUrl('https://x.test')", 'src/features/prs/x.js')).toEqual([])
  })
})

describe('theme tokens come from useTheme() (AGENTS.md invariant 7)', () => {
  it.each(UI_DIRS)('rejects the static `t` import in %s', async (file) => {
    const errors = await errorsFor("import { t } from '../../theme.js'\nexport const x = t.ui.dim", file)
    expect(errors.some(m => /useTheme/.test(m)), errors.join(' | ')).toBe(true)
  })

  it('allows useTheme', async () => {
    expect(await errorsFor("import { useTheme } from '../../theme.js'\nexport const x = useTheme", 'src/components/x.js')).toEqual([])
  })
})

// The same two rules are also enforced here by a source scan, which needs no ESLint config to hold.
const SPAWN_IMPORT = /(?:\bfrom\s*|\bimport\s*\(\s*|\brequire\s*\(\s*|\bimport\s+)['"](?:execa|(?:node:)?child_process)['"]/
const STATIC_THEME = /\bimport\s*\{[^}]*\bt\b[^}]*\}\s*from\s*['"][^'"]*\/theme(?:\.js)?['"]/

/** @param {string} dir */
function uiFiles(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) return uiFiles(full)
    return /\.(?:js|jsx)$/.test(entry.name) && !/\.test\./.test(entry.name) ? [full] : []
  })
}

describe('source scan of the UI directories (.js and .jsx)', () => {
  const files = ['features', 'components', 'ui'].flatMap(d => uiFiles(join(ROOT, 'src', d)))

  it('finds the UI files it is meant to scan', () => {
    expect(files.length).toBeGreaterThan(50)
    expect(files.some(f => f.endsWith('.jsx'))).toBe(true)
  })

  it('no UI file imports or requires execa or child_process', () => {
    expect(files.filter(f => SPAWN_IMPORT.test(readFileSync(f, 'utf8'))).map(f => relative(ROOT, f))).toEqual([])
  })

  it('no UI file imports the static theme constant', () => {
    expect(files.filter(f => STATIC_THEME.test(readFileSync(f, 'utf8'))).map(f => relative(ROOT, f))).toEqual([])
  })

  it('the patterns catch the shapes they guard against', () => {
    for (const code of [
      "import { execa } from 'execa'", "import('execa').then(m => m)", "const x = require('child_process')",
      'import { spawnSync } from "node:child_process"', "import cp from 'child_process'",
    ]) expect(SPAWN_IMPORT.test(code), code).toBe(true)
    for (const code of ["import { openUrl } from '../../services/platform.js'", "import x from './execa-helpers.js'"]) {
      expect(SPAWN_IMPORT.test(code), code).toBe(false)
    }
    expect(STATIC_THEME.test("import { t } from '../../theme.js'")).toBe(true)
    expect(STATIC_THEME.test("import { useTheme, t } from '../theme'")).toBe(true)
    expect(STATIC_THEME.test("import { useTheme } from '../../theme.js'")).toBe(false)
  })
})

describe('empty blocks need a reason (#489)', () => {
  it('rejects an empty catch and accepts one that says why', async () => {
    expect((await errorsFor('try { JSON.parse("") } catch {}', 'src/features/prs/x.js')).some(m => /Empty block/.test(m))).toBe(true)
    expect(await errorsFor('try { JSON.parse("") } catch { /* the stream may be closed */ }', 'src/features/prs/x.js')).toEqual([])
  })
})

describe('lint covers .jsx (#713)', () => {
  const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'))
  const rc = JSON.parse(readFileSync(join(ROOT, '.eslintrc.json'), 'utf8'))

  it('the lint script lints .js and .jsx under src and bin', () => {
    expect(pkg.scripts.lint).toMatch(/--ext \.js,\.jsx\b/)
    expect(pkg.scripts.lint).toMatch(/\bsrc\b/)
    expect(pkg.scripts.lint).toMatch(/\bbin\b/)
  })

  it('JSX usage counts as use, so components are not reported as unused variables', async () => {
    expect(rc.rules['lazyhub/jsx-uses-vars']).toBe('error')
    expect(rc.rules['lazyhub/jsx-uses-react']).toBe('error')
    const [result] = await eslint.lintText("import { Box } from 'ink'\nexport const X = () => <Box />\n", { filePath: `${ROOT}src/components/x.jsx` })
    expect(result.messages.filter(m => m.ruleId === 'no-unused-vars')).toEqual([])
  })

  it('a .jsx UI file gets the same restricted-import rules as .js', async () => {
    const [result] = await eslint.lintText("import { execa } from 'execa'\nexeca('x')\n", { filePath: `${ROOT}src/components/x.jsx` })
    expect(result.messages.some(m => m.severity === 2 && m.ruleId === 'no-restricted-imports')).toBe(true)
  })
})

describe('warning budget (#489)', () => {
  it('complexity and function length are warnings, and the budget is a --max-warnings in the lint script', () => {
    const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'))
    expect(pkg.scripts.lint).toMatch(/--max-warnings \d+/)
    // #713: the budget may only go down. Lower it when you remove warnings; never raise it.
    expect(Number(pkg.scripts.lint.match(/--max-warnings (\d+)/)[1])).toBeLessThanOrEqual(480)
    const rc = JSON.parse(readFileSync(join(ROOT, '.eslintrc.json'), 'utf8'))
    expect(rc.rules.complexity[0]).toBe('warn')
    expect(rc.rules['max-lines-per-function'][0]).toBe('warn')
    expect(rc.rules['no-empty']).toBe('error')
  })
})

// Source scans over every UI file. Each has a baseline of known, justified exceptions that may only shrink.
const SCANNED = [
  ...['features', 'components', 'ui'].flatMap(d => uiFiles(join(ROOT, 'src', d))),
  ...['app.jsx', 'app-views.jsx', 'app-panels.jsx'].map(f => join(ROOT, 'src', f)),
]

describe('GitHub text is sanitized before it is drawn (#489)', () => {
  // A <Text> whose child is a bare GitHub-sourced field. Errors raised by the app itself (err.message) are not GitHub text.
  const BARE_FIELD = /<Text\b[^>]*>[^<]*\{\s*((?:[A-Za-z_][A-Za-z0-9_]*\??\.)+(?:title|body|login|headRefName|baseRefName|name|path|summary|message|text))\s*\}/g
  const APP_AUTHORED = /^(?:\w*[eE]rr\w*|toast|selectedLog|log|pending\.confirmation)\./
  // Fields that are sanitized where the row is built, so the render site receives clean text.
  const SANITIZED_UPSTREAM = new Set([
    'src/features/issues/list-row.jsx: {l.text}', // `[${sanitize(l.name)}]`
    'src/components/dialogs/MultiSelect.jsx: {item.name}', // items are built with sanitize(option[field])
  ])
  const found = () => SCANNED.flatMap(f => [...readFileSync(f, 'utf8').matchAll(BARE_FIELD)]
    .filter(m => !APP_AUTHORED.test(m[1]))
    .map(m => `${relative(ROOT, f)}: {${m[1]}}`))
    .filter(hit => !SANITIZED_UPSTREAM.has(hit))

  it('no <Text> renders a bare title, body, login, branch name, path or commit message', () => {
    expect(found()).toEqual([])
  })

  it('the pattern catches what it guards against', () => {
    const hit = code => [...code.matchAll(BARE_FIELD)].filter(m => !APP_AUTHORED.test(m[1])).length
    expect(hit('<Text color={c}>{pr.title}</Text>')).toBe(1)
    expect(hit('<Text>by {issue.author.login}</Text>')).toBe(1)
    expect(hit('<Text>{sanitize(pr.title)}</Text>')).toBe(0)
    expect(hit('<Text>{err.message}</Text>')).toBe(0)
  })
})

describe('colours come from the theme (#489)', () => {
  const LITERAL = /['"`]#[0-9a-fA-F]{3,8}['"`]/g
  // Known literals that predate this check: white sign/cursor glyphs and a marker in the diff renderer.
  // The count may only go down.
  const BASELINE = { 'src/features/prs/diff/render.jsx': 10 }
  const counts = () => Object.fromEntries(SCANNED
    .map(f => [relative(ROOT, f), (readFileSync(f, 'utf8').match(LITERAL) || []).length])
    .filter(([, n]) => n > 0))

  it('no UI file has a literal hex colour beyond the recorded baseline', () => {
    const now = counts()
    for (const [file, n] of Object.entries(now)) expect(n, file).toBeLessThanOrEqual(BASELINE[file] ?? 0)
    for (const [file, n] of Object.entries(BASELINE)) expect(now[file] ?? 0, `${file} improved: lower the baseline`).toBe(n)
  })
})

describe('colour props are not literals either (#489)', () => {
  // Named, rgb() and hsl() colours on Ink props: the hex scan above cannot see these.
  const NAMED = /\b(?:color|backgroundColor|borderColor)=(?:"(?:[a-zA-Z]+|(?:rgb|hsl)a?\([^"]*\))"|\{\s*['"`](?:[a-zA-Z]+|(?:rgb|hsl)a?\([^'"`]*\))['"`]\s*\})/g
  const hits = () => SCANNED.flatMap(f => (readFileSync(f, 'utf8').match(NAMED) || []).map(m => `${relative(ROOT, f)}: ${m}`))

  it('no UI file passes a literal colour name or rgb() to an Ink colour prop', () => {
    expect(hits()).toEqual([])
  })

  it('the pattern catches what it guards against', () => {
    for (const code of ['<Text color="red">', "<Text color={'green'}>", '<Box borderColor="rgb(1,2,3)">', '<Text backgroundColor={"blue"}>']) {
      expect(code.match(NAMED), code).not.toBeNull()
    }
    for (const code of ['<Text color={t.ui.dim}>', '<Text color={color}>', '<Text color={pr.ok ? t.ci.pass : t.ci.fail}>']) {
      expect(code.match(NAMED), code).toBeNull()
    }
  })
})

describe('noImplicitAny ratchet (#489)', () => {
  const strict = JSON.parse(readFileSync(join(ROOT, 'tsconfig.strict.json'), 'utf8'))
  const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'))

  it('is on for the opted-in directories and runs as part of npm run typecheck', () => {
    expect(strict.compilerOptions.noImplicitAny).toBe(true)
    for (const dir of ['src/executor/', 'src/config/', 'src/daemon/protocol.js']) {
      expect(strict.include.some(p => p.startsWith(dir)), dir).toBe(true)
    }
    expect(pkg.scripts.typecheck).toMatch(/typecheck-strict/)
  })
})

describe('no double dimming (#566)', () => {
  // The text of every <Text ...> opening tag: attributes may hold `=>` and nested braces.
  function textTags(src) {
    const tags = []
    for (let i = src.indexOf('<Text'); i !== -1; i = src.indexOf('<Text', i + 1)) {
      if (/[A-Za-z]/.test(src[i + 5] ?? '')) continue
      let depth = 0
      let j = i + 5
      for (; j < src.length; j++) {
        if (src[j] === '{') depth++
        else if (src[j] === '}') depth--
        else if (src[j] === '>' && depth === 0 && src[j - 1] !== '=') break
      }
      tags.push(src.slice(i, j + 1))
    }
    return tags
  }
  const doubleDimmed = tag => /\bdimColor\b/.test(tag) && /\bcolor=\{[^}]*\bdim\b/.test(tag)

  it('no <Text> combines dimColor with a dim theme colour', () => {
    const hits = SCANNED.flatMap(f => textTags(readFileSync(f, 'utf8')).filter(doubleDimmed).map(tag => `${relative(ROOT, f)}: ${tag.replace(/\s+/g, ' ')}`))
    expect(hits).toEqual([])
  })

  it('the scan recognises the pattern and ignores single dimming', () => {
    expect(textTags('<Text color={t.ui.dim} dimColor italic>x</Text>').some(doubleDimmed)).toBe(true)
    expect(textTags('<Text dimColor color={t.ui.dim}>x</Text>').some(doubleDimmed)).toBe(true)
    expect(textTags('<Text color={t.ui.dim}>x</Text>').some(doubleDimmed)).toBe(false)
    expect(textTags('<Text dimColor>x</Text>').some(doubleDimmed)).toBe(false)
    expect(textTags('<Text color={t.ui.dim} onClick={() => go()}>x</Text><Text dimColor>y</Text>').some(doubleDimmed)).toBe(false)
  })
})

describe('key handlers go through the action registry (#312, #489)', () => {
  // `input === 'x'` in a handler is a binding the TOML keymap, the footer, `?` help and the palette cannot see.
  // User actions are matched with matchesAction()/useActionResolver(); this scan covers every non-test file under src.
  const LITERAL_KEY = /(?<!typeof )\binput === ['"]/g
  // The only places a literal key comparison may stay, each with its exact count (it may only go down) and why.
  const EXEMPT = {
    'src/config/actions.js': { count: 10, reason: 'matchesKeyToken: the registry matcher itself turns a token such as Ctrl+J into a comparison' },
    'src/config/keymap.js': { count: 1, reason: 'eventToTokens: the keymap implementation synthesises the Space token' },
    'src/utils.js': { count: 4, reason: 'TextInput line editing (Ctrl+A/E/U/K): text editing inside an input field, not an app action' },
    'src/app.jsx': { count: 2, reason: 'LAZYHUB_CRASH_TEST hook: debug-only, env-gated, must not depend on the keymap' },
    'src/components/ErrorBoundary.jsx': { count: 2, reason: 'last-resort fallback screen: its reset/dismiss keys must work even when config or registry loading is what failed' },
    'src/components/AIAssistant.jsx': { count: 1, reason: 'Ctrl+G scroll-to-top alias: Ctrl+G is owned by dialog.submit (keymap-registry.test.js), so the alias cannot be a registry key; follow-up to choose a verb' },
  }
  const sources = (/** @type {string} */ dir) => readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) return entry.name === 'test' ? [] : sources(full)
    return /\.(?:js|jsx|mjs)$/.test(entry.name) && !/\.test\./.test(entry.name) ? [full] : []
  })
  const count = (/** @type {string} */ code) => code.split('\n')
    .filter(line => !/^\s*(?:\*|\/\/|\/\*)/.test(line))
    .reduce((n, line) => n + (line.match(LITERAL_KEY) || []).length, 0)
  const found = () => Object.fromEntries(sources(join(ROOT, 'src'))
    .map(f => [relative(ROOT, f), count(readFileSync(f, 'utf8'))])
    .filter(([, n]) => n > 0))

  it('no file outside the exemption list compares input to a literal key', () => {
    const stray = Object.entries(found()).filter(([file]) => !EXEMPT[file])
    expect(stray, 'route the key through matchesAction() with a registry action instead').toEqual([])
  })

  it('exempt files hold exactly their recorded count (lower it when you migrate one)', () => {
    const now = found()
    for (const [file, { count: n }] of Object.entries(EXEMPT)) expect(now[file] ?? 0, file).toBe(n)
  })

  it('every registry id a view dispatches on exists, so a typo cannot silently disable a key', async () => {
    const { DEFAULT_CONFIG } = await import('./config/schema.js')
    const missing = []
    for (const file of sources(join(ROOT, 'src'))) {
      for (const m of readFileSync(file, 'utf8').matchAll(/matchesAction\(\s*'([\w.-]+)'/g)) {
        if (!DEFAULT_CONFIG.actions[m[1]]) missing.push(`${relative(ROOT, file)}: ${m[1]}`)
      }
    }
    expect(missing).toEqual([])
  })

  it('every exemption says why', () => {
    for (const [file, { reason }] of Object.entries(EXEMPT)) expect(reason.length, file).toBeGreaterThan(20)
  })

  it('the pattern catches what it guards against', () => {
    expect(count("if (input === 'x') go()")).toBe(1)
    expect(count('if (key.ctrl && input === "g") go()')).toBe(1)
    expect(count("const s = typeof input === 'string' ? input : ''")).toBe(0)
    expect(count("// if (input === 'x') old\n * input === 'y'")).toBe(0)
    expect(count("if (matchesAction('list.refresh', input, key)) go()")).toBe(0)
  })
})
