#!/usr/bin/env node
// Regenerates src/ipc/methods/index.js (static method index) and test/fixtures/ipc-contract.json (the contract
// snapshot) from the IPC registry. `--check` writes nothing and exits 1 on drift.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const root = new URL('../', import.meta.url)
const methodsDir = new URL('src/ipc/methods/', root)
const indexPath = fileURLToPath(new URL('index.js', methodsDir))
const fixturePath = fileURLToPath(new URL('test/fixtures/ipc-contract.json', root))
const check = process.argv.includes('--check')

const { renderMethodsIndex, renderContract } = await import('../src/ipc/contract.js')

// The index must be on disk before the registry (which imports it) is loaded.
const index = renderMethodsIndex(readdirSync(methodsDir))
const write = (path, text) => {
  let current = null
  try { current = readFileSync(path, 'utf8') } catch { /* new file */ }
  if (current === text) return false
  if (!check) writeFileSync(path, text)
  return true
}
const indexChanged = write(indexPath, index)

const { REGISTRY } = await import(`../src/ipc/registry.js?${Date.now()}`)
const fixtureChanged = write(fixturePath, renderContract(REGISTRY))

if (check && (indexChanged || fixtureChanged)) {
  console.error('ipc contract is out of date: run `npm run ipc:contract`')
  process.exit(1)
}
console.log(`ipc contract: ${indexChanged || fixtureChanged ? 'updated' : 'up to date'} (${REGISTRY.size} methods)`)
