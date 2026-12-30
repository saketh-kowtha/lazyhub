// @ts-nocheck
// TODO(#197): settings pane needs typed row/item props for checkJs.
/**
 * src/features/settings/index.jsx — In-app settings and theme picker
 */

import React, { useState, useContext, useRef, useMemo } from 'react'
import { Box, Text, useStdout } from 'ink'
import { useKeymapInput, useActionResolver } from '../../config/keymap.js'
import { matchesAction, hintLine } from '../../config/actions.js'
import { useConfig } from '../../config/index.js'
import { DEFAULT_CONFIG, mergeConfig } from '../../config/schema.js'
import { useInput } from '../../hooks/useSafeInput.js'
import { readSettingsLayers } from './layers.js'
import { buildRows, filterRows, layoutLines } from './model.js'
import { SettingsLines, SettingsDetail, searchHints, columnHeader } from './list.jsx'
import { windowStart } from '../onboarding/flow.js'
import { THEME_NAMES, useTheme } from '../../theme.js'
import { AppContext } from '../../context.js'
import { useKeyScope } from '../../keyscope.js'
import { loadConfig, saveConfig, BUILTIN_PANES } from '../../config.js'
import { logger, TextInput } from '../../utils.js'
import { endpointHint } from './endpoint-hint.js'
import { MultiSelect } from '../../components/dialogs/MultiSelect.jsx'

const PROVIDERS = ['anthropic', 'openai', 'ollama', 'openai-compatible']
const PROVIDER_LABELS = {
  anthropic: 'Anthropic (Claude)',
  openai:    'OpenAI-compatible',
  ollama:    'Ollama (local)',
  'openai-compatible': 'OpenAI-compatible HTTP',
}

// The settings people could change before the full list existed. Each schema row for one of these
// opens the same editor; the rest of the list is read-only until inline editing lands (T4).
const QUICK_EDITORS = {
  'theme.name': 'theme',
  'app.mouse': 'mouse',
  'app.ai_review_enabled': 'aiReview',
  'app.active_panes': 'panes',
  'features.prs.page_size': 'pageSize',
  'ai.provider': 'aiProvider',
  'ai.model': 'aiProvider',
  'ai.openai_base_url': 'aiProvider',
  'ai.anthropic_api_key': 'aiProvider',
  'ai.openai_api_key': 'aiProvider',
}
const editorFor = (entry) => entry.group === 'quick'
  ? entry.id
  : (QUICK_EDITORS[entry.path] || (entry.path.startsWith('ai.openai_compatible.') ? 'aiProvider' : null))

function themeNameFromConfig(theme) {
  return typeof theme === 'string' ? theme : theme?.name
}

/**
 * Where a movement key sends the cursor.
 * @param {Object} p
 * @param {string} p.input typed character
 * @param {Object} p.key Ink key flags
 * @param {string|null} p.chord resolved chord action (gg)
 * @param {number} p.cur current entry
 * @param {number} p.last last entry
 * @param {number[]} p.groupStarts entry index each group starts at
 * @returns {number|null} the entry to move to, or null when the key is not a movement
 */
function navTarget({ input, key, chord, cur, last, groupStarts }) {
  if (matchesAction('cursor.down', input, key)) return cur >= last ? 0 : cur + 1
  if (matchesAction('cursor.up', input, key)) return cur <= 0 ? last : cur - 1
  if (chord === 'cursor.top') return 0
  if (matchesAction('cursor.bottom', input, key)) return last
  if (matchesAction('settings.next-group', input, key)) return groupStarts.find(g => g > cur) ?? groupStarts[0] ?? 0
  if (matchesAction('settings.prev-group', input, key)) {
    const before = groupStarts.filter(g => g < cur)
    return before.length ? before[before.length - 1] : (groupStarts[groupStarts.length - 1] ?? 0)
  }
  return null
}

/**
 * The settings screen: quick settings, then every key in the schema.
 * @param {Object} props
 * @param {() => void} props.onBack leave the screen
 * @param {number} [props.width] pane width in columns
 * @param {number} [props.listHeight] rows the list area has
 * @returns {React.ReactElement} the pane
 */
