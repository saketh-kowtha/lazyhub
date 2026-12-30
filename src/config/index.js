/**
 * config/index.js — React context for the TOML user-config layer (issue #130).
 *
 * Phase E1 ships the plumbing only: `<ConfigProvider>` loads and exposes the
 * merged config, and `useConfig()` reads it — but no feature consumes it yet
 * (keymaps E3 #132, settings writes E2 #131, custom tabs E4 #66, etc.).
 *
 * The provider loads the local config synchronously for first render. If
 * `[meta].config_url` is set, it fetches the remote config once (HTTPS-only,
 * cached, fallback-on-failure) and merges the presentation keys it may set (theme, layout, ui, diff, pane
 * display text) on top; every other key is ignored.
 */

import React, { createContext, useContext, useState, useEffect, useMemo, useCallback } from 'react'
import { loadConfig, fetchRemoteConfig } from './loader.js'
import { writeConfig, reportConfigWriteFailure } from './writer.js'
import { DEFAULT_CONFIG, validateConfig, mergeConfig } from './schema.js'

export const ConfigContext = createContext({ ...DEFAULT_CONFIG, write: () => DEFAULT_CONFIG, reload: () => DEFAULT_CONFIG })

/**
 * Provides the merged user config to the React tree.
 * @param {Object} props
 * @param {any} props.children child tree
 * @param {Record<string, any>} [props.initialConfig] preloaded config (mainly for tests); skips loadConfig()
 * @returns {any} provider element
 */
export function ConfigProvider({ children, initialConfig }) {
  const [config, setConfig] = useState(() => initialConfig ?? loadConfig())

  const configUrl = config?.meta?.config_url

  useEffect(() => {
    if (!configUrl) return
    let cancelled = false
    fetchRemoteConfig(configUrl)
      .then((remoteRaw) => {
        if (cancelled || !remoteRaw) return
        const { config: validated } = validateConfig(remoteRaw)
        setConfig((/** @type {any} */ prev) => mergeConfig(prev, validated))
      })
      .catch(() => { /* fetchRemoteConfig already handles + logs failures */ })
    return () => { cancelled = true }
  }, [configUrl])

  const write = useCallback((/** @type {any} */ patch) => {
    try {
      writeConfig(patch)
    } catch (err) {
      reportConfigWriteFailure(err)
    }
    const next = loadConfig()
    setConfig(next)
    return next
  }, [])

  // Read the file again after something else wrote it (the settings page), so the app reflects the edit.
  const reload = useCallback(() => {
    const next = loadConfig()
    setConfig(next)
    return next
  }, [])

  const value = useMemo(() => ({ ...config, write, reload }), [config, write, reload])

  return React.createElement(ConfigContext.Provider, { value }, children)
}

/**
 * Read the merged user config.
 * @returns {Record<string, any>} the current config object
 */
export function useConfig() {
  return useContext(ConfigContext)
}
