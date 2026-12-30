// @ts-nocheck
/**
 * drafts-view.jsx - the drafts list of one PR (#801, part of #775; mockup review-mode.md, draft layout A).
 *
 * A docked sheet over the diff footer: one row per local draft (path:line side, age, first line), at most
 * LIST_ROWS on screen and scrolled for any count. Enter jumps, `e` edits in the shared TextInput, Ctrl+X
 * deletes after a confirm, Esc closes. Everything here is local: the draft store is the only thing written,
 * nothing is sent to GitHub (submit is #804). A draft whose line left the diff stays listed as outdated.
 * It claims the `overlay` scope while open; the TextInput claims `input` while editing.
 */

import React, { useEffect, useMemo, useRef, useState } from 'react'
import { Box, Text } from 'ink'
import { useInput } from '../../../hooks/useSafeInput.js'
import { matchesAction, hintItems } from '../../../config/actions.js'
import { useActionResolver } from '../../../config/keymap.js'
import { useKeyScope } from '../../../keyscope.js'
import { useTheme } from '../../../theme.js'
import { TextInput, sanitize, sanitizeRaw } from '../../../utils.js'
import { COMPOSER_MAX_LINES } from './rows-budget.js'
import { openEditorSync } from './editor.js'
import { treeTop } from './explorer-layout.js'
import * as draftStore from '../drafts/store.js'
import { LIST_ROWS, placeDrafts, startIndex, shortAge, firstLine, draftLocation, editableBody } from './drafts-view.js'

/**
 * `Key label  ·  Key label` from the registry, so a rebound key shows as bound.
 * @param {(string|[string, string])[]} entries action ids, or [id, label]
 */
const hints = (entries) => hintItems(entries).map(h => `${h.key} ${h.label}`).join('  ·  ')

const STATE_TAG = { outdated: 'outdated', unplaced: 'no patch', loading: 'loading' }

/**
 * @param {object} props
 * @param {object[]} props.drafts drafts of this PR, oldest first
 * @param {object[]} props.rows diff rows
 * @param {object[]} props.files diff files
 * @param {boolean} props.listComplete whether the file list is complete
 * @param {object} [props.cursorRow] diff row under the cursor: its draft is selected first
 * @param {string} props.host
 * @param {string} props.repo
 * @param {number} props.prNumber
 * @param {(fn: (prev: object[]) => object[]) => void} props.onDraftsChange apply a change to the shared list
 * @param {(target: { index?: number, path: string, line: number, side: string }) => void} props.onJump
 * @param {() => void} props.onClose
 */
