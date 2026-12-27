// @ts-nocheck
/**
 * New PR form state, branch validation, editor, and submission lifecycle.
 */
import { logSwallowed } from '../../contain.js'
import { useState, useEffect, useCallback, useRef } from 'react'
import { editTextInEditor } from '../../services/platform.js'
import { useKeymapInput } from '../../config/keymap.js'
import { matchesAction } from '../../config/actions.js'
import { getRemoteBranch, compareBranches, getRepoInfo } from '../../executor.js'
import { createPRDeclared } from '../../data/mutations/prs.js'
import { findLocalCheckout, currentBranch as gitCurrentBranch, unpushedCommits, push, noLocalCheckoutMessage } from '../../services/git.js'

const FIELDS = ['title', 'head', 'base', 'body']

/**
 * Manage the new PR form and its existing keyboard-driven workflow.
 * @param {object} root0 dialog callbacks and repository
 * @param {string} root0.repo repository name
 * @param {Function} root0.onClose close the dialog
 * @param {Function} [root0.onCreated] refresh after creation
 */
export function useNewPRForm({ repo, onClose, onCreated }) {
  const [form, setForm]         = useState({ title: '', head: '', base: '', body: '' })
  const [activeField, setActive] = useState(0)   // index into FIELDS

  // Current-branch suggestion
  const [currentBranch, setCurrentBranch] = useState(null)
  const [showBranchHint, setShowBranchHint] = useState(false)

  // Head validation
  const [headValidating, setHeadValidating] = useState(false)
  const [headStatus, setHeadStatus]         = useState(null)
  const [headInfo, setHeadInfo]             = useState(null)
  const lastValidatedHead = useRef('')

  // Base validation
  const [baseValidating, setBaseValidating] = useState(false)
  const [baseStatus, setBaseStatus]         = useState(null)
  const lastValidatedBase = useRef('')

  // Sub-screens
  const [screen, setScreen] = useState('form')
  // 'form' | 'push-required' | 'unpushed-commits' | 'pushing' | 'no-diff' | 'submitting'

  const [submitError, setSubmitError] = useState(null)

  // The clone of `repo` that branch hints and pushes use (#471, #479): a promise of the checkout, or of
  // null when this directory is not a clone of the repo, in which case nothing local is read or pushed.
  const localReady = useRef(null)
  if (localReady.current === null) {
    localReady.current = findLocalCheckout(repo).catch(() => null)
  }

  // ── On mount: detect current branch + default base ──────────────────────────
  useEffect(() => {
    localReady.current.then(found => (found ? gitCurrentBranch(found.dir) : null)).then(branch => {
      setCurrentBranch(branch || null)
      if (branch) setShowBranchHint(true)
    }).catch(err => logSwallowed('prs.new.current-branch', err))

    getRepoInfo(repo).then(info => {
      const defBranch = info?.defaultBranchRef?.name
      if (defBranch) {
        setForm(f => ({ ...f, base: f.base || defBranch }))
        validateBase(defBranch)
      }
    }).catch(err => logSwallowed('prs.new.repo-info', err))
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  // ── Validation helpers ───────────────────────────────────────────────────────

  const validateHead = useCallback(async (branch, base) => {
    if (!branch || branch === lastValidatedHead.current) return
    lastValidatedHead.current = branch
    setHeadValidating(true)
    setHeadStatus(null)
    setHeadInfo(null)
    try {
      const remote = await getRemoteBranch(repo, branch)
      if (!remote) {
        setHeadStatus('not-in-remote')
      } else {
        const found = await localReady.current
        const [unpushed, comparison] = await Promise.all([
          found ? unpushedCommits(found.dir, found.remote, branch) : Promise.resolve(null),
          base ? compareBranches(repo, base, branch) : Promise.resolve(null),
        ])
        if (comparison && comparison.ahead_by === 0 && !unpushed?.length) {
          setHeadStatus('no-diff')
          setHeadInfo({ comparison })
        } else if (unpushed?.length > 0) {
          setHeadStatus('unpushed')
          setHeadInfo({ unpushed, comparison })
        } else {
          setHeadStatus('clean')
          setHeadInfo({ comparison })
        }
      }
    } catch (err) {
      logSwallowed('prs.new.head-check', err)
      setHeadStatus('error')
    } finally {
      setHeadValidating(false)
    }
  }, [repo])

  const validateBase = useCallback(async (branch) => {
    if (!branch || branch === lastValidatedBase.current) return
    lastValidatedBase.current = branch
    setBaseValidating(true)
    setBaseStatus(null)
    try {
      const remote = await getRemoteBranch(repo, branch)
      setBaseStatus(remote ? 'exists' : 'not-found')
    } catch (err) {
      logSwallowed('prs.new.base-check', err)
      setBaseStatus('not-found')
    } finally {
      setBaseValidating(false)
    }
  }, [repo])

  // ── Field navigation ─────────────────────────────────────────────────────────

  const goNext = useCallback(() => {
    setActive(f => {
      const next = Math.min(FIELDS.length - 1, f + 1)
      // Trigger validation when leaving head or base
      if (FIELDS[f] === 'head' && form.head) validateHead(form.head, form.base)
      if (FIELDS[f] === 'base' && form.base) validateBase(form.base)
      return next
    })
  }, [form.head, form.base, validateHead, validateBase])

  const goPrev = useCallback(() => {
    setActive(f => Math.max(0, f - 1))
  }, [])

  // ── Push helpers ─────────────────────────────────────────────────────────────

  const doPush = useCallback(async () => {
    setScreen('pushing')
    try {
      const found = await localReady.current
      if (!found) throw new Error(noLocalCheckoutMessage(repo))
      await push(found.dir, found.remote, form.head)
      // Re-validate after push
      lastValidatedHead.current = ''
      setScreen('form')
      validateHead(form.head, form.base)
    } catch (err) {
      setScreen('form')
      setSubmitError(`Push failed: ${err.message}`)
      setTimeout(() => setSubmitError(null), 5000)
    }
  }, [form.head, form.base, validateHead, repo])

  // ── Submit ───────────────────────────────────────────────────────────────────

  const doSubmit = useCallback(async () => {
    if (!form.title.trim()) { setSubmitError('Title is required'); return }
    if (!form.head.trim())  { setSubmitError('Head branch is required'); setActive(1); return }
    if (!form.base.trim())  { setSubmitError('Base branch is required'); setActive(2); return }
    if (headStatus === 'not-in-remote') {
      setScreen('push-required')
      return
    }
    if (baseStatus === 'not-found') {
      setSubmitError(`Base branch '${form.base}' does not exist on GitHub`)
      setActive(2)
      return
    }
    setScreen('submitting')
    try {
      await createPRDeclared(repo, {
        title: form.title.trim(),
        head:  form.head.trim(),
        base:  form.base.trim(),
        body:  form.body.trim() || undefined,
      })
      if (onCreated) onCreated()
      onClose()
    } catch (err) {
      setScreen('form')
      setSubmitError(err.message)
      setTimeout(() => setSubmitError(null), 6000)
    }
  }, [form, repo, headStatus, baseStatus, onClose, onCreated])

  // ── Open editor ──────────────────────────────────────────────────────────────

  const openEditor = useCallback(() => {
    const { ok, text } = editTextInEditor(form.body || '', { filename: 'pr-body.md', altScreen: false })
    if (ok) setForm(f => ({ ...f, body: text }))
  }, [form.body])

  const changeField = (name, value) => {
    setForm(f => ({ ...f, [name]: value }))
    if (name === 'head') {
      setHeadStatus(null)
      lastValidatedHead.current = ''
    } else if (name === 'base') {
      setBaseStatus(null)
      lastValidatedBase.current = ''
    }
  }

  // ── Keyboard ──────────────────────────────────────────────────────────────────

  useKeymapInput((input, key) => {
    // Sub-screens handled by their own components — only handle form screen here
    if (screen !== 'form' && screen !== 'submitting') return

    if (key.escape) { onClose(); return }

    // Current-branch hint: [y] to accept, [n] to skip
    if (showBranchHint && FIELDS[activeField] === 'head' && !form.head) {
      if (matchesAction('dialog.yes', input, key)) {
        setForm(f => ({ ...f, head: currentBranch }))
        setShowBranchHint(false)
        validateHead(currentBranch, form.base)
        return
      }
      if (matchesAction('dialog.no', input, key)) {
        setShowBranchHint(false)
        return
      }
    }

    if (matchesAction('dialog.prev-field', input, key)) { goPrev(); return }
    if (matchesAction('dialog.next-field', input, key)) { goNext(); return }

    // Ctrl+Enter OR Ctrl+G — Ctrl+Enter is indistinguishable from Enter on macOS terminals
    if ((key.return && key.ctrl) || matchesAction('dialog.submit', input, key)) { doSubmit(); return }

    // [p] trigger push whenever head branch has issues — available from any field
    // NOTE: must be checked before field-level text editing so 'p' is not typed into inputs
    if (matchesAction('new-pr.push', input, key)) {
      if (headStatus === 'not-in-remote') { setScreen('push-required'); return }
      if (headStatus === 'unpushed')      { setScreen('unpushed-commits'); return }
    }

    // Field-level editing
    const fieldName = FIELDS[activeField]
    // Use Ctrl+E for editor to avoid 'e' key hijacking
    if (fieldName === 'body' && matchesAction('dialog.editor', input, key)) {
      openEditor();
      return
    }

    if (key.return && fieldName !== 'body') { goNext(); return }

    // Text editing is now handled by TextInput components for title, head, base
    // For body (multiline), we still do basic appending if not using editor
    if (fieldName === 'body' && headStatus !== 'not-in-remote' && headStatus !== 'unpushed') {
      if (key.backspace || key.delete) {
        setForm(f => ({ ...f, body: (f.body || '').slice(0, -1) }))
        return
      }
      if (input && !key.ctrl && !key.meta) {
        setForm(f => ({ ...f, body: (f.body || '') + input }))
      }
    }
  })

  return {
    form, activeField: FIELDS[activeField], currentBranch, showBranchHint,
    headValidating, headStatus, headInfo, baseValidating, baseStatus,
    screen, submitError, changeField, goNext, doPush,
    returnToForm: () => setScreen('form'),
    skipPush: () => { setHeadStatus('clean'); setScreen('form') },
  }
}
