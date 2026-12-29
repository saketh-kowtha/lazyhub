import { describe, expect, it } from 'vitest'
import { ERROR_CLASSES, errorClass, githubFailureError, jsonErrorLine } from './error-class.js'
import { ERROR_CODES } from './index.js'

describe('errorClass (#825)', () => {
  it.each([
    ['GITHUB_ERROR', 'not_signed_in', 'auth'],
    ['GITHUB_ERROR', 'sso', 'auth'],
    ['GITHUB_ERROR', 'scope', 'forbidden'],
    ['GITHUB_ERROR', 'forbidden', 'forbidden'],
    ['GITHUB_ERROR', 'not_found', 'not_found'],
    ['GITHUB_ERROR', 'repo_not_found', 'not_found'],
    ['GITHUB_ERROR', 'rate_limit', 'rate_limited'],
    ['GITHUB_ERROR', 'secondary_limit', 'rate_limited'],
    ['GITHUB_ERROR', 'offline', 'network'],
    ['GITHUB_ERROR', 'wrong_host', 'invalid_args'],
    ['GITHUB_ERROR', 'gh_missing', 'internal'],
    ['GITHUB_ERROR', 'unknown', 'internal'],
    ['GITHUB_ERROR', undefined, 'internal'],
    ['SETUP', undefined, 'auth'],
    ['UNKNOWN_TOOL', undefined, 'invalid_args'],
    ['SOMETHING_NEW', 'never_seen_kind', 'internal'],
  ])('%s + kind %s -> %s', (code, kind, expected) => {
    expect(errorClass(code, kind)).toBe(expected)
  })

  it('every existing INVALID_* code is invalid_args and every class is in the stable list', () => {
    for (const code of Object.values(ERROR_CODES)) expect(ERROR_CLASSES).toContain(errorClass(code))
    for (const code of Object.values(ERROR_CODES).filter(c => c.startsWith('INVALID_'))) expect(errorClass(code)).toBe('invalid_args')
  })

  it('githubFailureError classifies a gh failure through classifyGhFailure and cleans the text', () => {
    const e = githubFailureError({ message: 'HTTP 404: Not Found', stderr: 'gh: Not Found (HTTP 404)\u001b[31m', exitCode: 1, args: ['api', 'repos/o/r/pulls/9'] })
    expect(e).toMatchObject({ code: 'GITHUB_ERROR', class: 'not_found', kind: expect.stringMatching(/not_found/) })
    expect(JSON.stringify(e)).not.toContain('\u001b')
  })

  it('jsonErrorLine is one line of {schema_version, error:{code, class, message}}', () => {
    const line = jsonErrorLine('INVALID_ARGUMENTS', 'bad\u001b[31m flag')
    expect(line.endsWith('\n')).toBe(true)
    expect(JSON.parse(line)).toEqual({ schema_version: 1, error: { code: 'INVALID_ARGUMENTS', class: 'invalid_args', message: 'bad flag' } })
  })
})
