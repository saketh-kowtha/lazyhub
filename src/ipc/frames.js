/**
 * src/ipc/frames.js — pure NDJSON frame splitter with the inbound size cap (#716, D3.4).
 *
 * `splitFrames(buffer, chunk)` appends a chunk and returns the complete trimmed non-empty lines, the leftover
 * partial line, and whether any frame (complete or partial) exceeded MAX_FRAME_BYTES. The shell closes the
 * connection on `tooLarge`.
 */

import { MAX_FRAME_BYTES } from './validate.js'

/**
 * @param {string} buffer partial line carried over from the previous chunk
 * @param {string} chunk
 * @param {number} [max]
 * @returns {{ buffer: string, lines: string[], tooLarge: boolean }}
 */
export function splitFrames(buffer, chunk, max = MAX_FRAME_BYTES) {
  const parts = (buffer + chunk).split('\n')
  const rest = parts.pop()
  const tooLarge = rest.length > max || parts.some(l => l.length > max)
  if (tooLarge) return { buffer: '', lines: [], tooLarge }
  return { buffer: rest, lines: parts.map(l => l.trim()).filter(Boolean), tooLarge }
}
