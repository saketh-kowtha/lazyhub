/**
 * src/review-tools/truncation.js - the one envelope shape for a cut list (#827, D16).
 *
 * A tool that cut a list returns `truncation: [{ path, shown, total, reason, resume }]`;
 * runReviewTool turns each entry into
 *
 *   { path, shown, total|null, reason, next: { cursor, command, mcp } | null }
 *
 * `command` is the exact CLI to run next (the same arguments, `--repo` resolved, plus the
 * cursor) and `mcp` the tool name with arguments. `next` is null where nothing can continue
 * (a GitHub hard cap, a read lazyhub does not page); `reason` then says how to narrow.
 * Pure: no I/O.
 */

/** Tools whose positional CLI argument is a core input, not a PR reference. */
const POSITIONAL = /** @type {Record<string, string>} */ ({ file_history: 'path', merged_prs: 'since' })

const SAFE = /^[A-Za-z0-9_./:@=+,-]+$/

/** @param {string} text */
export const shellQuote = text => (SAFE.test(text) && !text.startsWith('-') ? text : `'${text.replaceAll("'", "'\\''")}'`)

// `--after-review-requested` from `after_review_requested`.
const flagOf = (/** @type {string} */ input) => `--${input.replaceAll('_', '-')}`

/**
 * The CLI command and MCP call that continue a read.
 * @param {{ name: string, command: string }} tool
 * @param {string|null} repo the resolved repository, or null when the tool has none
 * @param {Record<string, any>} args the validated inputs of the call being answered
 * @param {Record<string, string>} resume inputs that move the read on (the cursor)
 * @param {Record<string, any>} [carry] result shaping to keep (`fields`, `compact`), so the next page has the same shape
 * @returns {{ cursor: string, command: string, mcp: { tool: string, arguments: Record<string, any> } }}
 */
export function continuation(tool, repo, args, resume, carry = {}) {
  /** @type {Record<string, any>} */
  const merged = { ...(repo ? { repo } : {}), ...args, ...carry, ...resume }
  const positional = POSITIONAL[tool.name] || (merged.number !== undefined ? 'number' : null)
  const parts = ['lazyhub', tool.command]
  if (positional && merged[positional] !== undefined) parts.push(shellQuote(String(merged[positional])))
  const keys = Object.keys(merged).filter(k => k !== positional && merged[k] !== undefined)
  // The resume inputs go last, so the cursor reads as "the one thing that changed".
  keys.sort((a, b) => Number(Object.hasOwn(resume, a)) - Number(Object.hasOwn(resume, b)))
  for (const k of keys) {
    const v = merged[k]
    if (v === true) parts.push(flagOf(k))
    else parts.push(flagOf(k), shellQuote(Array.isArray(v) ? v.join(',') : String(v)))
  }
  parts.push('--json')
  return { cursor: Object.values(resume)[0], command: parts.join(' '), mcp: { tool: tool.name, arguments: { ...merged } } }
}

/**
 * @typedef {{ path: string, shown: number, total?: number|null, reason: string, source?: string, resume?: Record<string, string>|null }} CutList
 */

/**
 * @param {{ name: string, command: string }} tool
 * @param {string|null} repo
 * @param {Record<string, any>} args
 * @param {CutList[]|undefined} cuts
 * @param {Record<string, any>} [carry]
 */
export function finalizeTruncation(tool, repo, args, cuts, carry) {
  return (cuts || []).map(c => ({
    path: c.path,
    ...(c.source ? { source: c.source } : {}),
    shown: c.shown,
    total: Number.isInteger(c.total) ? c.total : null,
    reason: c.reason,
    next: c.resume && Object.values(c.resume).every(v => typeof v === 'string' && v) ? continuation(tool, repo, args, c.resume, carry) : null,
  }))
}

/**
 * The notice line for a cut list: what was cut and what to run.
 * @param {ReturnType<typeof finalizeTruncation>[number]} t
 */
export const truncationNotice = t => `${t.path}${t.source ? ` (${t.source})` : ''}: ${t.reason}${t.next ? `. Continue with: ${t.next.command} (MCP: ${t.next.mcp.tool} ${JSON.stringify(t.next.mcp.arguments)})` : ''}`
