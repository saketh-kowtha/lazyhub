import { t } from '../validate.js'

/** Ask every connected client to drop its caches. */
export default {
  name: 'invalidate',
  since: 0,
  write: false,
  params: { repo: t.string({ max: 200, optional: true }) },
  limits: {},
  response: ['ok'],
  run: (params, ctx) => {
    ctx.afterReply(() => ctx.broadcast('cache-invalidated', { repo: params.repo || null }))
    return { ok: true }
  },
}
