import { t } from '../validate.js'
import { guarded } from '../reads.js'
import { notificationsShape, okData } from '../read-model.js'

/** The signed-in user's notifications (account-wide, like the Notifications tab): unread only unless `all`. */
export default {
  name: 'notifications-list',
  since: 1,
  write: false,
  params: { all: t.bool({ optional: true }) },
  limits: { maxRows: 1000 },
  response: ['ok', 'data', 'error'],
  run: (params, ctx) => guarded(ctx.reads, async (_repo, gh) => okData(notificationsShape(await gh.listNotifications({ all: Boolean(params.all) })))),
}
