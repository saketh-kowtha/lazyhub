/**
 * src/review-tools/fields.js - `--fields` / `fields` and `--compact` / `compact` (#826): shrink a
 * review tool's `data` to what a model needs. Selection only removes keys; it never renames,
 * retypes or reorders, and the envelope (schema_version, tool, complete, notices, untrusted, ...)
 * is always kept, so `complete`, `notices` and `next_cursor` paging still work. The default
 * output is unchanged (schema_version 1 never drops a documented field).
 *
 * A field is a dot path into `data` (`checks.name`). A path through an array applies to every
 * item. A path that names an object or array keeps all of it.
 */

import { DATA_SCHEMAS } from './schemas.js'

export const FIELDS_MAX = 60
const FIELD_RE = /^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*)*$/

/**
 * Per-tool `--compact` preset: the fields kept. Sized for model context: no long log excerpts,
 * full bodies, thread text, per-reason prose, duplicate lists or raw URLs where number and repo
 * identify the thing. Cursors and truncation data are always kept.
 * @type {Record<string, string[]>}
 */
export const COMPACT_FIELDS = Object.freeze({
  review_queue: [
    'account', 'truncation', 'groups.id', 'groups.label', 'groups.count',
    'groups.items.repo', 'groups.items.number', 'groups.items.group', 'groups.items.because', 'groups.items.why',
    'groups.items.head', 'groups.items.checks', 'groups.items.review_decision', 'groups.items.mergeable',
    'groups.items.is_draft', 'groups.items.updated_at', 'groups.items.author', 'groups.items.untrusted', 'groups.items.unreadable',
  ],
  pr_evidence: [
    'record.identity', 'record.facts', 'record.attention', 'record.group', 'record.actor',
    'record.untrusted.title', 'record.untrusted.title_truncated', 'record.unreadable',
    'required_checks', 'head', 'errors',
  ],
  why_ci_red: [
    'state', 'base_branch', 'total_failing', 'pending', 'not_analysed',
    'checks.name', 'checks.failing_step', 'checks.job', 'checks.log', 'checks.base_branch',
    'checks.excerpt.kind', 'checks.excerpt.locations', 'checks.excerpt.truncated',
    'checks.likely_changed_lines.items.path', 'checks.likely_changed_lines.items.line',
    'checks.likely_changed_lines.items.fail_line', 'checks.likely_changed_lines.items.kind',
    'checks.likely_changed_lines.unmatched', 'checks.likely_changed_lines.ambiguous', 'checks.likely_changed_lines.capped',
  ],
  claims_check: [
    'summary', 'files_read', 'files_truncated',
    'claims.id', 'claims.type', 'claims.status', 'claims.reason', 'claims.source', 'claims.line',
    'claims.evidence.path', 'claims.evidence.line', 'claims.untrusted',
  ],
  collisions: [
    'number', 'depth', 'open', 'scanned', 'total_open',
    'pr.number', 'pr.base', 'pr.is_draft', 'pr.author', 'pr.untrusted',
    'collisions.a', 'collisions.b', 'collisions.other', 'collisions.likely', 'collisions.level', 'collisions.generated_only',
    'collisions.files.path', 'collisions.files.likely',
    'repository.clusters.prs', 'repository.clusters.likely', 'repository.merge_order', 'repository.independent',
  ],
  review_story: [
    'total_files', 'loaded_files', 'since_review',
    'steps.index', 'steps.kind', 'steps.title', 'steps.id', 'steps.since_review',
    'steps.files.path', 'steps.files.additions', 'steps.files.deletions', 'steps.files.since_review',
  ],
  merge_readiness: [
    'ready', 'mergeable', 'queue', 'checks', 'blockers.kind', 'blockers.summary',
    'reviews.decision', 'reviews.requested',
  ],
  file_history: [
    'path', 'since', 'continued', 'total', 'most_changed', 'truncation', 'next_cursor',
    'last_changed.oid', 'last_changed.committed_date', 'last_changed.author_login', 'last_changed.pr.number',
    'commits.oid', 'commits.committed_date', 'commits.headline', 'commits.author_login', 'commits.pr.number',
  ],
  merged_prs: [
    'since', 'path', 'search_total', 'truncation', 'next_cursor',
    'items.number', 'items.title', 'items.merged_at', 'items.merged_by', 'items.author', 'items.approvers', 'items.approvers_complete',
  ],
})

/**
 * The schema nodes one step down at `key`. A `null` entry means an object whose shape the
 * contract does not describe: any key below it is accepted.
 * @param {any[]} nodes
 * @param {string} key
 * @returns {any[]}
 */
function step(nodes, key) {
  /** @type {any[]} */
  const out = []
  const visit = (/** @type {any} */ node) => {
    if (node?.anyOf) node.anyOf.forEach(visit)
    else if (node?.type === 'array') visit(node.items)
    else if (node?.properties) { if (Object.hasOwn(node.properties, key)) out.push(node.properties[key]) }
    else if (node?.type === 'object') out.push(null)
  }
  nodes.forEach(visit)
  return out
}

