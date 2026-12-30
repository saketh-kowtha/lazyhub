import React from 'react'
import { describe, it, expect } from 'vitest'
import { render } from 'ink-testing-library'
import { TextInput } from './utils.js'
import { ThemeProvider } from './theme.js'

function Host({ onValue, maxLines }) {
  const [v, setV] = React.useState('')
  onValue(v)
  return <TextInput value={v} onChange={setV} focus multiline maxLines={maxLines} />
}

function mount(maxLines) {
  let value = ''
  const view = render(
    <ThemeProvider initialTheme="ansi-16"><Host onValue={v => { value = v }} maxLines={maxLines} /></ThemeProvider>
  )
  return { view, value: () => value }
}

const tick = () => new Promise(r => setTimeout(r, 40))

describe('TextInput multiline', () => {
  it('Enter inserts a newline instead of being swallowed', async () => {
    const { view, value } = mount()
    await tick(); view.stdin.write('one'); await tick()
    view.stdin.write('\r'); await tick()
    view.stdin.write('two'); await tick()
    expect(value()).toBe('one\ntwo')
    expect(view.lastFrame()).toMatch(/one\ntwo/)
  })

  it('Up moves the cursor to the line above, so an insert lands on that line', async () => {
    const { view, value } = mount()
    await tick(); view.stdin.write('ab'); await tick()
    view.stdin.write('\r'); await tick()
    view.stdin.write('cd'); await tick()
    view.stdin.write('\u001B[A'); await tick()
    view.stdin.write('X'); await tick()
    expect(value()).toBe('abX\ncd')
  })

  it('draws at most maxLines lines, the ones around the cursor', async () => {
    const { view } = mount(2)
    await tick(); view.stdin.write('l1'); await tick()
    for (const l of ['l2', 'l3', 'l4']) { view.stdin.write('\r'); await tick(); view.stdin.write(l); await tick() }
    const frame = view.lastFrame()
    expect(frame.split('\n')).toHaveLength(2)
    expect(frame).toContain('l4')
    expect(frame).not.toContain('l1')
  })
})
