/**
 * src/features/prs/diff/ai-review-run.js - one AI review run in the diff (#900 T2).
 *
 * Owns the loading state (provider, start time), the abort controller (Esc cancels and kills the CLI),
 * the result and the error panel's state. "use X once" starts the same review with a ready provider for
 * this run only; nothing is written to the config.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { getAICodeReview, listProviders, AIError } from '../../../ai/index.js'
import { logSwallowed } from '../../../contain.js'
import { matchesAction } from '../../../config/actions.js'
import { MAX_ALTERNATIVES } from './ai-review-panel.js'

/**
 * @param {object} args
 * @param {() => Promise<object>} args.buildRequest resolves the review input ({diff, prTitle, prBody, authorHint})
 * @param {(msg: string, ms?: number) => void} args.flash status line
 * @returns {object}
 */
export function useAIReviewRun({ buildRequest, flash }) {
  const [review, setReview] = useState(null)
  const [loading, setLoading] = useState(null)   // { providerName, startedAt } while a call runs
  const [error, setError] = useState(null)
  const controller = useRef(/** @type {AbortController|null} */ (null))

  // Leaving the diff mid-review stops the call and its CLI.
  useEffect(() => () => { controller.current?.abort() }, [])

  const start = useCallback((useProvider) => {
    if (controller.current) return
    const ac = new AbortController()
    controller.current = ac
    setError(null)
    setLoading({ providerName: null, startedAt: Date.now() })
    let chosen = null
    buildRequest()
      .then(request => getAICodeReview({
        ...request,
        signal: ac.signal,
        useProvider,
        onProvider: p => { chosen = p.displayName; if (!ac.signal.aborted) setLoading(l => (l ? { ...l, providerName: p.displayName } : l)) },
      }))
      .then(result => { if (!ac.signal.aborted) setReview({ ...result, providerName: chosen }) })
      .catch(async (err) => {
        if (ac.signal.aborted || err?.code === 'cancelled') return
        const info = err instanceof AIError
          ? { code: err.code, message: err.message, reason: err.reason, nextStep: err.nextStep, alternatives: err.alternatives, providerName: null }
          : { code: null, message: 'AI review failed', providerName: null }
        if (err instanceof AIError) {
          try {
            const statuses = await listProviders()
            info.statuses = statuses.filter(s => s.id !== 'openai-compatible')
            info.providerName = statuses.find(s => s.id === err.provider)?.displayName || null
          } catch (e) { logSwallowed('ai-review.statuses', e) }
        }
        if (!ac.signal.aborted) setError(info)
      })
      .finally(() => {
        if (controller.current === ac) controller.current = null
        setLoading(null)
      })
  }, [buildRequest])

  const cancel = useCallback(() => {
    const ac = controller.current
    if (!ac) return
    ac.abort()
    controller.current = null
    setLoading(null)
    flash('Review cancelled', 3000)
  }, [flash])

  const close = useCallback(() => { setReview(null); setError(null) }, [])

  /**
   * Keys while a call runs or the error panel is open.
   * @param {string} input
   * @param {object} key
   * @param {{openSettings?: () => void}} [opts]
   * @returns {boolean} whether the key was taken (while the panel is up, every key is)
   */
  const handleKey = (input, key, { openSettings } = {}) => {
    if (loading) {
      if (matchesAction('dialog.cancel', input, key)) cancel()
      return true
    }
    if (!error) return false
    if (matchesAction('dialog.cancel', input, key)) { setError(null); return true }
    if (matchesAction('ai-review.settings', input, key)) { setError(null); openSettings?.(); return true }
    if (matchesAction('ai-review.use-once', input, key)) {
      const alt = error.alternatives?.slice(0, MAX_ALTERNATIVES)[Number(input) - 1]
      if (alt) start(alt.provider)
    }
    return true
  }

  return { review, loading, error, start, cancel, close, handleKey }
}
