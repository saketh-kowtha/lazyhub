/** PR rows, expanded metadata and popover content; shared display summaries stay here. */
import React, { memo } from 'react'
import { Box, Text } from 'ink'
import { effectiveHintKey, getActionConfig } from '../../config/actions.js'
import { ListRow, MARK_GLYPH } from '../../ui/ListRow.jsx'
import { sanitize, shortAge, truncateToWidth, formatLogin, padEndWidth, padStartWidth } from '../../utils.js'
import { columnWidth, fitCell, fitGap } from '../../ui/row-layout.js'

// ─── Badges ───────────────────────────────────────────────────────────────────
// Colour budget (#566): the state is the glyph (● open, ◐ draft, ⟳ auto-merge, ◆ merged, ○ closed,
// ▲ conflict) and the focused row takes the one accent. Red and yellow are kept for what needs
// attention: failing or pending CI, changes requested, a merge conflict.

function PRStateBadge({ pr, t, isSelected }) {
  const conflicting = pr.state === 'OPEN' && pr.mergeable === 'CONFLICTING'
  const quiet = isSelected ? t.ui.selected : t.ui.muted
  if (conflicting)  return <Text color={t.pr.conflict || t.ci.pending} bold>▲</Text>
  if (pr.isDraft)   return <Text color={quiet}>◐</Text>
  switch (pr.state) {
    case 'OPEN':
      if (pr.autoMergeRequest) return <Text color={isSelected ? t.ui.selected : undefined}>⟳</Text>
      return <Text color={isSelected ? t.ui.selected : undefined}>●</Text>
    case 'MERGED': return <Text color={quiet}>◆</Text>
    case 'CLOSED': return <Text color={quiet}>○</Text>
    default:       return <Text color={quiet}>●</Text>
  }
}

/**
 * The row's CI summary as plain text plus its look, or null when the PR reports no checks.
 * @param {any} pr list PR
 * @returns {{text: string, tone: 'fail'|'pending'|'pass', bold?: boolean}|null} summary
 */
export function ciSummaryOf(pr) {
  const checks = pr.statusCheckRollup
  let total; let failing; let pending
  const partial = !(checks && checks.length > 0) && pr.checkSummary?.partial === true
  if (checks && checks.length > 0) {
    total   = checks.length
    const states = checks.map(c => c.state || c.conclusion || c.status || '')
    failing = states.filter(s => /failure|error/i.test(s)).length
    pending = states.filter(s => /pending|in_progress|queued/i.test(s)).length
  } else if (pr.checkSummary?.total > 0) {
    // List rows carry only counters; the full check list loads for the focused row.
    ({ total, failing, pending } = pr.checkSummary)
  } else {
    return null
  }
  // `partial`: the host cannot count by state, so only the first checks were read; the counts are lower bounds.
  const more = partial ? '+' : ''
  if (failing > 0) return { text: `✗ ${failing}${more}/${total}`, tone: 'fail', bold: true }
  if (pending > 0) return { text: `● ${pending}${more}/${total}`, tone: 'pending' }
  return { text: `✓${more}`, tone: 'pass' }
}

/** The CI cell: a gap, then the summary cut to the column, so the cell is exactly `width` columns. */
function CIBadge({ pr, t, isSelected, width }) {
  const ci = ciSummaryOf(pr)
  if (!ci) return <Text>{' '.repeat(width)}</Text>
  const color = ci.tone === 'fail' ? t.ci.fail : ci.tone === 'pending' ? t.ci.pending : (isSelected ? t.ui.selected : t.ui.muted)
  return <Text color={color} bold={ci.bold}>{` ${fitCell(ci.text, width - 1)}`}</Text>
}

function ReviewBadge({ pr, t, isSelected }) {
  const rd = pr.reviewDecision
  if (!rd || rd === 'REVIEW_REQUIRED') return <Text>  </Text>
  if (rd === 'APPROVED')          return <Text color={isSelected ? t.ui.selected : t.ui.muted}> ✓</Text>
  if (rd === 'CHANGES_REQUESTED') return <Text color={t.review?.changes  || t.ci.fail} bold> ✗</Text>
  return <Text>  </Text>
}

