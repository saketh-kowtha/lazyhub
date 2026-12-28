// @ts-nocheck
/**
 * features/queue/view.jsx - the review queue (#177), read-only.
 * Mockup: docs/mockups/review-queue-account-wide.md, variant B (status sidebar + list; a chip
 * line instead of the sidebar below 118 columns).
 *
 * Every row says WHY it is in the queue (the attention reason that placed it in its group) and the
 * `why` strip under the list lists every reason with the head commit, CI counts and when the facts
 * were read. There is no score and no safe/unsafe verdict. Nothing here writes to GitHub; approving
 * happens from PR detail (maintainer decision 2026-10-22).
 *
 * START HERE (#177 phase 2, mockup docs/mockups/review-queue-start-here.md): the first group ranks
 * every loaded row by the fixed keys in rank.js, under Needs you / Waiting on others / Stale
 * headings; the strip's `rank` line names every key that placed the focused row. Rows carry compact
 * signal badges (size, CI red, merge conflict, a cached collision-radar result, bot author, draft);
 * a badge with no source data is hidden.
 *
 * EVIDENCE SEAM (#127): `onOpen(item)` receives the full evidence record of the focused row and
 * today the app routes it to the existing PR detail. The read-only evidence view replaces that one
 * callback (app-views.jsx, `onOpenPR` of the queue view) and gets the record without refetching.
 *
 * ROW VIEWS (#177, mockup docs/mockups/review-queue-row-keys-and-signals.md): `onOpenRow(item, view)`
 * opens Review Story (`S`), Why is CI red? (`f`) or Collisions (`K`) for the focused row, each a
 * read-only view; Esc there comes back here with group, row and find filter kept.
 */
import React, { useEffect, useMemo, useState } from 'react'
import { Box, Text, useStdout } from 'ink'
import { useTheme } from '../../theme.js'
import { useKeyScope } from '../../keyscope.js'
import { useActionResolver, useKeymapInput } from '../../config/keymap.js'
import { classifyGhFailure } from '../../executor.js'
import { openUrl } from '../../services/platform.js'
import { displayWidth, truncateEllipsis, sanitize, sanitizePath, shortAge, TextInput } from '../../utils.js'
import { columnWidth, fitCell, fitGap } from '../../ui/row-layout.js'
import { firstActionKey, matchesAction } from '../../config/actions.js'
import { useInput } from '../../hooks/useSafeInput.js'
import { usePaletteBridge } from '../../hooks/usePaletteBridge.js'
import { useCoveredInterval } from '../../shell/covered.js'
import {
  ciCell, countsAreLowerBounds, failureNextStep, fitQueueHeader, freshnessMark, groupQueue, matchesFind, partialSummary, rowWhy,
  truncationSummary, whyLine,
} from './model.js'
import { QUEUE_TTL_MS, useReviewQueue } from './useReviewQueue.js'
import { chooseScope, currentScope, loadScopes, nextScope, resetQueueScope } from './scope.js'
import { STALE_DAYS_DEFAULT, SECTIONS, badgesFor, fitBadges, rankLine, rankOrderText, rankQueue, sizeOf } from './rank.js'
import { ReviewEstimate } from '../prs/ReviewEstimate.jsx'
import { cachedCollisions } from './signals.js'
import { loadConfig as loadTomlConfig } from '../../config/loader.js'
import { logSwallowed } from '../../contain.js'

/** Width from which the status sidebar is drawn; below it the groups are one chip line. */
export const SIDEBAR_MIN_COLS = 118
const SIDEBAR_WIDTH = 28
const HEADER_TITLE = 'Review queue'
/** Columns between the header's scope text and its freshness cell. */
const HEADER_GAP = 2
/** Width of the "why  " / "rank " labels on the strip; the strip is rank(1) + signals(1) + why(2). */
const WHY_PREFIX = 5
/** The ranked group: every loaded row, in the order of rank.js. */
export const START_GROUP = Object.freeze({ id: 'start', glyph: '◆', label: 'Start here', chip: 'Start', tone: 'muted' })

