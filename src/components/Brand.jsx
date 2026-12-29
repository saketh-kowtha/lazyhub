/**
 * Brand.jsx — the lazyhub wordmark in the terminal: `o‿o lazyhub` (logo option A, "Hammock").
 * The mark glyph and "hub" use the theme's success color; "lazy" is plain bold.
 * ASCII terminals get `o_o lazyhub` from the stdout downgrade (GLYPH_MAP maps ‿ to _), so this
 * component always emits the Unicode form. Narrow widths drop the glyph first, then truncate.
 * Assets and rules: assets/brand/README.md.
 */
import React from 'react'
import { Box, Text } from 'ink'
import { useTheme } from '../theme.js'
import { inkSafe, displayWidth } from '../utils.js'

export const BRAND_MARK = 'o‿o'
const WORD_LAZY = 'lazy'
const WORD_HUB = 'hub'
const FULL_WIDTH = displayWidth(`${BRAND_MARK} ${WORD_LAZY}${WORD_HUB}`)

/**
 * Pick what fits: the full mark + wordmark, else the wordmark alone.
 * @param {number} [width] columns available; omitted means unlimited
 * @returns {{ mark: string, lazy: string, hub: string }}
 */
export function brandParts(width) {
  const showMark = width == null || width >= FULL_WIDTH
  return { mark: showMark ? `${BRAND_MARK} ` : '', lazy: WORD_LAZY, hub: WORD_HUB }
}

/**
 * @param {{ width?: number, bold?: boolean }} props width is the room in columns
 */
export function Brand({ width, bold = true }) {
  const { t } = useTheme()
  const { mark, lazy, hub } = brandParts(width)
  return (
    <Box width={width}>
      <Text bold={bold} wrap="truncate">
        {mark && <Text color={t.ci.pass}>{inkSafe(mark)}</Text>}
        <Text color={t.ui.fg}>{lazy}</Text>
        <Text color={t.ci.pass}>{hub}</Text>
      </Text>
    </Box>
  )
}
