import { Linter } from 'eslint'
import { createRequire } from 'node:module'
import { describe, expect, it } from 'vitest'

const plugin = createRequire(import.meta.url)('../tools/eslint-plugin-lazyhub/index.js')

/**
 * Lint with no-unused-vars plus the chosen rules.
 * @param {string} code
 * @param {string[]} rules
 * @returns {string[]} names reported as unused
 */
function unused(code, rules = ['jsx-uses-vars', 'jsx-uses-react']) {
  const linter = new Linter()
  for (const r of rules) linter.defineRule(`lazyhub/${r}`, plugin.rules[r])
  const messages = linter.verify(code, {
    parserOptions: { ecmaVersion: 2022, sourceType: 'module', ecmaFeatures: { jsx: true } },
    rules: { 'no-unused-vars': 'error', ...Object.fromEntries(rules.map(r => [`lazyhub/${r}`, 'error'])) },
  })
  return messages.filter(m => m.ruleId === 'no-unused-vars').map(m => /'(\w+)'/.exec(m.message)[1])
}

describe('lazyhub/jsx-uses-vars', () => {
  it('counts a component as used', () => {
    expect(unused("import { Box } from 'ink'\nexport const x = <Box />", ['jsx-uses-vars'])).toEqual([])
  })
  it('counts the root of a member expression as used', () => {
    expect(unused("import foo from 'foo'\nexport const x = <foo.Bar />", ['jsx-uses-vars'])).toEqual([])
    expect(unused("import Foo from 'foo'\nexport const x = <Foo.Bar />", ['jsx-uses-vars'])).toEqual([])
  })
  it('does not count a lowercase intrinsic as a use', () => {
    expect(unused("import div from 'x'\nexport const x = <div />", ['jsx-uses-vars'])).toEqual(['div'])
  })
  it('still flags an import that is not used', () => {
    expect(unused("import { Box, Text } from 'ink'\nexport const x = <Box />", ['jsx-uses-vars'])).toEqual(['Text'])
  })
})

describe('lazyhub/jsx-uses-react', () => {
  it('marks React used by an element', () => {
    expect(unused("import React from 'react'\nexport const x = <div />", ['jsx-uses-react'])).toEqual([])
  })
  it('marks React used by a fragment', () => {
    expect(unused("import React from 'react'\nexport const x = <></>", ['jsx-uses-react'])).toEqual([])
  })
  it('flags React when there is no JSX', () => {
    expect(unused("import React from 'react'\nexport const x = 1", ['jsx-uses-react'])).toEqual(['React'])
  })
})
