/**
 * src/ipc/registry.js — the declarative IPC method registry and its pure dispatch (#716, D2).
 *
 * Each method is a plain entry `{ name, since, write, params, limits, response, run }` (see src/ipc/methods/).
 * `src/ipc.js` dispatches only through `planRequest`, which is pure: it maps a request frame to either a ready
 * response (unknown method, writes disabled, bad params) or the method plus its validated params. Socket I/O and
 * handler execution stay in the shell (src/ipc.js).
 *
 * Protocol versioning: `v` in the envelope is the frame format. `protocol.minor` is the highest `since` of any
 * method, so adding a method with a larger `since` bumps it; a removal or semantic change must bump `major` by hand.
 */

import { IPC_ERR, errorResponse, writesDisabledResponse } from './errors.js'
import { validateParams } from './validate.js'
import { METHODS } from './methods/index.js'

export { PROTOCOL_MAJOR, capabilitiesOf, protocolOf } from './contract.js'

/** Envelope keys: part of the frame, never method params. */
const ENVELOPE_KEYS = new Set(['id', 'v', 'auth', 'type'])

const METHOD_KEYS = ['name', 'since', 'write', 'params', 'limits', 'response', 'run']

/**
 * Build a frozen name -> method map, rejecting malformed or duplicate entries.
 * @param {Array<any>} methods
 * @returns {ReadonlyMap<string, any>}
 */
export function buildRegistry(methods) {
  const map = new Map()
  for (const m of methods) {
    for (const key of METHOD_KEYS) {
      if (m?.[key] === undefined) throw new Error(`ipc registry: method ${m?.name ?? '?'} is missing "${key}"`)
    }
    if (!/^[a-z]+(-[a-z]+)*$/.test(m.name)) throw new Error(`ipc registry: method name must be kebab-case: ${m.name}`)
    if (map.has(m.name)) throw new Error(`ipc registry: duplicate method ${m.name}`)
    if (!Number.isInteger(m.since) || m.since < 0) throw new Error(`ipc registry: bad since for ${m.name}`)
    map.set(m.name, Object.freeze(m))
  }
  return map
}

export const REGISTRY = buildRegistry(METHODS)

/**
 * Plan one authenticated request frame. Pure.
 * @param {ReadonlyMap<string, any>} registry
 * @param {any} msg a parsed request object (envelope + params)
 * @param {{ writesEnabled: boolean, writeMethods?: readonly string[]|null, takeWrite?: (() => boolean)|null }} opts
 *   writeMethods: the `[ipc].write_methods` allow-list (null/omitted = every write method); takeWrite: spends one
 *   write token from the connection's bucket and says whether it was available (null/omitted = unlimited, tests only)
 * @returns {{ reply: object } | { method: any, params: Record<string, any>, id: string|number|null }}
 */
export function planRequest(registry, msg, { writesEnabled, writeMethods = null, takeWrite = null }) {
  const id = typeof msg.id === 'string' || typeof msg.id === 'number' ? msg.id : null
  const method = typeof msg.type === 'string' ? registry.get(msg.type) : undefined
  if (!method) return { reply: errorResponse(id, IPC_ERR.UNKNOWN_METHOD, 'unknown method') }
  // Write gating is authoritative and runs before param checks, so a refused write reveals nothing about its schema.
  // Order (D3.1/D3.4): allow_writes, then write_methods, then the rate limit, then validation.
  if (method.write) {
    if (!writesEnabled) return { reply: writesDisabledResponse(id) }
    if (writeMethods && !writeMethods.includes(method.name)) {
      return { reply: errorResponse(id, IPC_ERR.WRITES_DISABLED, 'this write method is not enabled in [ipc].write_methods') }
    }
    if (takeWrite && !takeWrite()) return { reply: errorResponse(id, IPC_ERR.RATE_LIMITED, 'too many writes, try again shortly') }
  }
  const raw = Object.fromEntries(Object.entries(msg).filter(([k]) => !ENVELOPE_KEYS.has(k)))
  const checked = validateParams(method.params, raw)
  if (checked.ok === false) return { reply: errorResponse(id, IPC_ERR.BAD_PARAMS, checked.message) }
  return { method, params: checked.value, id }
}
