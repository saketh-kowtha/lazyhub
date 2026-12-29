import { beforeEach, describe, expect, it, vi } from 'vitest'

const execa = vi.fn()
vi.mock('execa', () => ({ execa: (...a) => execa(...a) }))

const { runInherited } = await import('./platform.js')

beforeEach(() => execa.mockReset())

describe('runInherited (#892)', () => {
  it('runs the program with an argument array, the terminal stdio and no shell, and returns its exit code', async () => {
    execa.mockResolvedValue({ exitCode: 4 })
    expect(await runInherited('brew', ['upgrade', 'lazyhub'])).toEqual({ exitCode: 4 })
    expect(execa).toHaveBeenCalledWith('brew', ['upgrade', 'lazyhub'], { stdio: 'inherit', reject: false })
    expect(execa.mock.calls[0][2].shell).toBeUndefined()
  })

  it('throws when the program cannot be started', async () => {
    execa.mockResolvedValue({ exitCode: undefined, shortMessage: 'spawn brew ENOENT' })
    await expect(runInherited('brew', [])).rejects.toThrow(/ENOENT/)
  })
})