/** `[queue].stale_days` from the config, or the default. */
function configuredStaleDays() {
  try {
    const v = /** @type {any} */ (loadTomlConfig()).queue?.stale_days
    return Number.isInteger(v) && v > 0 ? v : STALE_DAYS_DEFAULT
  } catch (error) {
    logSwallowed('queue.stale_days', error)
    return STALE_DAYS_DEFAULT
  }
}

// The cursor and group survive opening a PR and coming back (#177 acceptance: return with the
// cursor intact). The row is remembered by PR identity so a refresh that reorders keeps it.
/** @type {{group: string|null, key: string|null}} */
let selectionMemory = { group: null, key: null }
// The kept find query (`/`) survives the same round trip as the cursor (#177: filter intact).
let findMemory = ''

/** Forget the remembered group, row and find query (tests). */
export function resetQueueSelection() { selectionMemory = { group: null, key: null }; findMemory = ''; resetQueueScope() }

/** Longest find query kept; a query is a few words, never a paste of a body. */
const FIND_MAX = 80

/** Group count, with "+" when a search has more pages than are loaded (a lower bound, D16). */
const countText = (n, lowerBound) => `${n}${lowerBound ? '+' : ''}`

const keyOf = item => `${item.identity.repo}#${item.identity.number}`

function useTones() {
  const { t } = useTheme()
  return {
    warning: t.ci.pending, fail: t.ci.fail, error: t.review?.changes || t.ci.fail, pass: t.ci.pass,
    muted: t.ui.muted, pending: t.ci.pending,
  }
}

function Chips({ groups, current, lowerBound }) {
  const { t } = useTheme()
  const tones = useTones()
  return (
    <Box height={1} overflow="hidden">
      <Text wrap="truncate">
        {groups.map(g => (
          <Text key={g.id} color={g.id === current ? t.ui.selected : tones[g.tone]} bold={g.id === current}>
            {g.id === current ? '[' : ' '}{g.glyph} {g.chip} {countText(g.items.length, lowerBound)}{g.id === current ? ']' : ' '}{' '}
          </Text>
        ))}
      </Text>
    </Box>
  )
}

function StatusSidebar({ groups, current, height, lowerBound, loaded, filtered }) {
  const { t } = useTheme()
  const tones = useTones()
  const count = g => countText(g.items.length, lowerBound).padStart(lowerBound ? 4 : 3)
  const shown = groups.filter(g => g.id !== START_GROUP.id).reduce((n, g) => n + g.items.length, 0)
  return (
    <Box flexDirection="column" width={SIDEBAR_WIDTH} flexShrink={0} height={height} overflow="hidden">
      {groups.filter(g => g.id === START_GROUP.id).map(g => (
        <Box key={g.id} height={1}>
          <Text color={g.id === current ? t.ui.selected : t.ui.muted} bold={g.id === current} wrap="truncate">
            {g.id === current ? '▶' : ' '} {g.glyph} {fitCell(g.label, 19)}{count(g)}
          </Text>
        </Box>
      ))}
      <Text color={t.ui.dim}>STATUS</Text>
      {groups.filter(g => g.id !== START_GROUP.id).map(g => (
        <Box key={g.id} height={1}>
          <Text color={g.id === current ? t.ui.selected : tones[g.tone]} bold={g.id === current} wrap="truncate">
            {g.id === current ? '▶' : ' '} {g.glyph} {fitCell(g.label, 19)}{count(g)}
          </Text>
        </Box>
      ))}
      <Text color={t.ui.dim}>{' '}</Text>
      <Text color={t.ui.dim} wrap="truncate">{filtered ? `  ${shown} of ${loaded} loaded match` : `  total ${shown} loaded${lowerBound ? ', more exist' : ''}`}</Text>
    </Box>
  )
}

/**
 * Size label plus signal badges for one row, fitted to `width` (least important dropped first, as "+N").
 * The CI badge is left out where the CI column is drawn.
 */
