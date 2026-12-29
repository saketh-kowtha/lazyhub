/**
 * #892: the Promote workflow marks the GitHub release as latest (the update notice reads it), the
 * release code names its threats, and the one telemetry exception is written down.
 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const read = rel => readFileSync(new URL(rel, import.meta.url), 'utf8')

describe('Promote workflow', () => {
  const yml = read('../../.github/workflows/promote.yml')

  it('marks the release non-prerelease and Latest, after the npm dist-tag moves and the tap is verified, from a version input', () => {
    const tag = yml.indexOf('node scripts/homebrew-formula.mjs check --wait')
    expect(yml.indexOf('npm dist-tag add')).toBeGreaterThan(-1)
    const edit = yml.indexOf('gh release edit "v$VERSION"')
    expect(tag).toBeGreaterThan(-1)
    expect(edit).toBeGreaterThan(tag)
    expect(yml).toMatch(/gh release edit "v\$VERSION" --repo "\$GITHUB_REPOSITORY" --prerelease=false --latest/)
    expect(yml).toMatch(/VERSION: \$\{\{ inputs\.version \}\}/)
  })

  it('the step does not run through the already-latest skip, so a rerun repairs the release flag', () => {
    const step = yml.slice(yml.indexOf('- name: Mark the GitHub release as latest'), yml.length)
    expect(step).not.toMatch(/\bif:/)
    expect(step).toMatch(/GH_TOKEN: \$\{\{ secrets\.GITHUB_TOKEN \}\}/)
  })

  it('has contents: write on the promote job only, and checkout does not keep the token', () => {
    expect(yml).toMatch(/^permissions: \{\}/m)
    expect(yml.match(/^\s+contents: write/gm)).toHaveLength(1)
    expect(yml).toMatch(/persist-credentials: false/)
  })
})

describe('threat accounting and invariant 6', () => {
  const threats = read('../../docs/THREAT_MODEL.md')
  const section = threats.slice(threats.indexOf('## Update notice and `lazyhub update` (#892)'), threats.indexOf('## AI login mode'))

  it('lists the T-items for the update and release code', () => {
    expect(section.length).toBeGreaterThan(200)
    for (const t of ['T2', 'T12', 'T17', 'T18', 'T19', 'T20']) expect(section).toMatch(new RegExp(`\\b${t}\\b`))
    expect(section).toMatch(/promote\.yml/)
    expect(section).toMatch(/Residual risk/)
  })

  it('AGENTS.md and ARCHITECT_DECISIONS state the exception with its off switches', () => {
    for (const file of ['../../AGENTS.md', '../../docs/ARCHITECT_DECISIONS.md']) {
      const text = read(file)
      const six = text.slice(text.indexOf('6. **No telemetry, ever'), text.indexOf('7. **'))
      expect(six).toContain('latest-release')
      expect(six).toContain('[updates].check = false')
      expect(six).toContain('LAZYHUB_NO_UPDATE_CHECK=1')
    }
  })
})

describe('the update code stays inside the rules', () => {
  it('no raw HTTP and no shell: the check goes through runGh, update runs execa with an array', () => {
    const files = ['./check.js', './state.js', './install.js', '../cli/update.js', '../hooks/useUpdateNotice.js'].map(read).join('\n')
    expect(files).not.toMatch(/\bfetch\(|node:https?|from 'https?'|shell:\s*true|execSync|child_process/)
    expect(read('./check.js')).toMatch(/import \{ runGh \} from '\.\.\/executor\.js'/)
  })
})
