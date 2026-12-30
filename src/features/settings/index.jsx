// @ts-nocheck
// TODO(#197): settings pane needs typed row/item props for checkJs.
/**
 * src/features/settings/index.jsx — the settings screen (epic #900).
 *
 * Every key of the schema is a row. Yes/no rows flip, choice rows open a picker, number and text rows
 * edit in place with the schema's own validation, `r` resets a row to its default. Writes go through
 * the comment-preserving writer (`writeSetting`, `removeSetting`); API keys and authority settings
 * are never written from here (T8 of docs/THREAT_MODEL.md).
 */

import React, { useState, useContext, useRef, useMemo, useEffect } from 'react'
import { readFileSync } from 'fs'
import { Box, Text, useStdout } from 'ink'
import { useKeymapInput, useActionResolver } from '../../config/keymap.js'
import { matchesAction, hintLine } from '../../config/actions.js'
import { useConfig } from '../../config/index.js'
import { DEFAULT_CONFIG, mergeConfig } from '../../config/schema.js'
import { validateSetting } from '../../config/setting-edit.js'
import { writeSetting, removeSetting } from '../../config/writer.js'
import { useInput } from '../../hooks/useSafeInput.js'
import { readSettingsLayers } from './layers.js'
import { locateSetting } from './locate.js'
import { editorCommand, ensureConfigFile, checkConfigText } from './open-file.js'
import { runEditorBlocking } from '../../services/platform.js'
import { USER_CONFIG_PATH } from '../../config/loader.js'
import { buildRows, filterRows, layoutLines, editability, formatValue, pad, fit } from './model.js'
import { SettingsLines, SettingsDetail, searchHints, columnHeader, columnWidths } from './list.jsx'
import { windowStart } from '../onboarding/flow.js'
import { useTheme } from '../../theme.js'
import { AppContext } from '../../context.js'
import { useKeyScope } from '../../keyscope.js'
import { loadConfig, BUILTIN_PANES } from '../../config.js'
import { logger, TextInput, inkSafe, sanitizePath } from '../../utils.js'
import { MultiSelect } from '../../components/dialogs/MultiSelect.jsx'

const show = (s) => inkSafe(sanitizePath(String(s ?? '')))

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
 * The settings screen: every key in the schema, with inline edit and reset.
 * @param {Object} props
 * @param {() => void} props.onBack leave the screen
 * @param {number} [props.width] pane width in columns
 * @param {number} [props.listHeight] rows the list area has
 * @param {(mode: string|null) => void} [props.onMode] told which editor, picker or confirm is open (null when none), so the shell footer can show its keys
 * @returns {React.ReactElement} the pane
 */
