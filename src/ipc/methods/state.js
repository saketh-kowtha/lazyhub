/** Current lazyhub state snapshot. */
export default {
  name: 'state',
  since: 0,
  write: false,
  params: {},
  limits: {},
  response: ['state'],
  run: (_params, ctx) => ({ state: ctx.getState() }),
}