function BadgeCell({ item, width, withCi }) {
  const tones = useTones()
  const badges = badgesFor(item, { collisions: cachedCollisions(item) }).filter(b => withCi || b.id !== 'ci')
  const size = sizeOf(item).label
  const { shown, dropped } = fitBadges(size, badges, width, displayWidth)
  const used = displayWidth([size, ...shown.map(b => b.text), ...(dropped ? [`+${dropped}`] : [])].join(' '))
  return (
    <Text>
      <Text color={tones.muted}>{size}</Text>
      {shown.map(b => <Text key={b.id} color={tones[b.tone]}>{` ${sanitize(b.text)}`}</Text>)}
      {dropped > 0 && <Text color={tones.muted}>{` +${dropped}`}</Text>}
      {' '.repeat(Math.max(0, width - used))}
    </Text>
  )
}

/** Title columns kept before the badge cell shrinks to the size label. */
const MIN_TITLE = 14

/**
 * The find box (`/`): the shared TextInput, so it claims the `input` scope itself (#689) and
 * Ctrl+A is start of line in it (#485, decided 2026-12-27). It owns Enter (keep the filter) and
 * Esc (clear it); the queue's own handler yields while it is open (R9 #487).
 */
function FindBox({ draft, onChange, onAccept, onCancel, matchNote }) {
  const { t } = useTheme()
  useInput((input, key) => { if (matchesAction('dialog.cancel', input, key)) onCancel() })
  return (
    <Box height={1} overflow="hidden">
      <Box flexShrink={0}><Text color={t.ui.selected} bold>/ </Text></Box>
      <Box flexShrink={0}><TextInput value={draft} onChange={onChange} focus={true} onEnter={onAccept} /></Box>
      <Box flexShrink={1} overflow="hidden">
        <Text color={t.ui.dim} wrap="truncate">{`  ${matchNote} · ${firstActionKey('dialog.confirm', 'Enter')} keeps · ${firstActionKey('dialog.cancel', 'Esc')} clears`}</Text>
      </Box>
    </Box>
  )
}

function Rows({ lines, cursor, offset, rows, width, wide }) {
  const { t } = useTheme()
  const tones = useTones()
  const items = lines.filter(l => l.kind === 'item').map(l => l.item)
  // marker(2) + ref + gap + title + gap + [ci(7) + gap] + badges + gap + why + gap + age(4)
  const refOf = item => (wide ? sanitizePath(item.identity.repo) : sanitizePath(item.identity.repo).split('/').pop()) + `#${item.identity.number}`
  const refWidth = Math.min(wide ? 26 : 18, Math.max(10, ...items.map(i => refOf(i).length)))
  const whyWidth = wide ? Math.min(40, Math.floor(width * 0.26)) : Math.min(26, Math.floor(width * 0.34))
  // Sized from the CI texts on screen, gap included: "✗ 47/128" and "✓ 1000/1000" never touch the size cell (#752).
  const ciWidth = wide ? columnWidth(lines.slice(offset, offset + rows).flatMap(l => (l.kind === 'item' ? [ciCell(l.item).text] : [])), { min: 8, max: 14 }) : 0
  // Size plus one badge and a "+N" fit; the strip's sig line lists them all. The title outranks the
  // badges (secondary metadata goes first, DESIGN_REFERENCES): when it would get too narrow the
  // cell keeps only the size.
  const fixed = 2 + refWidth + 1 + 1 + ciWidth + 1 + whyWidth + 1 + 4
  const badgeWidth = width - fixed - (wide ? 9 : 8) >= MIN_TITLE ? (wide ? 9 : 8) : 2
  const titleWidth = Math.max(8, width - fixed - badgeWidth)
  return (
    <Box flexDirection="column">
      {lines.slice(offset, offset + rows).map((line, i) => {
        if (line.kind === 'header') {
          return (
            <Box key={`h:${line.id}`} height={1} overflow="hidden">
              <Text color={t.ui.dim} bold wrap="truncate">{`  ${line.label.toUpperCase()} ${line.count}${line.note ? `  ${line.note}` : ''}`}</Text>
            </Box>
          )
        }
        const item = line.item
        const selected = offset + i === cursor
        const ci = ciCell(item)
        return (
          <Box key={keyOf(item)} flexDirection="column" height={item.estimate ? 2 : 1} overflow="hidden">
            <Text wrap="truncate">
              <Text color={t.ui.selected} bold>{selected ? '▶ ' : '  '}</Text>
              <Text color={t.ui.dim}>{fitCell(refOf(item), refWidth)} </Text>
              <Text color={selected ? t.ui.selected : undefined} bold={selected}>{fitCell(sanitize(item.untrusted?.title || ''), titleWidth)} </Text>
              {wide && <Text color={tones[ci.tone]}>{fitGap(ci.text, ciWidth)}</Text>}
              <BadgeCell item={item} width={badgeWidth} withCi={!wide} />
              <Text> </Text>
              <Text color={t.ui.muted}>{fitCell(sanitize(rowWhy(item)), whyWidth)} </Text>
              <Text color={t.ui.dim}>{fitCell(shortAge(item.facts?.updated_at?.value === 'unknown' ? null : item.facts?.updated_at?.value), 4)}</Text>
            </Text>
            {item.estimate && (
              <Box paddingLeft={2}>
                <ReviewEstimate repo={item.identity.repo} number={item.identity.number} head={item.context.head.value}
                  total={item.facts.diff.value?.changed_files} estimate={item.estimate}
                  width={width - 2} active={selected} />
              </Box>
            )}
          </Box>
        )
      })}
    </Box>
  )
}

