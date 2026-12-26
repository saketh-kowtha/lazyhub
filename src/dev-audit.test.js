import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

// Dev-dependency audit guard (#388): advisories closed in the dev tool chain must not come back
// through a lockfile regeneration or a downgrade. Vitest moved from ^3 to ^4.1.12 to close the
// tinypool, vitest and @vitest/mocker advisories; Vitest 4 keeps Node 20 (engines >=20), which
// Vitest 5 drops.
const root = new URL('../', import.meta.url)
const lock = JSON.parse(readFileSync(new URL('package-lock.json', root), 'utf8'))
const manifest = JSON.parse(readFileSync(new URL('package.json', root), 'utf8'))

const versionsOf = (name) => Object.entries(lock.packages)
  .filter(([path]) => path === `node_modules/${name}` || path.endsWith(`/node_modules/${name}`))
  .map(([, pkg]) => pkg.version)
const cmp = (a, b) => {
  const [x, y] = [a, b].map(v => v.split('-')[0].split('.').map(Number))
  for (let i = 0; i < 3; i += 1) if (x[i] !== y[i]) return x[i] - y[i]
  return 0
}

describe('dev dependency audit (#388)', () => {
  it('no glob in 9.0.0 - 14.0.1 (GHSA-3g3m-2fjr-6pw4)', () => {
    for (const v of versionsOf('glob')) expect(cmp(v, '9.0.0') < 0 || cmp(v, '14.0.2') >= 0, `glob@${v}`).toBe(true)
  })

  it('no minimatch in 7.0.0 - 11.0.7 (GHSA-g3hv-75wg-m249 and the 11.0.7/11.0.8 ReDoS advisories)', () => {
    for (const v of versionsOf('minimatch')) expect(cmp(v, '7.0.0') < 0 || cmp(v, '11.0.8') >= 0, `minimatch@${v}`).toBe(true)
  })

  it('no tinypool below 2.1.2 (GHSA-5gmw-xhrv-c9v3, GHSA-85c8-ppgw-ccpr)', () => {
    for (const v of versionsOf('tinypool')) expect(cmp(v, '2.1.2') >= 0, `tinypool@${v}`).toBe(true)
  })

  it('vitest and @vitest/mocker are at least 4.1.12 (GHSA-82fw-gwwq-j7x9, GHSA-qxg6-89mg-rqv8)', () => {
    const vitest = versionsOf('vitest')
    expect(vitest.length).toBeGreaterThan(0)
    for (const v of vitest) expect(cmp(v, '4.1.12') >= 0, `vitest@${v}`).toBe(true)
    for (const v of versionsOf('@vitest/mocker')) expect(cmp(v, '4.1.12') >= 0, `@vitest/mocker@${v}`).toBe(true)
  })

  it('Vitest and its coverage plugin are declared on the same line, at a patched floor', () => {
    const floor = (range) => range.replace(/^[\^~>=]+/, '')
    for (const name of ['vitest', '@vitest/coverage-v8']) {
      expect(manifest.devDependencies[name], name).toMatch(/^\^4\./)
      expect(cmp(floor(manifest.devDependencies[name]), '4.1.12') >= 0, name).toBe(true)
    }
    expect(versionsOf('@vitest/coverage-v8')).toEqual(versionsOf('vitest'))
  })
})
