import { t } from '../validate.js'
import { upstreamError, okData } from '../read-model.js'
import { classifyGhFailure } from '../../executor/classify.js'

/** Mark one notification thread of the signed-in user as read. The id param is named notificationId because `id` belongs to the frame envelope. Decimal digits only. */
export default {
  name: 'notification-mark-read',
  since: 2,
  write: true,
  params: { notificationId: t.string({ min: 1, max: 20, pattern: '^[0-9]+$' }) },
  limits: {},
  response: ['ok', 'data', 'error'],
  run: async (params, ctx) => {
    try {
      await ctx.writes.gh.markNotificationRead(params.notificationId)
      return okData({ notificationId: params.notificationId })
    } catch (err) {
      return upstreamError(classifyGhFailure(err).kind)
    }
  },
}