/**
 * The queue for one scope. The scope (this repo, account, an org or a repository set, #177) picks
 * the search filter; it is held here so opening a PR and coming back keeps it, and the screen
 * below is keyed by it so each scope has its own rows, loading state and freshness.
 * @param {object} props
 * @param {(item: object) => void} props.onOpen the evidence seam: receives the focused row's evidence record
 * @param {number} [props.innerWidth] columns inside the pane border
 * @param {number} [props.listHeight] rows available to the pane
 * @param {object} [props.queueOptions] passed to useReviewQueue (tests)
 * @param {import('./scope.js').QueueScope[]} [props.scopes] replaces the scopes built from the launch repo and config (tests)
 * @param {number} [props.staleDays] replaces `[queue].stale_days` (tests)
 */
export function ReviewQueue({ scopes: given, staleDays: givenStale, ...rest }) {
  const scopes = useMemo(() => given || loadScopes(), [given])
  const staleDays = useMemo(() => givenStale || configuredStaleDays(), [givenStale])
  const [scopeId, setScopeId] = useState(() => currentScope(scopes).id)
  const scope = scopes.find(s => s.id === scopeId) || currentScope(scopes)
  const cycle = () => {
    const next = nextScope(scopes, scope.id)
    chooseScope(next)
    setScopeId(next.id)
  }
  return <QueueScreen key={scope.id} {...rest} scope={scope} scopes={scopes} staleDays={staleDays} onCycleScope={cycle} />
}

/**
 * The scope row: what is shown, that it is read-only, and what the scope key shows next. It must
 * fit one line: the scope name and "read-only" always stay; when the width runs out the
 * explanation goes first, then the "s: next" hint (the footer has it), and only then the scope
 * name is cut. Same least-important-first rule as the row layout (R10, #488).
 */
export function scopeLine(scope, scopes, width = Infinity) {
  const name = scope.kind === 'account' ? 'scope: account' : `scope: ${scope.label}`
  const why = scope.kind === 'account' ? 'review requests and PRs you opened' : `(${scope.note})`
  const hint = scopes.length === 1 ? 'no org or set in [queue] config' : `s: ${nextScope(scopes, scope.id).label}`
  const build = (/** @type {string[]} */ ...parts) => parts.filter(Boolean).join(' · ')
  const joinWhy = scope.kind === 'account' ? [name, why] : [`${name} ${why}`]
  for (const candidate of [build(...joinWhy, 'read-only', hint), build(name, 'read-only', hint), build(name, 'read-only')]) {
    if (displayWidth(sanitize(candidate)) <= width) return candidate
  }
  // Even the bare form does not fit: cut the scope name, never "read-only".
  return `${truncateEllipsis(sanitize(name), Math.max(8, width - displayWidth(' · read-only')))} · read-only`
}

