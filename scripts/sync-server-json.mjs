// Keeps server.json's version fields equal to package.json's.
// Runs as the npm `version` lifecycle script, so `npm version <bump>` updates both
// files before it commits. Run it by hand with no arguments to fix drift.
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const root = new URL('../', import.meta.url)

export function syncServerJson(manifest, version) {
  return {
    ...manifest,
    version,
    packages: manifest.packages.map((p) => (p.registryType === 'npm' ? { ...p, version } : p)),
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { version } = JSON.parse(readFileSync(new URL('package.json', root), 'utf8'))
  const path = new URL('server.json', root)
  const next = syncServerJson(JSON.parse(readFileSync(path, 'utf8')), version)
  writeFileSync(path, JSON.stringify(next, null, 2) + '\n')
}
