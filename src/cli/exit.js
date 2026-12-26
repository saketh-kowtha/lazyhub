/**
 * Exit only after everything already written to stdout and stderr has reached the OS.
 *
 * `process.exit()` drops writes that are still queued, and writes to a pipe are asynchronous
 * on macOS: Node hands the kernel one chunk (8 KB on Node 20, 64 KB on Node 22) and queues the
 * rest, so a large MCP reply or `--json` document was cut short for the reader.
 */

/** @typedef {{writableLength?: number, writable?: boolean, destroyed?: boolean, write: (s: string, cb: (err?: Error | null) => void) => any, on: (ev: string, fn: (...a: any[]) => void) => any}} FlushableStream */

const ignore = () => {}

/**
 * Resolve once the stream's queued writes are flushed (or the stream failed or closed).
 * @param {FlushableStream | undefined | null} stream
 * @returns {Promise<void>}
 */
function flushStream(stream) {
  if (!stream || stream.destroyed || stream.writable === false || !stream.writableLength) return Promise.resolve()
  return new Promise(resolve => {
    // A reader that went away (EPIPE) must not turn into an uncaught error while we wait:
    // the write callback reports it and the process exits anyway.
    stream.on('error', ignore)
    stream.on('close', () => resolve())
    // Writes complete in order, so an empty write's callback runs after the queued ones.
    stream.write('', () => resolve())
  })
}

/**
 * Wait for stdout and stderr to flush.
 * @param {Array<FlushableStream | undefined | null>} [streams]
 * @returns {Promise<void>}
 */
export async function flushOutput(streams = [process.stdout, process.stderr]) {
  await Promise.all(streams.map(flushStream))
}

/**
 * `process.exit(code)` once stdout and stderr are flushed. Use it wherever a headless command
 * exits after writing output.
 * @param {number} code
 * @param {{streams?: Array<FlushableStream | undefined | null>, exit?: (code: number) => void}} [opts]
 * @returns {Promise<void>}
 */
export async function exitWhenFlushed(code, { streams, exit = process.exit } = {}) {
  await flushOutput(streams)
  exit(code)
}