export function SettingsPane({ onBack, width, listHeight, onMode }) {
  const { setMouseEnabled } = useContext(AppContext)
  const { t, setTheme } = useTheme()
  const { stdout } = useStdout()
  const [cursor, setCursor] = useState(0)
  const cursorRef = useRef(0)
  // What is open over the list: { type: 'text' | 'enum' | 'panes' | 'reset', path }.
  const [mode, setMode] = useState(null)
  const [query, setQuery] = useState('')
  const [searching, setSearching] = useState(false)
  const [note, setNote] = useState('')
  const resolve = useActionResolver(['settings', 'list'])

  useKeyScope('dialog', !!mode)
  const modeType = mode?.type ?? null
  useEffect(() => { onMode?.(modeType) }, [modeType]) // eslint-disable-line react-hooks/exhaustive-deps -- onMode is a fresh closure each render
  useEffect(() => () => onMode?.(null), []) // eslint-disable-line react-hooks/exhaustive-deps -- reset the footer on leaving
  // A full-screen view: without this claim the app's own Esc/q handler also runs and leaves the pane
  // even when Esc only meant "clear the filter".
  useKeyScope('view')

  // Every setting in the schema, with its value and where the value comes from. Re-read after each write.
  const toml = useConfig()
  const [version, setVersion] = useState(0)
  const rows = useMemo(() => {
    const layers = readSettingsLayers()
    const loaded = { ...toml }
    delete loaded.write
    delete loaded.reload
    // Without a remote config the file just read is the truth (an edit made here shows at once);
    // with one, the app's merged config also carries the remote keys.
    const effective = toml.meta?.config_url ? mergeConfig(DEFAULT_CONFIG, loaded) : layers.local
    return buildRows({ ...layers, effective, env: process.env })
  }, [toml, version]) // eslint-disable-line react-hooks/exhaustive-deps -- version forces a re-read after an edit
  const matches = useMemo(() => filterRows(rows, query), [rows, query])

  const entries = matches
  const selected = Math.min(cursor, Math.max(0, entries.length - 1))
  const { lines, lineOf, groupStarts, groups } = layoutLines(entries)
  const entryAt = (path) => rows.find(r => r.path === path)

  const moveTo = (i) => {
    const next = Math.max(0, Math.min(entries.length - 1, i))
    cursorRef.current = next
    setCursor(next)
    setNote('')
  }

  // After a write the file is the truth: reload the app's config and re-read the rows, and apply the
  // two settings that take effect without a restart.
  const wrote = (path, value) => {
    toml.reload?.()
    setVersion(v => v + 1)
    if (path === 'theme.name' && value !== undefined) setTheme(value)
    if (path === 'app.mouse' && typeof value === 'boolean') setMouseEnabled(value)
    logger.info('Config updated', { component: 'Settings', path })
  }

  const save = (row, input) => {
    try {
      const value = writeSetting(row.path, input)
      wrote(row.path, value)
      setNote(`Saved ${row.label}: ${formatValue(value)}`)
      return true
    } catch (err) {
      setNote(`Not saved. ${err.message}`)
      return false
    }
  }

  const reset = (row) => {
    try {
      const removed = removeSetting(row.path)
      if (removed) {
        wrote(row.path, row.rawDef)
        setNote(`Reset ${row.label} to its default (${row.def ?? 'none'})`)
      } else setNote(`${row.label} is already at its default`)
    } catch (err) {
      setNote(`Not reset. ${err.message}`)
    }
  }

  // `e`: open lazyhub.toml at the row in the user's editor, then read the file again. lazyhub writes
  // nothing here, so it works on read-only and authority rows too. A file that is not TOML is not
  // loaded: the settings in use stay as they were.
  const openFile = (row) => {
    try { ensureConfigFile() } catch (err) { setNote(`Could not create lazyhub.toml. ${err.message}`); return }
    const read = () => { try { return readFileSync(USER_CONFIG_PATH, 'utf8') } catch { return '' } }
    const where = locateSetting(read(), row.path)
    const command = editorCommand(USER_CONFIG_PATH, where.line)
    if (!command) { setNote('Your $VISUAL or $EDITOR is not usable. Set it to an editor program.'); return }
    const ran = runEditorBlocking(command.cmd, command.args)
    if (!ran.ok) { setNote(`The editor did not finish, so lazyhub.toml was not reloaded. ${ran.error}`); return }
    const checked = checkConfigText(read())
    if (checked.valid) {
      const next = toml.reload?.()
      setVersion(v => v + 1)
      if (next?.theme?.name && next.theme.name !== toml.theme?.name) setTheme(next.theme.name)
      if (typeof next?.app?.mouse === 'boolean' && next.app.mouse !== toml.app?.mouse) setMouseEnabled(next.app.mouse)
    }
    logger.info('Config edited in editor', { component: 'Settings', path: row.path, problems: checked.problems.length })
    setNote(where.message || (checked.valid ? 'Reloaded lazyhub.toml' : 'lazyhub.toml was not reloaded'))
    if (checked.problems.length) setMode({ type: 'problems', valid: checked.valid, problems: checked.problems })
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
    const row = entries[cur]
    if (!row) return
    if (matchesAction('settings.edit-file', input, key)) { openFile(row); return }
    const ed = editability(row)
    const blocked = ed.kind === 'readonly' || ed.kind === 'editor'
    if (matchesAction('settings.reset', input, key)) {
      if (blocked) { setNote(ed.reason); return }
      if (row.source !== 'file') { setNote(`${row.label} is already at its default`); return }
      setMode({ type: 'reset', path: row.path })
      return
    }
    const isConfirm = matchesAction('dialog.confirm', input, key)
    if (!isConfirm && !(ed.kind === 'bool' && matchesAction('dialog.toggle', input, key))) return
    if (blocked) { setNote(ed.reason); return }
    if (ed.kind === 'bool') save(row, !row.raw)
    else if (ed.kind === 'enum') setMode({ type: 'enum', path: row.path })
    else if (ed.kind === 'text') setMode({ type: 'text', path: row.path })
    else if (ed.kind === 'panes') setMode({ type: 'panes', path: row.path })
  }, { yieldToModal: true })

  const modeRow = mode ? entryAt(mode.path) : null
  const close = () => setMode(null)

  if (mode?.type === 'problems') {
    return <ProblemsPanel problems={mode.problems} valid={mode.valid} width={width ?? ((stdout?.columns || 80) - 2)} rows={listHeight ?? ((stdout?.rows || 24) - 7)} onClose={close} />
  }

  // ── Pickers that replace the list ─────────────────────────────────────────
  if (mode?.type === 'enum' && modeRow) {
    const spec = editability(modeRow).spec
    return (
      <ChoicePicker
        row={modeRow}
        options={spec.enum}
        rows={listHeight ?? ((stdout?.rows || 24) - 7)}
        onChoose={(choice) => { close(); if (choice !== modeRow.raw) save(modeRow, choice) }}
        onCancel={close}
      />
    )
  }

  if (mode?.type === 'panes' && modeRow) {
    const custom = Object.keys(loadConfig().customPanes || {})
    const current = Array.isArray(modeRow.raw) ? modeRow.raw : []
    return (
      <MultiSelect
        title="Active panes"
        items={[...BUILTIN_PANES, ...custom].map(id => ({ id, name: id, selected: current.includes(id) }))}
        onSubmit={(ids) => { close(); save(modeRow, ids) }}
        onCancel={close}
      />
    )
  }

  const inner = Math.max(30, (width ?? ((stdout?.columns || 80) - 2)) - 2)
  const editing = mode?.type === 'text' && modeRow
  const size = Math.max(3, (listHeight ?? ((stdout?.rows || 24) - 7)) - 2) - (editing ? 1 : 0)
  const start = windowStart(lines.length, lineOf[selected] ?? 0, size - 1) // one line is kept for the repeated group header
  const settingCount = matches.length
  const editor = editing
    ? <InlineEdit row={modeRow} inner={inner} onSave={(text) => { if (save(modeRow, text)) close() }} onCancel={close} />
    : null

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
          : <SettingsLines lines={lines} entries={entries} start={start} size={size} cursor={selected} inner={inner} groups={groups} editingPath={editing ? modeRow.path : undefined} editor={editor} />}
      </Box>

      <Box flexDirection="column" borderStyle="single" borderTop={true} borderBottom={false} borderLeft={false} borderRight={false} borderColor={t.ui.border}>
        {mode?.type === 'reset' && modeRow
          ? <ResetConfirm row={modeRow} inner={inner} onYes={() => { close(); reset(modeRow) }} onNo={close} />
          : editing
            ? <EditHints />
            : note
              ? <Box flexDirection="column"><Text color={t.ui.selected} wrap="truncate">{show(note)}</Text><Text> </Text></Box>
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

/**
 * What lazyhub.toml still gets wrong after the editor closed, one line each with its line number.
 * Replaces the list; Esc or Enter closes it. Long lists scroll.
 * @param {Object} props
 * @param {{ line: number|null, message: string }[]} props.problems what to show
 * @param {boolean} props.valid false when the file is not TOML at all and nothing was reloaded
 * @param {number} props.width pane width in columns
 * @param {number} props.rows rows the screen has for this box
 * @param {() => void} props.onClose dismiss the panel
 * @returns {React.ReactElement} the panel
 */
function ProblemsPanel({ problems, valid, width, rows, onClose }) {
  const { t } = useTheme()
  const [pos, setPos] = useState(0)
  const inner = Math.max(30, width - 4)
  const size = Math.max(2, rows - 7)
  const first = windowStart(problems.length, pos, size)
  useKeymapInput((input, key) => {
    if (matchesAction('dialog.cancel', input, key) || matchesAction('dialog.confirm', input, key)) { onClose(); return }
    if (matchesAction('dialog.down', input, key)) setPos(p => Math.min(problems.length - 1, p + 1))
    else if (matchesAction('dialog.up', input, key)) setPos(p => Math.max(0, p - 1))
  })
  const count = problems.length
  const title = valid
    ? `${count} ${count === 1 ? 'problem' : 'problems'} in lazyhub.toml (those settings are ignored)`
    : 'lazyhub.toml is not valid TOML, so nothing was reloaded.'
  const footer = valid ? 'Other settings were reloaded.' : 'Previous settings stay in use; e to fix.'
  const label = (p) => `${p.line ? `line ${p.line}` : 'file'}  ${p.message}`
  return (
    <Box flexDirection="column" flexGrow={1} paddingX={1}>
      <Box justifyContent="space-between">
        <Text color={t.ui.selected} bold>⚙ Settings</Text>
        <Text color={t.ui.dim}>lazyhub.toml</Text>
      </Box>
      <Text color={valid ? t.ui.muted : t.ci.fail} wrap="truncate">{show(fit(title, inner))}</Text>
      <Text> </Text>
      {problems.slice(first, first + size).map((p, i) => (
        <Text key={`${first + i}`} color={first + i === pos ? t.ui.selected : t.ui.muted} bold={first + i === pos} wrap="truncate">
          {first + i === pos ? '▶ ' : '  '}{show(fit(label(p), inner - 2))}
        </Text>
      ))}
      <Text color={t.ui.dim} wrap="truncate">{problems.length > size ? `  ${first + 1}-${Math.min(problems.length, first + size)} of ${problems.length}` : ' '}</Text>
      <Text color={t.ui.dim} wrap="truncate">{footer}</Text>
    </Box>
  )
}

function EditHints() {
  const { t } = useTheme()
  return (
    <Box flexDirection="column">
      <Text color={t.ui.dim} wrap="truncate">{hintLine([['dialog.confirm', 'save'], ['dialog.cancel', 'cancel']])}</Text>
      <Text> </Text>
    </Box>
  )
}

/**
 * The selected row, edited in place: the label stays, the value becomes a text box, and a reason the
 * text is not allowed shows on the line under it. The schema decides; Enter refuses an invalid value.
 * @param {Object} props
 * @param {import('./model.js').SettingRow} props.row row being edited
 * @param {number} props.inner usable columns
 * @param {(text: string) => void} props.onSave called with the typed text when it is valid
 * @param {() => void} props.onCancel leave without writing
 * @returns {React.ReactElement} the row and its error line
 */
function InlineEdit({ row, inner, onSave, onCancel }) {
  const { t } = useTheme()
  const w = columnWidths(inner)
  const [text, setText] = useState(() => (typeof row.raw === 'string' || typeof row.raw === 'number' ? String(row.raw) : ''))
  const checked = validateSetting(row.path, text)
  useKeymapInput((input, key) => { if (matchesAction('dialog.cancel', input, key)) onCancel() })
  return (
    <Box flexDirection="column">
      <Box backgroundColor={t.ui.headerBg}>
        <Text color={t.ui.selected} bold>{'▶ '}{show(pad(row.label, w.label))} </Text>
        <Text color={t.ui.selected}>{'> '}</Text>
        <TextInput value={text} onChange={setText} focus={true} onEnter={() => { if (checked.ok) onSave(text) }} />
      </Box>
      <Text color={t.ci.fail} wrap="truncate">{checked.ok ? ' ' : `    ✗ ${show(checked.error)}`}</Text>
    </Box>
  )
}

/**
 * The in-place "reset to default?" question under the list.
 * @param {Object} props
 * @param {import('./model.js').SettingRow} props.row row to reset
 * @param {number} props.inner usable columns
 * @param {() => void} props.onYes remove the key
 * @param {() => void} props.onNo leave it
 * @returns {React.ReactElement} the question and its keys
 */
function ResetConfirm({ row, inner, onYes, onNo }) {
  const { t } = useTheme()
  const question = show(`Reset [${row.path}] to ${row.def ?? 'its default'}?`).slice(0, inner)
  useKeymapInput((input, key) => {
    if (matchesAction('dialog.yes', input, key)) onYes()
    else if (matchesAction('dialog.no', input, key) || matchesAction('dialog.cancel', input, key)) onNo()
  })
  return (
    <Box flexDirection="column">
      <Text color={t.ui.selected} wrap="truncate">{question}</Text>
      <Text color={t.ui.dim} wrap="truncate">{hintLine([['dialog.yes', 'reset'], ['dialog.no', 'cancel']])}</Text>
    </Box>
  )
}

/**
 * A list of allowed values for one setting. Long lists window around the cursor.
 * @param {Object} props
 * @param {import('./model.js').SettingRow} props.row row being changed
 * @param {string[]} props.options allowed values from the schema
 * @param {number} props.rows rows the screen has for this box
 * @param {(choice: string) => void} props.onChoose pick the highlighted value
 * @param {() => void} props.onCancel leave without writing
 * @returns {React.ReactElement} the picker
 */
function ChoicePicker({ row, options, rows, onChoose, onCancel }) {
  const { t } = useTheme()
  const [pos, setPos] = useState(() => Math.max(0, options.indexOf(row.raw)))
  const size = Math.max(3, Math.min(options.length, rows - 5))
  const first = windowStart(options.length, pos, size)
  const title = show(`${row.label}  [${row.path}]`)
  useKeymapInput((input, key) => {
    if (matchesAction('dialog.cancel', input, key)) { onCancel(); return }
    if (matchesAction('dialog.confirm', input, key)) { onChoose(options[pos]); return }
    if (matchesAction('dialog.down', input, key)) setPos(p => Math.min(options.length - 1, p + 1))
    else if (matchesAction('dialog.up', input, key)) setPos(p => Math.max(0, p - 1))
    else if (matchesAction('dialog.top', input, key)) setPos(0)
    else if (matchesAction('dialog.bottom', input, key)) setPos(options.length - 1)
  })
  const above = first
  const below = options.length - first - size
  return (
    <Box flexDirection="column" borderStyle="round" borderColor={t.ui.selected} paddingX={1}>
      <Text color={t.ui.selected} bold wrap="truncate">{title}</Text>
      <Text color={t.ui.dim} wrap="truncate">{above > 0 ? `  ↑ ${above} more` : ' '}</Text>
      {options.slice(first, first + size).map((opt, i) => {
        const index = first + i
        const tags = [opt === row.raw ? 'current' : '', opt === row.rawDef ? 'default' : ''].filter(Boolean).join(', ')
        return (
          <Text key={opt} color={index === pos ? t.ui.selected : t.ui.muted} bold={index === pos} wrap="truncate">
            {index === pos ? '▶ ' : '  '}{show(opt)}{tags ? `   (${tags})` : ''}
          </Text>
        )
      })}
      <Text color={t.ui.dim} wrap="truncate">{below > 0 ? `  ↓ ${below} more` : ' '}</Text>
      <Text color={t.ui.dim} wrap="truncate">{hintLine([['dialog.down', 'move'], ['dialog.confirm', 'choose'], ['dialog.cancel', 'cancel']])}</Text>
    </Box>
  )
}
