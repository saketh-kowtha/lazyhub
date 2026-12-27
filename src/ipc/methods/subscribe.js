import { t } from '../validate.js'

/** Subscribe this client to an event stream (every authenticated connection already receives pushed events). */
export default {
  name: 'subscribe',
  since: 0,
  write: false,
  params: { event: t.string({ max: 64, optional: true }) },
  limits: {},
  response: ['ok', 'subscribed'],
  run: (params) => ({ ok: true, subscribed: params.event || 'pr-state-changed' }),
}
