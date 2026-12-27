import { t } from '../validate.js'

/** IDE asks lazyhub to highlight a file in the diff view. Always `{ ok: true }`. */
export default {
  name: 'open-file',
  since: 0,
  write: false,
  params: {
    file: t.string({ min: 1, max: 4096, optional: true }),
    line: t.int({ optional: true }),
  },
  limits: {},
  response: ['ok'],
  run: (params, ctx) => {
    if (ctx.navigate) {
      try { ctx.navigate({ type: 'highlight-file', file: params.file, line: params.line }) } catch { /* ignore */ }
    }
    return { ok: true }
  },
}
