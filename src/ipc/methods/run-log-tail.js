import { t } from '../validate.js'
import { guarded } from '../reads.js'
import { LIMITS, okData, tailLines } from '../read-model.js'

/**
 * The last lines of a workflow run's log. Caps: at most 2,000 lines (default 200), each line cut at 1,000 chars,
 * the whole tail under 256 KiB, and gh's own capture is limited to 8 MiB (past it: `state: 'too_large'`).
 * An unreadable log is a `state` with fixed text, never gh's stderr.
 */
export default {
  name: 'run-log-tail',
  since: 1,
  write: false,
  params: {
    run: t.int(),
    attempt: t.int({ min: 1, max: 1000, optional: true }),
    lines: t.int({ min: 1, max: LIMITS.RUN_LOG_MAX_LINES, optional: true }),
  },
  limits: { maxLines: LIMITS.RUN_LOG_MAX_LINES, defaultLines: LIMITS.RUN_LOG_DEFAULT_LINES, maxLineChars: LIMITS.RUN_LOG_LINE_CHARS, maxBytes: LIMITS.RUN_LOG_MAX_BYTES },
  response: ['ok', 'data', 'error'],
  run: (params, ctx) => guarded(ctx.reads, async (repo, gh) => {
    const log = await gh.runLog(repo, params.run, params.attempt ?? null)
    const tail = log.state === 'ok' ? tailLines(log.text, { lines: params.lines }) : { lines: [], totalLines: 0, truncated: false }
    return okData({ run: params.run, state: log.state, detail: log.detail, ...tail })
  }),
}