/** Every signal of a row in words, size first; the row shows the short forms. */
export function signalLine(item) {
  const badges = badgesFor(item, { collisions: cachedCollisions(item) })
  return [sizeOf(item).words, ...badges.map(b => b.words)].join(' · ')
}

/**
 * The list lines of one group: the Start here group gets a heading per section (with its count);
 * other groups are their rows. Returns the lines and, per row key, the line it is on.
 */
function groupLines(group, ranked, staleDays) {
  if (group.id !== START_GROUP.id) return group.items.map(item => ({ kind: 'item', item }))
  const lines = []
  for (const section of SECTIONS) {
    const inSection = ranked.filter(r => r.section === section.id)
    if (inSection.length === 0) continue
    lines.push({ kind: 'header', id: section.id, label: section.label, count: inSection.length, note: section.id === 'stale' ? `no update in more than ${staleDays}d` : '' })
    for (const r of inSection) lines.push({ kind: 'item', item: r.item })
  }
  return lines
}

/**
 * CI is red, or not known, on a row: the why-red view can explain it. Known green (or no CI) is not.
 * @param {any} item evidence record
 * @returns {boolean}
 */
export function mayBeRed(item) {
  const { tone, text } = ciCell(item)
  return tone === 'fail' || text === '? n/a'
}

