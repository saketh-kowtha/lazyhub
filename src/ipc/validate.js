/**
 * src/ipc/validate.js — pure param validation for the IPC registry (#716, D2/D3.4).
 *
 * A schema is plain JSON-serializable data (so the contract fixture can carry it):
 *   { type:'string', required, min, max, pattern? }   pattern is a RegExp source string
 *   { type:'int', required, min, max }
 *   { type:'bool', required }
 *   { type:'enum', required, values }
 *   { type:'array', required, max, items }
 *   { type:'object', required, fields }
 * Unknown keys and wrong types are rejected, strings may not contain NUL or C0 controls other than \n and \t,
 * and a message never repeats the offending value.
 */

export const MAX_INT = 2 ** 31
export const MAX_FRAME_BYTES = 1024 * 1024

/** @typedef {{ ok: true, value: any } | { ok: false, message: string }} Checked */
/** @typedef {Record<string, any>} Spec a schema node: plain JSON-serializable data */

/**
 * @param {string} type
 * @param {boolean|undefined} optional
 * @param {Record<string, any>} extra
 * @returns {Spec}
 */
const base = (type, optional, extra) => ({ type, required: !optional, ...extra })

/** Schema builders. `optional: true` makes a param omittable (null counts as absent). */
export const t = {
  /** @param {{ min?: number, max: number, pattern?: string, optional?: boolean }} o */
  string: ({ min = 0, max, pattern, optional }) =>
    base('string', optional, { min, max, ...(pattern ? { pattern } : {}) }),
  /** @param {{ min?: number, max?: number, optional?: boolean }} [o] */
  int: ({ min = 1, max = MAX_INT, optional } = {}) => base('int', optional, { min, max }),
  /** @param {{ optional?: boolean }} [o] */
  bool: ({ optional } = {}) => base('bool', optional, {}),
  /**
   * @param {string[]} values
   * @param {{ optional?: boolean }} [o]
   */
  enum: (values, { optional } = {}) => base('enum', optional, { values: [...values] }),
  /**
   * @param {Spec} items
   * @param {{ max: number, optional?: boolean }} o
   */
  array: (items, { max, optional }) => base('array', optional, { max, items }),
  /**
   * @param {Record<string, Spec>} fields
   * @param {{ optional?: boolean }} [o]
   */
  object: (fields, { optional } = {}) => base('object', optional, { fields }),
}

/**
 * NUL and C0 controls except \t (0x09) and \n (0x0a).
 * @param {string} str
 */
function hasControl(str) {
  for (let i = 0; i < str.length; i += 1) {
    const c = str.charCodeAt(i)
    if (c < 0x20 && c !== 0x09 && c !== 0x0a) return true
  }
  return false
}
const patternCache = new Map()
/** @param {string} source */
const compile = (source) => {
  let re = patternCache.get(source)
  if (!re) { re = new RegExp(source); patternCache.set(source, re) }
  return re
}

/** @param {unknown} v */
const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)

/**
 * @param {Spec} spec
 * @param {unknown} value
 * @param {string} path
 * @returns {Checked}
 */
function checkValue(spec, value, path) {
  /** @type {Checked} */
  const bad = { ok: false, message: `invalid param: ${path}` }
  switch (spec.type) {
    case 'string':
      if (typeof value !== 'string') return bad
      if (value.length < (spec.min ?? 0) || value.length > spec.max) return bad
      if (hasControl(value)) return bad
      if (spec.pattern && !compile(spec.pattern).test(value)) return bad
      return { ok: true, value }
    case 'int':
      return Number.isInteger(value) && value >= spec.min && value <= spec.max ? { ok: true, value } : bad
    case 'bool':
      return typeof value === 'boolean' ? { ok: true, value } : bad
    case 'enum':
      return typeof value === 'string' && spec.values.includes(value) ? { ok: true, value } : bad
    case 'array': {
      if (!Array.isArray(value) || value.length > spec.max) return bad
      const out = []
      for (let i = 0; i < value.length; i += 1) {
        const r = checkValue(spec.items, value[i], `${path}[${i}]`)
        if (!r.ok) return r
        out.push(r.value)
      }
      return { ok: true, value: out }
    }
    case 'object':
      return validateParams(spec.fields, value, path)
    default:
      return bad
  }
}

/**
 * Validate `params` against a schema map. Returns a fresh object holding only declared keys.
 * @param {Record<string, Spec>} schema
 * @param {unknown} params
 * @param {string} [prefix]
 * @returns {Checked}
 */
export function validateParams(schema, params, prefix = '') {
  if (!isPlainObject(params)) return { ok: false, message: `invalid param: ${prefix || 'params'}` }
  /** @param {string} k */
  const at = (k) => (prefix ? `${prefix}.${k}` : k)
  for (const key of Object.keys(params)) {
    if (!Object.hasOwn(schema, key)) return { ok: false, message: `unexpected param: ${at(key)}` }
  }
  /** @type {Record<string, any>} */
  const value = {}
  for (const [key, spec] of Object.entries(schema)) {
    const present = params[key] !== undefined && params[key] !== null
    if (!present) {
      if (spec.required) return { ok: false, message: `missing param: ${at(key)}` }
      continue
    }
    const r = checkValue(spec, params[key], at(key))
    if (!r.ok) return r
    value[key] = r.value
  }
  return { ok: true, value }
}
