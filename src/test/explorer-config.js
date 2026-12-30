/**
 * Test seam for `[diff].explorer`: wraps the real config module so a test picks the mode.
 * Use as `vi.mock('<path>/config.js', async orig => (await import('<path>/test/explorer-config.js')).withExplorerMode(await orig()))`.
 * Tests that drive the explorer with `T` start from "closed"; the default ("auto") is covered in explorer.test.jsx.
 */
export const explorerMode = { value: 'closed' }

/** @param {Record<string, any>} actual the real config module */
export function withExplorerMode(actual) {
  return {
    ...actual,
    loadConfig: () => {
      const cfg = actual.loadConfig()
      return { ...cfg, diff: { ...cfg.diff, get explorer() { return explorerMode.value } } }
    },
  }
}