function QueueScreen({ onOpen, onOpenRow, onPaneState, innerWidth, listHeight, queueOptions, scope, scopes, staleDays = STALE_DAYS_DEFAULT, onCycleScope }) {
  const { t } = useTheme()
  const { stdout } = useStdout()
  useKeyScope('pane')
  const cols = innerWidth || (stdout?.columns || 80) - 2
  const wide = cols >= SIDEBAR_MIN_COLS
  const queue = useReviewQueue({ ...queueOptions, scope })
  const resolve = useActionResolver('queue-list')

  // Find (`/`): `finding` while the box is open (live filter on `draft`); `query` is the kept filter.
  // The box (a TextInput) owns the keyboard while open; a kept filter claims the view scope so
  // Esc/q clears it before they leave the queue.
  const [query, setQuery] = useState(() => findMemory)
  const [finding, setFinding] = useState(false)
  const [draft, setDraft] = useState('')
  const keepQuery = q => { findMemory = q; setQuery(q) }
  useKeyScope('view', !finding && query !== '')
  const active = (finding ? draft : query).trim()

  // The age in the header ticks while the queue is on screen (paused when covered or idle).
  const [, setTick] = useState(0)
  useCoveredInterval(() => setTick(n => n + 1), 15_000, 'queue.age')

  // Ages are counted from when the rows were read, so the order holds still between refreshes.
  const rankedAt = queue.fetchedAtMs || 0
  const ranked = useMemo(() => rankQueue(queue.items, { now: rankedAt || Date.now(), staleDays }), [queue.items, rankedAt, staleDays])
  const rankByKey = useMemo(() => new Map(ranked.map(r => [keyOf(r.item), r])), [ranked])
  // A filter only hides rows: the rank line keeps each row's place in the whole queue.
  const shownItems = useMemo(() => (active ? queue.items.filter(i => matchesFind(i, active)) : queue.items), [queue.items, active])
  const shownRanked = useMemo(() => {
    if (!active) return ranked
    const shown = new Set(shownItems)
    return ranked.filter(r => shown.has(r.item))
  }, [ranked, shownItems, active])
  const groups = useMemo(() => [{ ...START_GROUP, items: shownRanked.map(r => r.item) }, ...groupQueue(shownItems)], [shownRanked, shownItems])
  const [selection, setSelection] = useState(() => selectionMemory)
  const remember = next => { selectionMemory = next; setSelection(next) }

  // Until the user picks a group, show the first one with rows (the order is the precedence).
  const firstFilled = groups.find(g => g.items.length > 0) || groups[0]
  const group = groups.find(g => g.id === selection.group) || firstFilled
  const items = group.items
  const found = selection.key ? items.findIndex(i => keyOf(i) === selection.key) : -1
  const idx = items.length === 0 ? 0 : Math.max(0, found)
  const focused = items[idx] || null
  const lines = useMemo(() => groupLines(group, shownRanked, staleDays), [group, shownRanked, staleDays])
  const cursor = focused ? lines.findIndex(l => l.kind === 'item' && l.item === focused) : 0

  // Pin the row under the cursor by identity once it is drawn, so a page or refresh that ranks rows
  // above it does not move the cursor to another PR.
  const focusedKey = focused ? keyOf(focused) : null
  useEffect(() => {
    if (focusedKey && selection.key !== focusedKey && found < 0) remember({ group: group.id, key: focusedKey })
  }, [focusedKey]) // eslint-disable-line react-hooks/exhaustive-deps

  // The palette opens the focused row and refreshes like Enter and `r` (#709). The queue is
  // read-only, so it offers no row item: nothing that writes to a PR is listed here.
  usePaletteBridge(onPaneState, 'queue', {
    open: () => { if (focused && onOpen) { remember({ group: group.id, key: keyOf(focused) }); onOpen(focused) } },
    refresh: () => queue.refresh(),
  })

  // The footer and ? help offer `f` only when the focused row may be red (WHEN in ui/actions.js).
  const redRow = focused ? mayBeRed(focused) : false
  useEffect(() => { onPaneState?.({ actionCtx: { hasFailingChecks: redRow } }) }, [redRow, onPaneState])
  const [rowNote, setRowNote] = useState('')
  useEffect(() => { setRowNote('') }, [focusedKey])
  const openRow = view => {
    if (!focused || !onOpenRow) return
    if (view === 'why-red' && !redRow) { setRowNote(`CI is not red on ${sanitizePath(focused.identity.repo)}#${focused.identity.number}: nothing for why-red to explain`); return }
    remember({ group: group.id, key: keyOf(focused) })
    onOpenRow(focused, view)
  }

  const move = delta => {
    if (items.length === 0) return
    const next = Math.max(0, Math.min(items.length - 1, idx + delta))
    remember({ group: group.id, key: keyOf(items[next]) })
  }
  const moveGroup = delta => {
    const at = groups.findIndex(g => g.id === group.id)
    const next = groups[(at + delta + groups.length) % groups.length]
    remember({ group: next.id, key: next.items[0] ? keyOf(next.items[0]) : null })
  }

  // Enter in the find box keeps the filter. When the current group has no match, the cursor goes to
  // the first match in Start here (every loaded row), so the found PR is the cursor row.
  const acceptFind = () => {
    const q = draft.trim()
    setFinding(false)
    keepQuery(q)
    if (q && items.length === 0 && groups[0].items.length > 0) remember({ group: START_GROUP.id, key: keyOf(groups[0].items[0]) })
  }

  const cancelFind = () => { setFinding(false); setDraft(''); keepQuery('') }

  // yieldToModal: while the find box (or a dialog or overlay) owns the keys this handler stays silent.
  useKeymapInput((input, key) => {
    // A kept filter is one level: Esc / q clear it before they leave the queue.
    if (query && matchesAction('app.back', input, key)) { keepQuery(''); return }
    const action = resolve(input, key)
    switch (action) {
      case 'list.search': setDraft(query); setFinding(true); return
      case 'cursor.down': move(1); return
      case 'cursor.up': move(-1); return
      case 'cursor.top': if (items.length) remember({ group: group.id, key: keyOf(items[0]) }); return
      case 'cursor.bottom': if (items.length) remember({ group: group.id, key: keyOf(items[items.length - 1]) }); return
      case 'queue.next-group': moveGroup(1); return
      case 'queue.prev-group': moveGroup(-1); return
      case 'queue.scope': onCycleScope(); return
      case 'list.refresh': queue.refresh(); return
      case 'queue.more': queue.loadMore(); return
      case 'queue.open': if (focused && onOpen) { remember({ group: group.id, key: keyOf(focused) }); onOpen(focused) } return
      case 'queue.browser': if (focused?.identity?.url) openUrl(focused.identity.url); return
      case 'queue.story': openRow('story'); return
      case 'pr.why-red': openRow('why-red'); return
      case 'pr.collisions': openRow('collisions'); return
      default:
    }
  }, { yieldToModal: true })

  // Chrome: title(1) + scope(1) + [chips(1)] + notes(1) + strip (rule + rank + signals + 2 why lines)
  const chrome = 8 + (wide ? 0 : 1)
  const rows = Math.max(3, (listHeight || 20) - chrome)
  // Window whole PRs, keeping each estimate with its title. Section headings cost only one line.
  const visible = focused?.estimate ? Math.floor(rows / 2) : rows
  const offset = Math.max(0, Math.min(cursor - Math.floor(visible / 2), lines.length - visible))
  const meta = queue.meta
  const rate = meta?.rate_limit
  // The queue's own rate-limit reading gives the classifier GitHub's reset time; nothing is fetched for it.
  const resetSec = typeof rate?.reset_at === 'string' ? Date.parse(rate.reset_at) / 1000 : NaN
  const failure = queue.error
    ? classifyGhFailure(queue.error, { cached: queue.items.length > 0, ...(Number.isFinite(resetSec) ? { rateLimit: { graphql: { reset: resetSec } } } : {}) })
    : null
  const now = Date.now()
  const notes = truncationSummary(queue.truncation)
  const partial = partialSummary(meta?.partial)
  const lowerBound = countsAreLowerBounds(queue.truncation)
  const hasRows = queue.items.length > 0
  const fresh = freshnessMark({ loading: queue.loading || queue.loadingMore, failure, hasRows, fetchedAtMs: queue.fetchedAtMs, now, ttlMs: QUEUE_TTL_MS, partial: Boolean(partial) })
  // No reading yet: still loading, or the first read failed (then it is not loading any more).
  const headerScope = `  ${meta ? `${scope.kind === 'account' ? `account @${sanitizePath(String(meta.account))}` : sanitize(scope.label)} · ${sanitize(meta.host)}` : failure && !queue.loading ? 'not read' : 'loading'}`
  // The scope text gives way to the freshness cell, with a gap, at every width (#201).
  const header = fitQueueHeader({ title: HEADER_TITLE, scope: headerScope, fresh, width: cols, gap: HEADER_GAP })
  const shownQuery = sanitize(active)
  // Next step when the read is incomplete: + only when there is a next page to load.
  const incomplete = partial || notes ? (queue.hasMore ? '+ loads more' : 'r retries') : null

  // The notes line: find box, a failed refresh, a partial or incomplete read, the find result, the
  // rate-limit warning, the position. Each problem names its next step.
  let note = ''
  let warn = false
  if (rowNote) {
    note = rowNote
  } else if (failure && hasRows) {
    note = `⚠ refresh failed: ${failure.cause} ${failureNextStep(failure)}`
    warn = true
  } else if (query) {
    const tail = partial ? [`⚠ ${partial}`, incomplete] : notes ? [`not all loaded, ${incomplete}`] : []
    note = [`find "${shownQuery}": ${shownItems.length} of ${queue.items.length} loaded match`, ...tail, 'Esc clears'].join(' · ')
    warn = Boolean(partial || notes)
  } else if (partial || notes) {
    note = `⚠ ${partial || notes} · ${incomplete}`
    warn = true
  } else if (rate?.low === true) {
    note = '⚠ GitHub rate limit is nearly used up; refresh is slower to recover.'
    warn = true
  } else if (items.length > 0) {
    note = `${idx + 1} of ${items.length} in ${group.label}`
  }

  let body
  if (queue.loading && queue.items.length === 0) {
    body = <Text color={t.ui.dim}>Loading the review queue…</Text>
  } else if (failure && queue.items.length === 0) {
    body = <Text color={t.ci.fail}>{`✗ ${failure.cause}`}{failure.fix ? `  Fix: ${failure.fix}` : ''}</Text>
  } else if (queue.items.length === 0) {
    body = (
      <Box flexDirection="column">
        <Text>Nothing needs your attention here.</Text>
        <Text color={t.ui.muted}>{`No open pull request requests your review or was opened by you ${scope.kind === 'account' ? 'on' : `in ${sanitize(scope.label)} on`} ${sanitize(meta?.host || 'this host')}.`}</Text>
        <Text color={t.ui.muted}>{scopes.length > 1 ? `s changes the scope (next: ${sanitize(nextScope(scopes, scope.id).label)}); r checks again.` : 'Review requests from other repositories appear here as GitHub reports them; press r to check again.'}</Text>
      </Box>
    )
  } else if (active && shownItems.length === 0) {
    body = <Text color={t.ui.muted}>{`No loaded pull request matches "${shownQuery}". ${queue.hasMore ? '+ loads more to look further; ' : ''}Esc clears.`}</Text>
  } else if (items.length === 0) {
    body = <Text color={t.ui.muted}>{active
      ? `No match for "${shownQuery}" in "${group.label}". ] and [ switch group.`
      : `Nothing in "${group.label}" among the ${queue.items.length} loaded. ] and [ switch group.`}</Text>
  } else {
    body = <Rows lines={lines} cursor={cursor} offset={offset} rows={visible} width={wide ? cols - SIDEBAR_WIDTH - 1 : cols} wide={wide} />
  }

  return (
    <Box flexDirection="column" flexGrow={1} paddingX={1} overflow="hidden">
      <Box height={1} overflow="hidden">
        <Box flexGrow={1} flexShrink={1} overflow="hidden">
          <Text wrap="truncate">
            <Text color={t.ui.selected} bold>{HEADER_TITLE}</Text>
            <Text color={t.ui.dim}>{header.scope}</Text>
          </Text>
        </Box>
        {/* Never shrunk, always after a gap: if the row is narrower than measured, the scope text gives way. */}
        {header.fresh && <Box flexShrink={0} marginLeft={HEADER_GAP}><Text color={failure && hasRows ? t.ci.pending : t.ui.dim}>{header.fresh}</Text></Box>}
      </Box>
      <Box height={1} overflow="hidden">
        <Text color={t.ui.dim} wrap="truncate">{sanitize(scopeLine(scope, scopes, cols - 2))}</Text>
      </Box>
      {!wide && <Chips groups={groups} current={group.id} lowerBound={lowerBound} />}
      <Box flexDirection="row" flexGrow={1} height={rows} overflow="hidden">
        {wide && <StatusSidebar groups={groups} current={group.id} height={rows} lowerBound={lowerBound} loaded={queue.items.length} filtered={Boolean(active)} />}
        <Box flexDirection="column" flexGrow={1} overflow="hidden">{body}</Box>
      </Box>
      <Box height={1} overflow="hidden">
        {finding
          ? <FindBox draft={draft} onChange={v => setDraft(v.slice(0, FIND_MAX))} onAccept={acceptFind} onCancel={cancelFind} matchNote={`${shownItems.length} of ${queue.items.length} loaded match`} />
          : <Text wrap="truncate" color={warn ? t.ci.pending : t.ui.dim}>{note}</Text>}
      </Box>
      <Box height={5} flexDirection="column" overflow="hidden" borderStyle="single" borderColor={t.ui.border} borderLeft={false} borderRight={false} borderBottom={false}>
        <Box height={1} overflow="hidden">
          <Text color={t.ui.muted} wrap="truncate">
            <Text color={t.ui.dim}>rank </Text>{focused && rankByKey.get(focusedKey) ? sanitize(rankLine(rankByKey.get(focusedKey), ranked.length, cols - 2 - WHY_PREFIX, displayWidth)) : rankOrderText(staleDays)}
          </Text>
        </Box>
        <Box height={1} overflow="hidden">
          <Text color={t.ui.muted} wrap="truncate">
            <Text color={t.ui.dim}>sig  </Text>{focused ? sanitize(signalLine(focused)) : ''}
          </Text>
        </Box>
        <Box height={2} overflow="hidden">
          <Text color={t.ui.muted} wrap="wrap">
            <Text color={t.ui.dim}>why  </Text>{focused ? sanitize(whyLine(focused, now, 2 * (cols - 2) - WHY_PREFIX - 4)) : 'select a row to see why it is here'}
          </Text>
        </Box>
      </Box>
    </Box>
  )
}