// The row's other cells: paddingX(2) + cursor(1) + state badge(1) + review(2) + author(13) + age(5) = 24,
// +5 buffer. The number and CI columns are sized from the visible rows (prRowColumns), so a
// 5-digit PR number or a 1000/1000 CI count keeps its gap and the title absorbs the difference.
const PR_ROW_OTHER_COLS = 29
/** Number column: marker(1) + "#" + digits + gap. 4-digit numbers fit the minimum. */
export const PR_NUM_COLS = { min: 7, max: 14 }
/** CI column: gap + "✗ 12/34"-style summary. */
export const PR_CI_COLS = { min: 8, max: 14 }

/**
 * Number and CI column widths for the rows on screen.
 * @param {any[]} prs rows being drawn
 * @returns {{numCol: number, ciCol: number}} columns, gaps included
 */
export function prRowColumns(prs) {
  return {
    numCol: columnWidth(prs.map(pr => ` #${pr.number}`), PR_NUM_COLS),
    ciCol: columnWidth(prs.map(pr => ` ${ciSummaryOf(pr)?.text ?? ''}`), PR_CI_COLS),
  }
}

/**
 * Columns every row keeps before the title.
 * @param {{numCol: number, ciCol: number}} cols from prRowColumns
 * @returns {number} columns for planRow's `fixed`
 */
export function prRowFixedCols({ numCol, ciCol }) { return PR_ROW_OTHER_COLS + numCol + ciCol }

export const PR_ROW_FIXED_COLS = prRowFixedCols({ numCol: PR_NUM_COLS.min, ciCol: PR_CI_COLS.min })

// Expanded rows and popovers use the same CI summary. The compact row badge
// retains its separate status fallback for legacy status-only check payloads.
function summarizeChecks(checks, t, summary) {
  if (!checks.length && summary?.total > 0) {
    const passing = summary.total - summary.failing - summary.pending
    return {
      failing: summary.failing,
      pending: summary.pending,
      passing,
      total: summary.total,
      ciColor: summary.failing ? t.ci.fail : summary.pending ? t.ci.pending : t.ui.muted,
    }
  }
  const failing = checks.filter(check => /failure|error/i.test(check.state || check.conclusion || '')).length
  const pending = checks.filter(check => /pending|in_progress|queued/i.test(check.state || check.conclusion || check.status || '')).length
  return {
    failing,
    pending,
    passing: checks.length - failing - pending,
    total: checks.length,
    ciColor: failing ? t.ci.fail : pending ? t.ci.pending : t.ui.muted,
  }
}

// ─── Expanded detail shown below selected PR ─────────────────────────────────

function PRExpandedDetail({ pr, t }) {
  const checks   = pr.statusCheckRollup || []
  const labels   = (pr.labels || []).slice(0, 5)
  const reviewers = (pr.reviewRequests || []).slice(0, 4)
  const bodyLine = (pr.body || '').trim().split('\n').find(l => l.trim()) || ''

  const { failing, pending, passing, total, ciColor } = summarizeChecks(checks, t, pr.checkSummary)
  const ciParts = []
  if (passing) ciParts.push(`✓ ${passing}`)
  if (pending) ciParts.push(`● ${pending}`)
  if (failing) ciParts.push(`✗ ${failing}`)
  if (total) ciParts.push(`/ ${total}`)

  const branch = [pr.headRefName, pr.baseRefName].filter(Boolean).map(sanitize).join(' → ')

  return (
    <Box flexDirection="column" paddingLeft={4}>
      {branch ? (
        <Text color={t.ui.muted} wrap="truncate">⌥  {branch}</Text>
      ) : null}
      {total > 0 && (
        <Text color={ciColor} wrap="truncate">   {ciParts.join('  ')}</Text>
      )}
      {labels.length > 0 && (
        <Text color={t.ui.selected} wrap="truncate">
          {'◆  ' + labels.map(l => sanitize(l.name)).join('  ·  ')}
        </Text>
      )}
      {reviewers.length > 0 && (
        <Text color={t.ui.muted} wrap="truncate">
          {'◇  ' + reviewers.map(r => '@' + sanitize(r.login || r.name || '')).join('  ')}
        </Text>
      )}
      {bodyLine ? (
        <Text color={t.ui.muted} italic wrap="truncate">
          {"   " + sanitize(bodyLine).slice(0, 120)}
        </Text>
      ) : null}
    </Box>
  )
}

