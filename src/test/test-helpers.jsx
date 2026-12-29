import React from 'react'
import { render, cleanup } from 'ink-testing-library'
import { AppContext } from '../context.js'
import { ConfigProvider } from '../config/index.js'
import { KeyScopeProvider } from '../keyscope.js'
import { ThemeProvider } from '../theme.js'
import { flushCache, resetCacheState } from '../cache.js'
import { rmSync } from 'node:fs'

const defaultAppContext = {
  openHelp: () => {},
  openAI: () => {},
  setMouseEnabled: () => {},
  addToast: () => {},
  paneStateMap: new Map(),
}

export function renderWithProviders(ui, {
  appContext = {},
  config = undefined,
  theme = 'github-dark',
  columns = undefined,
} = {}) {
  const tree = (
    <ConfigProvider initialConfig={config}>
      <ThemeProvider initialTheme={theme}>
        <KeyScopeProvider>
          <AppContext.Provider value={{ ...defaultAppContext, ...appContext }}>
            {ui}
          </AppContext.Provider>
        </KeyScopeProvider>
      </ThemeProvider>
    </ConfigProvider>
  )
  const view = render(tree)
  // ink-testing-library's terminal is 100 columns; a wider one needs a second render at the new width.
  if (columns && columns !== view.stdout.columns) {
    Object.defineProperty(view.stdout, 'columns', { get: () => columns })
    view.rerender(tree)
  }
  return view
}

export async function flush(ms = 0) {
  await new Promise(resolve => setTimeout(resolve, ms))
}

export async function waitForExpectation(assertion, {
  timeout = 1500,
  interval = 25,
} = {}) {
  const deadline = Date.now() + timeout
  let lastError

  while (Date.now() < deadline) {
    try {
      assertion()
      return
    } catch (error) {
      lastError = error
      await flush(interval)
    }
  }

  throw lastError
}

/**
 * Resolve once Ink's real useInput can see the screen currently on display.
 * Ink re-subscribes its handler in a passive effect after every commit, so a frame
 * being visible does not mean the matching handler is attached. React schedules
 * those effects with setImmediate, so hopping the immediate queue after the frame
 * is observed drains them (FIFO) -- no wall-clock sleep involved.
 * @param {object} view the ink-testing-library render result
 * @returns {Promise<void>} resolves once input handlers match the latest commit
 */
export async function waitForInputReady(view) {
  await waitForExpectation(() => {
    if (view.stdin.listenerCount('readable') === 0) throw new Error('Ink input handler not attached yet')
  })
  for (let i = 0; i < 2; i += 1) await new Promise(resolve => setImmediate(resolve))
}

/**
 * Empty the disk cache directory safely (#779). `writeCache` is fire-and-forget: it flushes
 * on a 250 ms timer, creating a temp file, then renaming it. A bare `rmSync` while a flush is
 * running fails with ENOTEMPTY, or the flush recreates the directory afterwards. Wait for the
 * pending writes, reset the cache's memory state (it forgets the directory exists), then remove.
 * @param {string} [dir] defaults to LAZYHUB_CACHE_DIR
 */
export async function resetCacheDir(dir = process.env.LAZYHUB_CACHE_DIR) {
  await flushCache()
  resetCacheState()
  rmSync(dir, { recursive: true, force: true })
}

export { cleanup }
