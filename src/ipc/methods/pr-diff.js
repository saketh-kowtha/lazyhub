import { t } from '../validate.js'
import { guarded } from '../reads.js'
import { LIMITS, badParam, capPatch, isRepoRelativePath, okData } from '../read-model.js'

/**
 * The patch of ONE changed file (D3.5: repo-relative path, compared against GitHub's file list, no local file read).
 * The patch is capped at LIMITS.PR_DIFF_MAX_BYTES (256 KiB, cut at a line boundary, `truncated: true`).
 */
export default {
  name: 'pr-diff',
  since: 1,
  write: false,
  params: { pr: t.int(), path: t.string({ min: 1, max: 1024 }) },
  limits: { maxPatchBytes: LIMITS.PR_DIFF_MAX_BYTES },
  response: ['ok', 'data', 'error'],
  run: (params, ctx) => {
    if (!isRepoRelativePath(params.path)) return badParam('path')
    return guarded(ctx.reads, async (repo, gh) => {
      const file = await gh.getPRFilePatch(repo, params.pr, params.path)
      const capped = file.patch ? capPatch(file.patch) : { patch: '', truncated: false, bytes: 0 }
      return okData({
        pr: params.pr,
        path: params.path,
        status: file.status,
        oldPath: file.oldPath,
        additions: file.additions,
        deletions: file.deletions,
        headSha: file.headSha ?? null,
        patch: file.patch ? capped.patch : null,
        truncated: capped.truncated,
        patchBytes: capped.bytes,
      })
    })
  },
}
