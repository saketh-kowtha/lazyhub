import { afterEach, describe, it, expect, vi } from 'vitest'
import { runDoctor } from './index.js'
import { checkGh } from './gh.js'
import { checkCoverage, formatCoverageReport } from './coverage.js'
import { resolveCurrentRepo } from '../../executor/activity.js'
import { formatAiReport } from './ai.js'

// gh, the coverage queries and repo resolution are stubbed: no gh process or network. The config
// check is real and reads the hermetic temp HOME (setup-hermetic.js), never ~/.config/lazyhub.
vi.mock('./gh.js', () => ({ checkGh: vi.fn() }))
vi.mock('./coverage.js', () => ({ checkCoverage: vi.fn(), formatCoverageReport: vi.fn() }))
vi.mock('../../executor/activity.js', () => ({ resolveCurrentRepo: vi.fn() }))
vi.mock('./ai.js', () => ({ formatAiReport: vi.fn() }))

afterEach(() => vi.resetAllMocks())

function sink() {
  const chunks = []
  return { write: s => { chunks.push(s) }, text: () => chunks.join('') }
}

const ghOk = { ok: true, checks: [{ ok: true, label: 'gh installed (2.40.0)' }, { ok: true, label: 'Logged in to github.com' }] }
const ghLoggedOut = { ok: false, checks: [{ ok: true, label: 'gh installed (2.40.0)' }, { ok: false, label: 'You are not signed in to GitHub.; Run: gh auth login' }] }

function stubCoverage() {
  checkCoverage.mockImplementation(async ({ repo }) => ({ repo }))
  formatCoverageReport.mockImplementation((report, { json }) => json ? `${JSON.stringify(report)}\n` : `coverage for ${report.repo}\n`)
}

describe('runDoctor', () => {
  it('rejects --json with both --config and --coverage instead of emitting two documents', async () => {
    const out = sink()
    const err = sink()
    expect(await runDoctor(['--config', '--coverage', '--json'], out, err)).toBe(2)
    // stdout carries exactly one JSON error document (#825), never two reports
    expect(JSON.parse(out.text())).toMatchObject({ schema_version: 1, error: { code: 'INVALID_ARGUMENTS', class: 'invalid_args' } })
    expect(err.text()).toMatch(/not both/)
    expect(checkGh).not.toHaveBeenCalled()
    expect(checkCoverage).not.toHaveBeenCalled()
  })

  it('--help / -h print the real options and exit codes without running any check', async () => {
    for (const flag of ['--help', '-h']) {
      const out = sink()
      expect(await runDoctor([flag], out, sink())).toBe(0)
      for (const word of ['--config', '--coverage', '--ai', '--repo', '--json', 'exactly one report', 'Exit codes']) expect(out.text()).toContain(word)
    }
    expect(checkGh).not.toHaveBeenCalled()
  })
})

describe('runDoctor arguments', () => {
  it('rejects a bare --repo, a repeated --repo and unknown flags with exit 2 instead of ignoring them', async () => {
    const cases = [
      [['--coverage', '--repo'], '--repo needs owner/name'],
      [['--coverage', '--repo', '--json'], '--repo needs owner/name'],
      [['--coverage', '--repo='], '--repo needs owner/name'],
      [['--coverage', '--repo', 'a/b', '--repo', 'c/d'], '--repo may be given only once'],
      [['--repo', 'octo/cat'], '--repo applies only to --coverage'],
      [['--covrage'], 'unknown argument: --covrage'],
      [['--ai', '--json'], '--ai has no --json form'],
    ]
    for (const [argv, message] of cases) {
      const out = sink()
      const err = sink()
      expect(await runDoctor(argv, out, err), argv.join(' ')).toBe(2)
      // stdout stays empty, except that --json gets its one JSON error document (#825)
      if (argv.includes('--json')) expect(JSON.parse(out.text())).toMatchObject({ schema_version: 1, error: { code: 'INVALID_ARGUMENTS', message: expect.stringContaining(message) } })
      else expect(out.text()).toBe('')
      expect(err.text()).toContain(message)
    }
    expect(checkGh).not.toHaveBeenCalled()
    expect(checkCoverage).not.toHaveBeenCalled()
    expect(resolveCurrentRepo).not.toHaveBeenCalled()
  })
})

describe('runDoctor AI report', () => {
  it('--ai prints the AI provider report and skips the config check', async () => {
    formatAiReport.mockResolvedValue('AI providers\n  codex: ready\n')
    const out = sink()
    expect(await runDoctor(['--ai'], out, sink())).toBe(0)
    expect(out.text()).toBe('AI providers\n  codex: ready\n')
    expect(checkGh).not.toHaveBeenCalled()
  })

  it('--config --ai prints both reports', async () => {
    checkGh.mockResolvedValue(ghOk)
    formatAiReport.mockResolvedValue('AI providers\n')
    const out = sink()
    expect(await runDoctor(['--config', '--ai'], out, sink())).toBe(0)
    expect(out.text()).toContain('✓ Logged in to github.com')
    expect(out.text()).toMatch(/\nAI providers\n$/)
  })
})