// `maskTitle` blanks the title cell for rows a popover floats over: the popover
// covers only its own width, so the title's tail would otherwise peek out beside it.
export const PRRow = memo(({ pr, isSelected, t, titleWidth, expanded, maskTitle = false, marked = false, numCol = PR_NUM_COLS.min, ciCol = PR_CI_COLS.min }) => {
  // Use display-width-aware helpers so CJK/emoji authors don't break borders
  const rawLogin    = sanitize(pr.author?.login)
  const authorLogin = padEndWidth(formatLogin(rawLogin, 11), 11)
  const ageStr      = padStartWidth(shortAge(pr.updatedAt), 4)
  const tw          = Math.max(8, titleWidth || 20)

  return (
    <Box flexDirection="column">
      <ListRow selected={isSelected}>
        <PRStateBadge pr={pr} t={t} isSelected={isSelected} />
        {/* A row marked with `v` (#314) shows ◆ in the gap before its number; the width does not change. */}
        <Text color={marked || isSelected ? t.ui.selected : t.ui.muted}>{marked ? MARK_GLYPH : ' '}{fitGap('#' + pr.number, numCol - 1)}</Text>
        {/* The width contract (#512, R10): the title is cut and padded to exactly its planned columns. */}
        <Text color={isSelected ? t.ui.selected : undefined} bold={isSelected} italic={pr.isDraft}>
          {fitCell(maskTitle ? '' : sanitize(pr.title), tw)}
        </Text>
        <CIBadge pr={pr} t={t} isSelected={isSelected} width={ciCol} />
        <ReviewBadge pr={pr} t={t} isSelected={isSelected} />
        <Text color={isSelected ? t.ui.selected : t.ui.muted}> @{authorLogin}</Text>
        <Text color={isSelected ? t.ui.selected : t.ui.muted}> {ageStr}</Text>
      </ListRow>
      {expanded && <PRExpandedDetail pr={pr} t={t} />}
    </Box>
  )
})

export { MERGE_OPTIONS, mergeMethodLabel, allowedMergeOptions } from './merge-methods.js'

export function canToggleAutoMergeFromList(pr) {
  return pr?.state === 'OPEN' && !pr?.isDraft
}

/** Merge-picker entry that opens the auto-merge confirm; no commit-message prompt. */
export function autoMergeOption(pr) {
  const disabling = !!pr?.autoMergeRequest
  return {
    value: 'auto-merge',
    label: disabling ? 'Disable auto-merge' : 'Enable auto-merge',
    description: disabling ? 'Stop merging automatically when checks pass' : 'Merge automatically when required checks pass',
    skipPrompt: true,
  }
}

// ─── PR detail popover content ────────────────────────────────────────────────

/** Default popover width in columns; clamped to terminal width at runtime. */
export const POPOVER_WIDTH = 52
/** Height in rows: title(1) + meta(1) + divider(1) + body(6) + divider(1) + summary(1) + divider(1) + hint(1) + border(2) = 15 */
export const POPOVER_HEIGHT = 15

const MIN_TITLE_COLS = 24
const MIN_PANEL_COLS = 36

/**
 * Where the preview panel goes: it takes the right-hand columns and the rows are narrowed
 * to the rest, so it never covers a PR. `fits` is false when the pane cannot hold both.
 * @param {{ listWidth: number, termRows: number, previewWidth?: number }} opts
 * @returns {{ width: number, fits: boolean }}
 */
export function previewPanelLayout({ listWidth, termRows, previewWidth }) {
  const wanted = Math.max(MIN_PANEL_COLS, Math.min(80, Number(previewWidth) || POPOVER_WIDTH))
  const width = Math.min(wanted, listWidth - PR_ROW_FIXED_COLS - MIN_TITLE_COLS)
  return { width, fits: termRows >= POPOVER_HEIGHT + 8 && width >= MIN_PANEL_COLS }
}

/**
 * The preview popover's hint bar, from the effective bindings so a rebind or unbind
 * is reflected and an unbound action is left out (#485). Esc closes the popover.
 * @param {Record<string, any>} [config] effective config
 * @returns {string} hint text
 */
export function previewHint(config = getActionConfig()) {
  const parts = []
  const open = effectiveHintKey('pr.open-selected', config)
  if (open) parts.push(`${open === 'Enter' ? '↩' : open} open`)
  for (const [id, label] of [['pr.approve', 'approve'], ['pr.merge', 'merge']]) {
    const key = effectiveHintKey(id, config)
    if (key) parts.push(`${key} ${label}`)
  }
  parts.push('Esc hide')
  return parts.join(' · ')
}

