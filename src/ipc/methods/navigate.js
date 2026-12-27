import { t } from '../validate.js'

/** Ask the TUI to navigate. Fire-and-forget: the answer is always `{ ok: true }`. */
export default {
  name: 'navigate',
  since: 0,
  write: false,
  params: {
    view: t.string({ max: 64, optional: true }),
    prNumber: t.int({ optional: true }),
    issueNumber: t.int({ optional: true }),
  },
  limits: {},
  response: ['ok'],
  run: (params, ctx) => {
    if (ctx.navigate) {
      try { ctx.navigate({ type: 'navigate', ...params }) } catch { /* ignore */ }
    }
    return { ok: true }
  },
}