/**
 * The property names the schema nodes document.
 * @param {any[]} nodes
 * @returns {string[]}
 */
function namesOf(nodes) {
  /** @type {Set<string>} */
  const names = new Set()
  const visit = (/** @type {any} */ node) => {
    if (node?.anyOf) node.anyOf.forEach(visit)
    else if (node?.type === 'array') visit(node.items)
    else if (node?.properties) Object.keys(node.properties).forEach(k => names.add(k))
  }
  nodes.forEach(visit)
  return [...names]
}

/**
 * Check a field list for one tool and return it de-duplicated, or the problem as plain text
 * (the caller picks the error type).
 * @param {string} tool
 * @param {unknown} fields
 * @returns {{fields?: string[], problem?: string}}
 */
export function checkFields(tool, fields) {
  if (!Array.isArray(fields) || fields.length === 0) return { problem: 'fields must be a non-empty list of field names, e.g. ["state", "checks.name"]' }
  if (fields.length > FIELDS_MAX) return { problem: `fields takes at most ${FIELDS_MAX} names` }
  const root = /** @type {any} */ (DATA_SCHEMAS)[tool]
  const top = namesOf([root])
  /** @type {string[]} */
  const list = []
  for (const f of fields) {
    if (typeof f !== 'string' || f.length > 120 || !FIELD_RE.test(f)) return { problem: `fields: ${JSON.stringify(String(f).slice(0, 60))} is not a field name (use letters, digits and _, joined by dots)` }
    /** @type {any[]} */
    let nodes = [root]
    const parts = f.split('.')
    for (let i = 0; i < parts.length; i += 1) {
      const before = nodes
      nodes = step(before, parts[i])
      if (nodes.length === 0) {
        const under = i > 0 ? `; under ${parts.slice(0, i).join('.')}: ${namesOf(before).join(', ') || 'no fields'}` : ''
        return { problem: `unknown field ${JSON.stringify(f)} for ${tool}; valid top-level fields: ${top.join(', ')}${under}` }
      }
      if (nodes.includes(null)) break // an undescribed object below: accept the rest
    }
    list.push(f)
  }
  return { fields: [...new Set(list)] }
}

/**
 * @param {string[]} fields
 * @returns {Record<string, any>} key -> sub-trie, or `true` for "keep all of it"
 */
function trie(fields) {
  /** @type {Record<string, any>} */
  const root = {}
  for (const f of fields) {
    const parts = f.split('.')
    let node = root
    for (let i = 0; i < parts.length; i += 1) {
      if (node[parts[i]] === true) break
      if (i === parts.length - 1) node[parts[i]] = true
      else node = node[parts[i]] ??= {}
    }
  }
  return root
}

/**
 * Keep only the selected keys. Arrays are mapped item by item; a value that cannot be descended
 * into (null, a string) is kept as it is.
 * @param {any} value
 * @param {Record<string, any>} node
 * @returns {any}
 */
function pick(value, node) {
  if (Array.isArray(value)) return value.map(v => pick(v, node))
  if (value === null || typeof value !== 'object') return value
  /** @type {Record<string, any>} */
  const out = {}
  for (const key of Object.keys(value)) {
    if (!Object.hasOwn(node, key)) continue
    out[key] = node[key] === true ? value[key] : pick(value[key], node[key])
  }
  return out
}

/**
 * @param {any} data a tool's `data`
 * @param {string[]} fields validated by checkFields
 */
export const selectFields = (data, fields) => pick(data, trie(fields))

/**
 * True when a path of the envelope (`data.groups[].items[].untrusted`) exists somewhere in it.
 * @param {any} doc
 * @param {string} path
 */
export function hasPath(doc, path) {
  const walk = (/** @type {any} */ v, /** @type {string[]} */ parts) => {
    if (parts.length === 0) return true
    if (Array.isArray(v)) return v.some(x => walk(x, parts))
    if (v === null || typeof v !== 'object') return false
    const key = parts[0].replace(/\[\]$/, '')
    return Object.hasOwn(v, key) && walk(v[key], parts.slice(1))
  }
  return walk(doc, path.split('.'))
}

/**
 * A JSON Schema with nothing required below the root, for a selected result.
 * @param {any} schema
 * @returns {any}
 */
export function relaxSchema(schema) {
  if (Array.isArray(schema)) return schema.map(relaxSchema)
  if (schema === null || typeof schema !== 'object') return schema
  /** @type {Record<string, any>} */
  const out = {}
  for (const [k, v] of Object.entries(schema)) {
    if (k === 'required' && Array.isArray(v)) continue // the keyword, not a property named required
    out[k] = k === 'properties' ? Object.fromEntries(Object.entries(v).map(([n, s]) => [n, relaxSchema(s)])) : relaxSchema(v)
  }
  return out
}