/**
 * Popover content component: shows PR title, meta, body excerpt, CI summary,
 * unresolved thread count, and action hints.
 *
 * @param {object} props
 * @param {object} props.pr  - PR object from the list (includes body, statusCheckRollup, etc.)
 * @param {object} props.t   - The active theme (useTheme().t).
 * @param {number} props.width  - Effective popover inner width (box width - 2 for borders).
 */
function PRDetailPopoverContent({ pr, t, width }) {
  const innerW = Math.max(10, width - 2)  // subtract left+right border

  // ── Meta line: state · @author → base · age
  const stateLabel = pr.isDraft ? 'draft' : (pr.state || '').toLowerCase()
  const stateColor = pr.isDraft ? t.pr.draft
    : pr.state === 'OPEN'   ? t.pr.open
    : pr.state === 'MERGED' ? t.pr.merged
    : t.pr.closed
  const author     = sanitize(pr.author?.login)
  const base       = sanitize(pr.baseRefName || 'main')
  const age        = shortAge(pr.updatedAt)

  // ── Body excerpt: first ~6 non-empty lines, truncated
  const bodyLines = (pr.body || '')
    .split('\n')
    .map(l => sanitize(l.trimEnd()))
    .filter(l => l.length > 0)
    .slice(0, 6)
  // The list row carries no body; it loads for the focused row (getPRPreview).
  if (pr.body === undefined) bodyLines.push(pr.previewError ? 'preview unavailable' : 'loading…')
  while (bodyLines.length < 6) bodyLines.push('')

  // ── CI summary
  const checks   = pr.statusCheckRollup || []
  const { failing, pending, total, ciColor } = summarizeChecks(checks, t, pr.checkSummary)
  const ciLabel  = total === 0 ? 'no checks'
    : failing ? `✗ ${failing} failing`
    : pending ? `● ${pending} pending`
    : `✓ ci-pass`

  // ── Unresolved threads (reviewThreads not in list payload; default 0)
  const unresolvedCount = 0

  const borderColor  = t.ui.borderActive

  return (
    <Box
      flexDirection="column"
      borderStyle="round"
      borderColor={borderColor}
      width={width}
    >
      {/* Title */}
      <Box paddingX={1}>
        <Text color={t.ui.fg} bold wrap="truncate">
          {'#' + pr.number + ' ' + sanitize(pr.title || '')}
        </Text>
      </Box>
      {/* Meta */}
      <Box paddingX={1}>
        <Text color={stateColor}>{sanitize(stateLabel)}</Text>
        <Text color={t.ui.dim}> · </Text>
        <Text color={t.ui.muted}>@{formatLogin(author, 12)}</Text>
        <Text color={t.ui.dim}> → </Text>
        <Text color={t.ui.muted}>{truncateToWidth(base, 16)}</Text>
        <Text color={t.ui.dim}> · </Text>
        <Text color={t.ui.dim}>{age}</Text>
      </Box>
      {/* Divider */}
      <Box><Text color={t.ui.dim}>{'─'.repeat(innerW)}</Text></Box>
      {/* Body excerpt */}
      {bodyLines.map((line, idx) => (
        <Box key={idx} paddingX={1}>
          <Text color={t.ui.fg} wrap="truncate">
            {line || ' '}
          </Text>
        </Box>
      ))}
      {/* Divider */}
      <Box><Text color={t.ui.dim}>{'─'.repeat(innerW)}</Text></Box>
      {/* Summary */}
      <Box paddingX={1}>
        <Text color={ciColor}>{ciLabel}</Text>
        <Text color={t.ui.dim}> · </Text>
        <Text color={unresolvedCount > 0 ? t.ci.pending : t.ui.dim}>
          {unresolvedCount} unresolved
        </Text>
      </Box>
      {/* Divider */}
      <Box><Text color={t.ui.dim}>{'─'.repeat(innerW)}</Text></Box>
      {/* Hint bar */}
      <Box paddingX={1}>
        <Text color={t.ui.dim} wrap="truncate">
          {truncateToWidth(previewHint(), innerW)}
        </Text>
      </Box>
    </Box>
  )
}

// Prevent rerenders when other rows change focus (only rerender on PR data change)
export const PRDetailPopoverContentMemo = memo(PRDetailPopoverContent)