export function SettingsPane({ onBack, width, listHeight }) {
  const { setMouseEnabled } = useContext(AppContext)
  const { t, themeName, setTheme } = useTheme()
  const { stdout } = useStdout()
  const [config, setConfig] = useState(() => loadConfig())
  const [cursor, setCursor] = useState(0)
  const cursorRef = useRef(0)
  const [dialog, setDialog] = useState(null)
  const [query, setQuery] = useState('')
  const [searching, setSearching] = useState(false)
  const [note, setNote] = useState('')
  const resolve = useActionResolver(['settings', 'list'])

  useKeyScope('dialog', !!dialog)
  // A full-screen view: without this claim the app's own Esc/q handler also runs and leaves the pane
  // even when Esc only meant "clear the filter".
  useKeyScope('view')

  // Every setting in the schema, with its value and where the value comes from. Read once per open.
  const toml = useConfig()
  const [version, setVersion] = useState(0)
  const rows = useMemo(() => {
    const layers = readSettingsLayers()
    const loaded = { ...toml }
    delete loaded.write
    // Without a remote config the file just read is the truth (an edit made here shows at once);
    // with one, the app's merged config also carries the remote keys.
    const effective = toml.meta?.config_url ? mergeConfig(DEFAULT_CONFIG, loaded) : layers.local
    return buildRows({ ...layers, effective, env: process.env })
  }, [toml, version]) // eslint-disable-line react-hooks/exhaustive-deps -- version forces a re-read after an edit
  const matches = useMemo(() => filterRows(rows, query), [rows, query])

  const ai = config.ai || {}

  function aiProviderSummary(ai) {
    const provider = ai.provider || 'anthropic'
    if (provider === 'openai-compatible') {
      const openaiCompatible = ai.openai_compatible || ai.openaiCompatible || {}
      const model = openaiCompatible.model || 'model not set'
      const baseUrl = openaiCompatible.base_url || 'base URL not set'
      const endpointHint = baseUrl.startsWith('http')
        ? baseUrl.replace(/^https?:\/\//, '').split('/')[0]
        : baseUrl
      return `${model}  (${endpointHint})`
    }
    if (provider === 'ollama') {
      const model   = ai.model || 'llama3'
      const baseUrl = ai.openaiBaseUrl || 'http://localhost:11434/v1'
      const port    = baseUrl.match(/:(\d+)/)?.[1]
      return `${model}  (Ollama${port ? ` :${port}` : ''})`
    }
    const model = ai.model || (provider === 'openai' ? 'gpt-4o' : 'claude-sonnet-4-6')
    if (provider === 'anthropic') {
      return `${model}  (Anthropic)`
    }
    // openai-compat — show endpoint hint
    const baseUrl = ai.openaiBaseUrl || 'https://api.openai.com/v1'
    const hint = endpointHint(baseUrl)
    return `${model}  (${hint})`
  }

  const OPTIONS = [
    { id: 'theme',      label: 'Theme',         value: themeName },
    { id: 'mouse',      label: 'Mouse Support',  value: config.mouse ? 'Enabled' : 'Disabled' },
    { id: 'aiReview',   label: 'AI Code Review', value: config.aiReviewEnabled !== false ? 'Enabled' : 'Disabled' },
    { id: 'panes',      label: 'Active Panes',   value: (config.panes || []).join(', ') },
    { id: 'pageSize',   label: 'Page Size',      value: config.pr?.pageSize || 50 },
    { id: 'aiProvider', label: 'AI Provider',    value: aiProviderSummary(ai) },
  ]

  const quickEntries = OPTIONS.map(o => ({ ...o, group: 'quick' }))
  const entries = query ? matches : [...quickEntries, ...matches]
  const selected = Math.min(cursor, Math.max(0, entries.length - 1))
  const { lines, lineOf, groupStarts, groups } = layoutLines(entries)

  const moveTo = (i) => {
    const next = Math.max(0, Math.min(entries.length - 1, i))
    cursorRef.current = next
    setCursor(next)
    setNote('')
  }

  const updateConfig = (patch) => {
    // Persist only what the user edited; `config` also holds values resolved
    // from the environment and defaults, which must not be written back.
    setConfig({ ...config, ...patch })
    saveConfig(patch)
    setVersion(v => v + 1)
    if (patch.theme) setTheme(patch.theme)
    logger.info(`Config updated`, { component: 'Settings' })
  }

  const updateAI = (aiPatch) => {
    setConfig(c => ({ ...c, ai: { ...(c.ai || {}), ...aiPatch } }))
    saveConfig({ ai: aiPatch })
    setVersion(v => v + 1)
  }

  useKeymapInput((input, key) => {
    const chord = resolve(input, key)
    const cur = cursorRef.current
    const last = entries.length - 1
    if (matchesAction('app.back', input, key)) {
      if (query) { setQuery(''); moveTo(0); return }
      onBack()
      return
    }
    const target = navTarget({ input, key, chord, cur, last, groupStarts })
    if (target !== null) { moveTo(target); return }
    if (matchesAction('settings.search', input, key)) { setSearching(true); return }
    const entry = entries[cur]
    if (!entry) return
    const id = editorFor(entry)
    if (matchesAction('settings.configure', input, key) && id === 'aiProvider' && ai.provider === 'openai-compatible') {
      const openaiCompatible = ai.openai_compatible || ai.openaiCompatible || {}
      updateAI({
        provider: 'openai-compatible',
        openai_compatible: {
          base_url:   openaiCompatible.base_url || '',
          api_key:    openaiCompatible.api_key || '',
          model:      openaiCompatible.model || '',
          timeout_ms: Number(openaiCompatible.timeout_ms || 60000),
        },
      })
      return
    }
    if (matchesAction('dialog.confirm', input, key)) {
      if (!id) { setNote("Not editable here yet. Edit it in lazyhub.toml."); return }
      // Toggles are applied directly from the key handler instead of via a
      // "dialog" re-entry; that avoided calling setState during render.
      if (id === 'mouse') {
        const next = !config.mouse
        updateConfig({ mouse: next })
        setMouseEnabled(next)
        return
      }
      if (id === 'aiReview') {
        updateConfig({ aiReviewEnabled: config.aiReviewEnabled === false })
        return
      }
      setDialog(id)
    }
  }, { yieldToModal: true })

  // ── Sub-screen dialogs ────────────────────────────────────────────────────
  if (dialog === 'theme') {
    return (
      <ThemePicker
        current={themeNameFromConfig(config.theme) || 'github-dark'}
        onSelect={(theme) => { updateConfig({ theme }); setDialog(null) }}
        onCancel={() => setDialog(null)}
      />
    )
  }

  if (dialog === 'panes') {
    const allKnown = [...BUILTIN_PANES, ...Object.keys(config.customPanes || {})]
    return (
      <MultiSelect
        items={allKnown.map(id => ({ id, name: id, selected: (config.panes || []).includes(id) }))}
        onSubmit={(selectedIds) => { updateConfig({ panes: selectedIds }); setDialog(null) }}
        onCancel={() => setDialog(null)}
      />
    )
  }

  if (dialog === 'pageSize') {
    return (
      <FieldEditor
        label="Page Size"
        hint="PRs fetched per page (1-100)"
        value={String(config.pr?.pageSize || 50)}
        onSave={(v) => {
          const n = Number(v)
          if (/^\d+$/.test(v) && n >= 1 && n <= 100) updateConfig({ pr: { ...(config.pr || {}), pageSize: n } })
          setDialog(null)
        }}
        onCancel={() => setDialog(null)}
      />
    )
  }

  if (dialog === 'aiProvider') {
    return (
      <AIProviderEditor
        ai={config.ai || {}}
        onSave={(aiPatch) => { updateAI(aiPatch); setDialog(null) }}
        onCancel={() => setDialog(null)}
      />
    )
  }

  const inner = Math.max(30, (width ?? ((stdout?.columns || 80) - 2)) - 2)
  const size = Math.max(3, (listHeight ?? ((stdout?.rows || 24) - 7)) - 2)
  const start = windowStart(lines.length, lineOf[selected] ?? 0, size - 1) // one line is kept for the repeated group header
  const settingCount = matches.length

  return (
    <Box flexDirection="column" flexGrow={1} paddingX={1}>
      <Box justifyContent="space-between">
        <Text color={t.ui.selected} bold>⚙ Settings</Text>
        <Text color={t.ui.dim}>{query ? `${settingCount} of ${rows.length} settings match` : `row ${selected + 1} of ${entries.length}`}</Text>
      </Box>
      <Box>
        {searching ? (
          <SearchBox value={query} onChange={(v) => { setQuery(v); moveTo(0) }} onDone={() => setSearching(false)} onClear={() => { setQuery(''); setSearching(false); moveTo(0) }} />
        ) : (
          <Text color={t.ui.dim} wrap="truncate">{query ? `/${query}   (${hintLine([['app.back', 'clears the filter']])})` : columnHeader(inner)}</Text>
        )}
      </Box>

      <Box flexDirection="column" flexGrow={1}>
        {entries.length === 0
          ? <Text color={t.ui.muted}>  No settings match "{query}".</Text>
          : <SettingsLines lines={lines} entries={entries} start={start} size={size} cursor={selected} inner={inner} groups={groups} />}
      </Box>

      <Box flexDirection="column" borderStyle="single" borderTop={true} borderBottom={false} borderLeft={false} borderRight={false} borderColor={t.ui.border}>
        {note
          ? <Box flexDirection="column"><Text color={t.ui.selected} wrap="truncate">{note}</Text><Text> </Text></Box>
          : <SettingsDetail entry={entries[selected]} inner={inner} />}
        {searching && <Text color={t.ui.dim} wrap="truncate">{searchHints()}</Text>}
      </Box>
    </Box>
  )
}

// The search box: the shared TextInput takes the text (and claims the input scope); Enter keeps the
// filter and Esc clears it, so the pane's own handler stays silent while it is open.
function SearchBox({ value, onChange, onDone, onClear }) {
  const { t } = useTheme()
  useInput((input, key) => { if (matchesAction('dialog.cancel', input, key)) onClear() })
  return (
    <Box>
      <Text color={t.ui.selected}>/ </Text>
      <TextInput value={value} onChange={onChange} placeholder="search settings" focus={true} onEnter={onDone} />
    </Box>
  )
}

// ─── AI Provider Editor ───────────────────────────────────────────────────────

const AI_FIELDS_ANTHROPIC = ['provider', 'anthropicApiKey', 'model']
const AI_FIELDS_OPENAI    = ['provider', 'openaiApiKey', 'openaiBaseUrl', 'model']
const AI_FIELDS_OLLAMA    = ['provider', 'openaiBaseUrl', 'model']
const AI_FIELDS_OPENAI_COMPATIBLE = [
  'provider',
  'openaiCompatibleBaseUrl',
  'openaiCompatibleApiKey',
  'openaiCompatibleModel',
  'openaiCompatibleTimeoutMs',
]

const FIELD_LABELS = {
  provider:                  'Provider',
  anthropicApiKey:           'Anthropic API Key',
  openaiApiKey:              'API Key',
  openaiBaseUrl:             'Base URL',
  model:                     'Model',
  openaiCompatibleBaseUrl:   'Base URL',
  openaiCompatibleApiKey:    'API Key',
  openaiCompatibleModel:     'Model',
  openaiCompatibleTimeoutMs: 'Timeout (ms)',
}

const FIELD_HINTS_BY_PROVIDER = {
  anthropic: {
    provider:        'anthropic → Claude  |  openai → OpenAI/Groq/etc.  |  ollama → local Ollama  |  openai-compatible → BYO HTTP',
    anthropicApiKey: 'sk-ant-…  required to use Claude models',
    model:           'leave empty for default (claude-sonnet-4-6)',
  },
  openai: {
    provider:        'anthropic → Claude  |  openai → OpenAI/Groq/etc.  |  ollama → local Ollama  |  openai-compatible → BYO HTTP',
    openaiApiKey:    'sk-…  API key from your provider',
    openaiBaseUrl:   'https://api.openai.com/v1  or  https://api.groq.com/openai/v1  etc.',
    model:           'leave empty for default (gpt-4o)',
  },
  ollama: {
    provider:        'anthropic → Claude  |  openai → OpenAI/Groq/etc.  |  ollama → local Ollama  |  openai-compatible → BYO HTTP',
    openaiBaseUrl:   'http://localhost:11434/v1  (Ollama default port)',
    model:           'e.g. llama3, mistral, codellama  (leave empty for llama3)',
  },
  'openai-compatible': {
    provider:                  'anthropic → Claude  |  openai → OpenAI/Groq/etc.  |  ollama → local Ollama  |  openai-compatible → BYO HTTP',
    openaiCompatibleBaseUrl:   'http://localhost:11434/v1, http://localhost:1234/v1, https://api.groq.com/openai/v1, etc.',
    openaiCompatibleApiKey:    'optional for local providers; required by hosted providers',
    openaiCompatibleModel:     'model identifier from the provider catalog',
    openaiCompatibleTimeoutMs: '60000 by default; increase for slower local models',
  },
}

function AIProviderEditor({ ai, onSave, onCancel }) {
  const { t } = useTheme()
  const openaiCompatible = ai.openai_compatible || ai.openaiCompatible || {}
  const [values, setValues] = useState({
    provider:                  ai.provider        || 'anthropic',
    anthropicApiKey:           ai.anthropicApiKey || '',
    openaiApiKey:              ai.openaiApiKey    || '',
    openaiBaseUrl:             ai.openaiBaseUrl   || '',
    model:                     ai.model           || '',
    openaiCompatibleBaseUrl:   openaiCompatible.base_url || '',
    openaiCompatibleApiKey:    openaiCompatible.api_key || '',
    openaiCompatibleModel:     openaiCompatible.model || '',
    openaiCompatibleTimeoutMs: String(openaiCompatible.timeout_ms || ''),
  })
  const [cursor,  setCursor]  = useState(0)
  const [editing, setEditing] = useState(null)

  const fields = values.provider === 'openai'
    ? AI_FIELDS_OPENAI
    : values.provider === 'ollama'
      ? AI_FIELDS_OLLAMA
      : values.provider === 'openai-compatible'
        ? AI_FIELDS_OPENAI_COMPATIBLE
        : AI_FIELDS_ANTHROPIC

  const hints = FIELD_HINTS_BY_PROVIDER[values.provider] || FIELD_HINTS_BY_PROVIDER.anthropic

  function displayValue(field) {
    const v = values[field]
    if (field === 'provider') return PROVIDER_LABELS[v] || v
    if (field === 'anthropicApiKey' || field === 'openaiApiKey' || field === 'openaiCompatibleApiKey') {
      if (!v) return '(not set)'
      return v.slice(0, 4) + '•'.repeat(Math.max(4, v.length - 8)) + v.slice(-4)
    }
    if (field === 'openaiBaseUrl' || field === 'openaiCompatibleBaseUrl') {
      if (!v) {
        return values.provider === 'ollama'
          ? 'http://localhost:11434/v1'
          : 'https://api.openai.com/v1'
      }
      return v
    }
    if (field === 'model' || field === 'openaiCompatibleModel') {
      if (!v) {
        if (values.provider === 'ollama')    return 'llama3 (default)'
        if (values.provider === 'openai')    return 'gpt-4o (default)'
        if (values.provider === 'openai-compatible') return '(required)'
        return 'claude-sonnet-4-6 (default)'
      }
      return v
    }
    if (field === 'openaiCompatibleTimeoutMs') return v || '60000 (default)'
    return v || '(not set)'
  }

  function configFromValues(values) {
    if (values.provider !== 'openai-compatible') return values
    return {
      provider: 'openai-compatible',
      openai_compatible: {
        base_url:   values.openaiCompatibleBaseUrl,
        api_key:    values.openaiCompatibleApiKey,
        model:      values.openaiCompatibleModel,
        timeout_ms: Number(values.openaiCompatibleTimeoutMs || 60000),
      },
    }
  }

  useKeymapInput((input, key) => {
    if (editing) return

    if (key.escape) { onCancel(); return }
    if (key.return) {
      if (fields[cursor] === 'provider') {
        setValues(v => {
          const next = PROVIDERS[(PROVIDERS.indexOf(v.provider) + 1) % PROVIDERS.length]
          return { ...v, provider: next }
        })
        setCursor(0)
      } else {
        setEditing(fields[cursor])
      }
      return
    }
    if (matchesAction('dialog.submit', input, key) || matchesAction('settings.save', input, key)) { onSave(configFromValues(values)); return }
    if (matchesAction('cursor.down', input, key)) { setCursor(c => (c + 1) % fields.length); return }
    if (matchesAction('cursor.up', input, key))   { setCursor(c => (c - 1 + fields.length) % fields.length); return }
  })

  if (editing) {
    const isKey = editing === 'anthropicApiKey' || editing === 'openaiApiKey' || editing === 'openaiCompatibleApiKey'
    return (
      <FieldEditor
        label={FIELD_LABELS[editing]}
        hint={hints[editing]}
        value={values[editing]}
        mask={isKey}
        onSave={(v) => { setValues(prev => ({ ...prev, [editing]: v })); setEditing(null) }}
        onCancel={() => setEditing(null)}
      />
    )
  }

  return (
    <Box flexDirection="column" borderStyle="round" borderColor={t.ui.selected} paddingX={2} paddingY={1}>
      <Box marginBottom={1} justifyContent="space-between">
        <Text color={t.ui.selected} bold>AI Provider Settings</Text>
        <Text color={t.ui.dim}>[Ctrl+G] save  [Esc] cancel</Text>
      </Box>

      {fields.map((field, i) => {
        const isSelected = i === cursor
        return (
          <Box key={field} paddingX={1} backgroundColor={isSelected ? t.ui.headerBg : undefined} flexDirection="column">
            <Box>
              <Text color={isSelected ? t.ui.selected : t.ui.muted} width={22}>{FIELD_LABELS[field]}:</Text>
              <Text color={isSelected ? t.ui.selected : undefined}>{displayValue(field)}</Text>
              {field === 'provider' && isSelected && (
                <Text color={t.ui.dim}>  [Enter] cycle</Text>
              )}
              {field !== 'provider' && isSelected && (
                <Text color={t.ui.dim}>  [Enter] edit</Text>
              )}
            </Box>
            {isSelected && hints[field] && (
              <Text color={t.ui.dim}>  {hints[field]}</Text>
            )}
          </Box>
        )
      })}

      {values.provider === 'ollama' && (
        <Box marginTop={1} paddingX={1}>
          <Text color={t.ci.pass}>✓ No API key needed for Ollama</Text>
        </Box>
      )}

      <Box marginTop={1} borderStyle="single" borderTop={true} borderBottom={false} borderLeft={false} borderRight={false} borderColor={t.ui.border}>
        <Text color={t.ui.dim}>[j/k] navigate  [Enter] cycle/edit  [Ctrl+G] save  [Esc] cancel</Text>
      </Box>
    </Box>
  )
}

// ─── Single-field text editor ─────────────────────────────────────────────────

function FieldEditor({ label, hint, value, mask, onSave, onCancel }) {
  const { t } = useTheme()
  const [v, setV] = useState(value)

  useKeymapInput((_, key) => {
    if (key.escape) onCancel()
  })

  return (
    <Box flexDirection="column" borderStyle="round" borderColor={t.ui.selected} paddingX={2} paddingY={1}>
      <Box marginBottom={1}>
        <Text color={t.ui.selected} bold>{label}</Text>
      </Box>
      {hint && <Text color={t.ui.dim}>{hint}</Text>}
      <Box marginTop={1}>
        <Text color={t.ui.muted}>&gt; </Text>
        <TextInput
          value={v}
          onChange={setV}
          focus={true}
          mask={mask ? '•' : undefined}
          onEnter={() => onSave(v.trim())}
        />
      </Box>
      <Box marginTop={1}>
        <Text color={t.ui.dim}>[Enter] confirm  [Esc] cancel</Text>
      </Box>
    </Box>
  )
}

function ThemePicker({ current, onSelect, onCancel }) {
  const { t } = useTheme()
  const [cursor, setCursor] = useState(() => {
    const idx = THEME_NAMES.indexOf(current)
    return idx >= 0 ? idx : 0
  })

  useKeymapInput((input, key) => {
    if (key.escape) { onCancel(); return }
    if (matchesAction('cursor.down', input, key)) { setCursor(c => (c + 1) % THEME_NAMES.length); return }
    if (matchesAction('cursor.up', input, key))   { setCursor(c => (c - 1 + THEME_NAMES.length) % THEME_NAMES.length); return }
    if (key.return) { onSelect(THEME_NAMES[cursor]); return }
  })

  return (
    <Box flexDirection="column" borderStyle="round" borderColor={t.ui.selected} paddingX={1}>
      <Box marginBottom={1}>
        <Text color={t.ui.selected} bold>Select Theme</Text>
      </Box>
      {THEME_NAMES.map((name, i) => {
        const isSelected = i === cursor
        const isCurrent = name === current
        return (
          <Box key={name} gap={1}>
            <Text color={isSelected ? t.ui.selected : t.ui.muted}>
              {isSelected ? '▶' : ' '} {name}
            </Text>
            {isCurrent && <Text color={t.ui.dim}>(current)</Text>}
          </Box>
        )
      })}
      <Box marginTop={1}>
        <Text color={t.ui.dim}>[j/k] navigate  [Enter] select  [Esc] cancel</Text>
      </Box>
    </Box>
  )
}
