import subscribe from './subscribe.js'

/** Alias for `subscribe`, used by daemon clients. */
export default { ...subscribe, name: 'watch' }