export function DraftsSheet({ drafts, rows, files, listComplete, cursorRow, host, repo, prNumber, onDraftsChange, onJump, onClose }) {
  const { t } = useTheme()
  useKeyScope('overlay')
  const [cursor, setCursor] = useState(() => startIndex(drafts, cursorRow))
  const [top, setTop] = useState(0)
  const [mode, setMode] = useState('list') // 'list' | 'edit' | 'confirm'
  const [edit, setEdit] = useState(null) // { id, body, original }
  const [discarding, setDiscarding] = useState(false) // Esc on a changed edit asks first
  const [status, setStatus] = useState(null) // { text, bad }
  const busy = useRef(false)

  const placed = useMemo(() => placeDrafts(drafts, { rows, files, listComplete }), [drafts, rows, files, listComplete])
  const total = placed.length
  const at = Math.max(0, Math.min(cursor, total - 1))
  const first = treeTop(at, top, LIST_ROWS, total)
  const current = placed[at]

  // A draft removed under the cursor (here or elsewhere) must not leave it past the end.
  useEffect(() => { if (cursor !== at) setCursor(at) }, [cursor, at])

  const move = (to) => {
    const n = Math.max(0, Math.min(total - 1, to))
    setCursor(n)
    setTop(treeTop(n, top, LIST_ROWS, total))
  }
  const say = (text, bad = false) => setStatus({ text, bad })

  const save = () => {
    const body = edit.body // exactly as typed: saving must never rewrite the user's text
    if (!body.trim()) { say('A draft needs text. Esc discards the edit, Ctrl+X in the list deletes the draft.', true); return }
    if (busy.current) return
    busy.current = true
    draftStore.update(host, repo, prNumber, edit.id, { body })
      .then(r => {
        if (!r.draft) { say('This draft no longer exists in the store; your text is kept, Esc leaves.', true); return }
        onDraftsChange(prev => prev.map(d => (d.id === r.draft.id ? r.draft : d)))
        setMode('list')
        setEdit(null)
        say(r.warning ? sanitize(r.warning) : 'Draft updated')
      })
      .catch(err => say(`Draft not saved, your text is kept: ${sanitize(err.message)}`, true))
      .finally(() => { busy.current = false })
  }

  const remove = () => {
    const id = current.draft.id
    if (busy.current) return
    busy.current = true
    draftStore.remove(host, repo, prNumber, id)
      .then(r => {
        onDraftsChange(prev => prev.filter(d => d.id !== id))
        setMode('list')
        say(r.warning ? sanitize(r.warning) : 'Draft deleted')
      })
      .catch(err => { setMode('list'); say(`Draft not deleted: ${sanitize(err.message)}`, true) })
      .finally(() => { busy.current = false })
  }

  const jump = () => {
    const { draft, state, index } = current
    const there = { index, path: draft.path, line: draft.line, side: draft.side }
    if (state === 'ok') { onJump(there); return }
    if (state === 'outdated') { say(`Cannot jump: ${draftLocation(draft)} is no longer in this diff. You can still edit (e) or delete (Ctrl+X) it.`, true); return }
    if (!files.some(f => f.filename === draft.path)) { say('The file list is still loading; try again in a moment.', true); return }
    onJump(there) // file listed, patch not placed yet: go to the file
  }

  const resolve = useActionResolver(['list']) // chords (gg) need the shared tracker
  useInput((input, key) => {
    const id = resolve(input, key)
    if (mode === 'edit') {
      if (discarding) {
        if (matchesAction('dialog.yes', input, key)) { setDiscarding(false); setMode('list'); setEdit(null) }
        else if (matchesAction('dialog.no', input, key)) setDiscarding(false)
        return
      }
      if (key.escape) {
        if (edit.body !== edit.original) setDiscarding(true)
        else { setMode('list'); setEdit(null) }
        return
      }
      if (matchesAction('dialog.submit', input, key)) { save(); return }
      if (matchesAction('dialog.editor', input, key)) { setEdit(e => ({ ...e, body: openEditorSync(e.body) })); return }
      return
    }
    if (mode === 'confirm') {
      if (matchesAction('dialog.yes', input, key)) remove()
      else if (matchesAction('dialog.no', input, key)) setMode('list')
      return
    }
    if (matchesAction('app.back', input, key)) { onClose(); return }
    if (!total) return
    if (id === 'cursor.down') move(at + 1)
    else if (id === 'cursor.up') move(at - 1)
    else if (id === 'cursor.top') move(0)
    else if (id === 'cursor.bottom') move(total - 1)
    else if (matchesAction('dialog.confirm', input, key)) jump()
    else if (matchesAction('diff.edit-comment', input, key)) { setStatus(null); setDiscarding(false); const body = editableBody(current.draft.body); setEdit({ id: current.draft.id, body, original: body }); setMode('edit') }
    else if (matchesAction('diff.delete-comment', input, key)) { setStatus(null); setMode('confirm') }
  })

  const title = (
    <Text wrap="truncate">
      <Text color={t.ci.pending} bold>Drafts</Text>
      <Text color={t.ui.dim}>{total ? `  ${at + 1}/${total}` : ''}  local, not sent</Text>
    </Text>
  )
  const note = status && <Text color={status.bad ? t.ci.fail : t.ci.pass} wrap="truncate">{sanitizeRaw(status.text)}</Text>

  if (mode === 'edit' && current) {
    return (
      <Box flexDirection="column" borderStyle="round" borderColor={t.ci.pending} paddingX={1} marginX={1}>
        <Text wrap="truncate"><Text color={t.ci.pending} bold>Edit draft</Text><Text color={t.ui.dim}>  {draftLocation(current.draft)}</Text></Text>
        <Box><TextInput value={edit.body} onChange={(v) => setEdit(e => ({ ...e, body: v }))} focus={!discarding} multiline maxLines={COMPOSER_MAX_LINES} /></Box>
        {note}
        {discarding
          ? <Text color={t.ci.pending} bold wrap="truncate">Discard your changes?  {hints([['dialog.yes', 'discard'], ['dialog.no', 'keep editing']])}</Text>
          : <Text color={t.ui.dim} wrap="truncate">Enter new line  ·  {hints([['dialog.submit', 'save'], ['dialog.editor', 'editor']])}  ·  Esc cancel</Text>}
      </Box>
    )
  }

  if (mode === 'confirm' && current) {
    return (
      <Box flexDirection="column" borderStyle="round" borderColor={t.ci.fail} paddingX={1} marginX={1}>
        <Text color={t.ci.fail} bold wrap="truncate">Delete this draft?</Text>
        <Text color={t.ui.dim} wrap="truncate">{draftLocation(current.draft)}  {firstLine(current.draft.body)}</Text>
        <Text color={t.ui.dim} wrap="truncate">{hints([['dialog.yes', 'delete'], ['dialog.no', 'keep']])}</Text>
      </Box>
    )
  }

  return (
    <Box flexDirection="column" paddingX={1}>
      {title}
      {total === 0
        ? <Text color={t.ui.dim} wrap="truncate">No drafts on this PR. Press c on a diff line to add one.</Text>
        : placed.slice(first, first + LIST_ROWS).map((p, i) => {
          const selected = first + i === at
          const age = shortAge(p.draft.updatedAt || p.draft.createdAt)
          const tag = STATE_TAG[p.state]
          return (
            <Text key={p.draft.id} wrap="truncate" color={selected ? t.ui.selected : undefined} bold={selected}>
              {selected ? '> ' : '  '}{draftLocation(p.draft)}{age ? `  ${age}` : ''}  {tag && <Text color={t.ci.pending}>[{tag}] </Text>}{firstLine(p.draft.body)}
            </Text>
          )
        })}
      {note}
      <Text color={t.ui.dim} wrap="truncate">{hints(total ? [['dialog.confirm', 'jump'], ['diff.edit-comment', 'edit'], ['diff.delete-comment', 'delete'], ['app.back', 'back']] : [['app.back', 'back']])}</Text>
    </Box>
  )
}
