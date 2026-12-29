/**
 * useUpdateNotice.js - one quiet "a new lazyhub is out" toast, once per version (#892).
 *
 * The check is scheduled after the first frame (a timer, never awaited by render), reads GitHub through
 * the user's gh login at most once a day, and shows nothing when off, current, already announced, or
 * when lazyhub runs through npx (which fetches the latest on its next run anyway).
 */

import { useEffect } from 'react'
import { logSwallowed } from '../contain.js'
import { checkForUpdate, versionToAnnounce } from '../update/check.js'
import { commandText, currentVersion, detectInstall } from '../update/install.js'
import { markNotified, updateCheckOff } from '../update/state.js'

export const UPDATE_CHECK_DELAY_MS = 2000
export const UPDATE_TOAST_MS = 12000

/**
 * The one-line notice text for a new version.
 * @param {string} version
 * @param {import('../update/install.js').InstallInfo} install
 * @returns {string|null} null when there is nothing useful to say (npx)
 */
export function updateNoticeText(version, install) {
  if (install.method === 'npx') return null
  const how = install.method === 'unknown' ? 'brew upgrade lazyhub or npm install -g lazyhub@latest' : commandText(install.commands[0])
  return `lazyhub ${version} is out · ${how} · lazyhub update shows the release notes link`
}

/**
 * Schedule the check; returns a cancel function. Exported for tests (no React needed).
 * @param {{addToast: (t: {message: string, variant: string, durationMs: number}) => void, toml?: any, delayMs?: number,
 *   off?: () => string|null, check?: typeof checkForUpdate, current?: string, install?: () => import('../update/install.js').InstallInfo, notified?: (v: string) => void}} opts
 */
export function scheduleUpdateNotice({
  addToast, toml, delayMs = UPDATE_CHECK_DELAY_MS, off = () => updateCheckOff({ toml }),
  check = checkForUpdate, current = currentVersion(), install = detectInstall, notified = markNotified,
}) {
  if (off()) return () => {}
  let cancelled = false
  const timer = setTimeout(async () => {
    try {
      const { cache } = await check()
      const version = cancelled ? null : versionToAnnounce(cache, current)
      if (!version) return
      const message = updateNoticeText(version, install())
      if (!message) return
      addToast({ message, variant: 'info', durationMs: UPDATE_TOAST_MS })
      notified(version)
    } catch (err) { logSwallowed('update-notice', err) } // an update notice must never break the app
  }, delayMs)
  timer.unref?.()
  return () => { cancelled = true; clearTimeout(timer) }
}

/**
 * @param {(t: any) => void} addToast
 * @param {any} toml the merged config (reads [updates].check)
 */
export function useUpdateNotice(addToast, toml) {
  useEffect(() => scheduleUpdateNotice({ addToast, toml }), [addToast, toml])
}
