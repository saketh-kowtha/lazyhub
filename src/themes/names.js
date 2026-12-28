/**
 * src/themes/names.js — the built-in theme names, kept apart from src/theme.js so config validation can
 * check [theme].name without importing the theme module (which itself loads the config).
 * src/theme.test.js asserts this list equals Object.keys(BUILTIN_THEMES).
 */
export const BUILTIN_THEME_NAMES = Object.freeze([
  'terminal', 'lazyhub-dark', 'lazyhub-light', 'github-dark', 'github-light', 'catppuccin-mocha',
  'catppuccin-latte', 'tokyo-night', 'ansi-16', 'aurora-dark', 'aurora-light',
])
