import { isLockfile, isGeneratedOutput } from './story/classify.js'
import { isGenerated } from './collisions/engine.js'

/** Estimate 20 changed lines/minute plus 15 seconds per included file.
 * @param {Array<{path: string, additions: number, deletions: number}>} files
 * @param {string[]} [extra] additional generated file patterns
 * @param {any} [previous] totals from earlier cursor pages
 */
export function estimateReview(files, extra = [], previous = {}) {
  let { lines = 0, files: count = 0, generated = 0, locks = 0 } = previous
  for (const file of files) {
    if (!file || typeof file.path !== 'string' || !file.path) return null
    const { path, additions, deletions } = file
    if (isLockfile(path)) locks++
    else if (isGeneratedOutput(path) || path === 'docs/FILE_MAP.md' || isGenerated(path, extra)) generated++
    else {
      if (!Number.isSafeInteger(additions) || additions < 0 || !Number.isSafeInteger(deletions) || deletions < 0) return null
      lines += additions + deletions
      count++
    }
  }
  const minutes = count ? Math.max(1, Math.round(lines / 20 + count / 4)) : 0
  return { lines, files: count, generated, locks, minutes }
}

/** Keep both exclusion counts visible on narrow terminals.
 * @param {ReturnType<typeof estimateReview>} stats
 * @param {number} width
 */
export function estimateText(stats, width) {
  if (!stats) return 'estimate incomplete'
  const { lines, files, generated, locks, minutes } = stats
  const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`
  const full = [plural(lines, 'line'), plural(files, 'file'), `~${minutes} min`]
  if (generated) full.push(`${generated} generated`)
  if (locks) full.push(plural(locks, 'lockfile'))
  const text = 'estimate ' + full.join(' · ')
  if (text.length <= width) return text
  const compact = [`${lines}L`, `${files}F`, `~${minutes}m`]
  if (generated) compact.push(`${generated} gen`)
  if (locks) compact.push(`${locks} lock`)
  return 'estimate ' + compact.join(' · ')
}