describe('runDoctor config report (default)', () => {
  it('with no options runs the config and gh checks, lists both, and points at --coverage', async () => {
    checkGh.mockResolvedValue(ghOk)
    const out = sink()
    expect(await runDoctor([], out, sink())).toBe(0)
    const text = out.text()
    expect(text).toMatch(/Config file: .*lazyhub\.toml/)
    expect(text).toContain('✓ No config file yet; defaults are in use')
    expect(text).toContain('✓ gh installed (2.40.0)')
    expect(text).toContain('✓ Logged in to github.com')
    expect(text).toContain('Tip: run `lazyhub doctor --coverage`')
    expect(checkCoverage).not.toHaveBeenCalled()
  })

  it('exits 1 and marks the failing check when gh is not logged in', async () => {
    checkGh.mockResolvedValue(ghLoggedOut)
    const out = sink()
    expect(await runDoctor(['--config'], out, sink())).toBe(1)
    expect(out.text()).toContain('✗ You are not signed in to GitHub.; Run: gh auth login')
  })

  it('--json emits one parseable document with the gh checks merged in and no tip', async () => {
    checkGh.mockResolvedValue(ghLoggedOut)
    const out = sink()
    expect(await runDoctor(['--json'], out, sink())).toBe(1)
    const report = JSON.parse(out.text())
    expect(report.ok).toBe(false)
    expect(report.checks.map(c => c.label)).toEqual(expect.arrayContaining(['gh installed (2.40.0)', 'You are not signed in to GitHub.; Run: gh auth login']))
    expect(out.text()).not.toContain('Tip:')
  })
})

describe('runDoctor coverage report', () => {
  it('--coverage --repo owner/name reports that repository and skips the config check', async () => {
    stubCoverage()
    const out = sink()
    expect(await runDoctor(['--coverage', '--repo', 'octo/hello.world'], out, sink())).toBe(0)
    expect(checkCoverage).toHaveBeenCalledWith({ repo: 'octo/hello.world' })
    expect(out.text()).toBe('coverage for octo/hello.world\n')
    expect(checkGh).not.toHaveBeenCalled()
    expect(resolveCurrentRepo).not.toHaveBeenCalled()
  })

  it('accepts --repo=owner/name and passes --json through', async () => {
    stubCoverage()
    const out = sink()
    expect(await runDoctor(['--coverage', '--json', '--repo=octo/cat'], out, sink())).toBe(0)
    expect(JSON.parse(out.text())).toEqual({ repo: 'octo/cat' })
  })

  it('falls back to the current directory repository when --repo is not given', async () => {
    stubCoverage()
    resolveCurrentRepo.mockResolvedValue('octo/from-cwd')
    const out = sink()
    expect(await runDoctor(['--coverage'], out, sink())).toBe(0)
    expect(checkCoverage).toHaveBeenCalledWith({ repo: 'octo/from-cwd' })
  })

  it('rejects a --repo that is not owner/name with exit 2 before querying GitHub', async () => {
    for (const argv of [['--coverage', '--repo', 'just-a-name'], ['--coverage', '--repo=a/b/c'], ['--coverage', '--repo', 'owner/name;rm']]) {
      const err = sink()
      expect(await runDoctor(argv, sink(), err), argv.join(' ')).toBe(2)
      expect(err.text()).toBe('lazyhub doctor: --repo must be owner/name\n')
    }
    expect(checkCoverage).not.toHaveBeenCalled()
  })

  it('exits 1 with one cleaned error line when the report cannot be produced', async () => {
    resolveCurrentRepo.mockRejectedValue(new Error('could not determine repository\u001b[2J; pass --repo owner/name'))
    const out = sink()
    const err = sink()
    expect(await runDoctor(['--coverage'], out, err)).toBe(1)
    expect(out.text()).toBe('')
    expect(err.text()).toMatch(/^lazyhub doctor: could not determine repository.*pass --repo owner\/name\n$/)
    expect(err.text()).not.toContain('\u001b')
  })

  it('--config --coverage runs both reports, without the --coverage tip', async () => {
    checkGh.mockResolvedValue(ghOk)
    stubCoverage()
    const out = sink()
    expect(await runDoctor(['--config', '--coverage', '--repo', 'octo/cat'], out, sink())).toBe(0)
    expect(out.text()).toContain('✓ Logged in to github.com')
    expect(out.text()).toContain('coverage for octo/cat')
    expect(out.text()).not.toContain('Tip:')
  })

  it('a passing coverage report does not hide a failed config check', async () => {
    checkGh.mockResolvedValue(ghLoggedOut)
    stubCoverage()
    expect(await runDoctor(['--config', '--coverage', '--repo', 'octo/cat'], sink(), sink())).toBe(1)
  })
})
