/**
 * src/components/AIAssistant.jsx — AI assistant overlay
 *
 * Full-screen content-area overlay triggered by Ctrl+A.
 * Shows conversation history, a single-line prompt, and handles
 * navigation prompts inline. Read-only: model-proposed writes are disabled (B-64).
 */

import React, { useState, useEffect, useRef, useCallback, useContext } from 'react'
import { Box, Text } from 'ink'
import { useInput } from '../hooks/useSafeInput.js'
import { effectiveHintKey, matchesAction } from '../config/actions.js'
import { useTheme } from '../theme.js'
import { useKeyScope } from '../keyscope.js'
import { AppContext } from '../context.js'
import { Spinner } from './Spinner.jsx'
import { TextInput, sanitize } from '../utils.js'
import { runAssistantTurn } from '../ai-assistant.js'

const PHASE = Object.freeze({
  IDLE:      'idle',
  THINKING:  'thinking',
})

function fmtTime(date) {
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false })
}

// ─── Single message row ───────────────────────────────────────────────────────

function MessageRow({ msg }) {
  const { t } = useTheme()

  const roleLabel  = msg.role === 'user' ? ' You' : msg.role === 'system' ? ' Lzy' : '  AI'
  const roleColor  = msg.role === 'user'   ? t.ui.selected
                   : msg.role === 'system' ? t.ui.muted
                   : t.ci.pass
  const timeStr    = fmtTime(msg.timestamp)

  return (
    <Box flexDirection="column" marginBottom={0}>
      <Box>
        <Text color={t.ui.dim}>{timeStr} </Text>
        <Text color={roleColor} bold>{roleLabel}  </Text>
        <Box flexGrow={1}>
          <Text color={msg.role === 'system' ? t.ui.muted : undefined} wrap="wrap">
            {sanitize(msg.text || '')}
          </Text>
        </Box>
      </Box>
    </Box>
  )
}

// ─── Main component ───────────────────────────────────────────────────────────

export function AIAssistant({ repo, pane, selectedItem, onClose, onNavigate, aiConfig, rows }) {
  useKeyScope('overlay')
  const { t } = useTheme()

  const [messages,        setMessages]        = useState([])
  const [inputText,       setInputText]       = useState('')
  const [phase,           setPhase]           = useState(PHASE.IDLE)
  const [navPrompt,       setNavPrompt]       = useState(null)
  const [scrollOffset,    setScrollOffset]    = useState(0)
  const [thinkingStatus,  setThinkingStatus]  = useState('thinking…')

  // Raw Claude API message array — kept in ref to avoid triggering re-renders
  const conversationRef = useRef([])
  const abortRef        = useRef(null)

  // Cancel any in-flight model request when the overlay unmounts
  useEffect(() => () => abortRef.current?.abort(), [])

  // Block all background key handlers while AI overlay is open

  // Rows available for the message area (header=1, input=3, margins)
  const msgAreaRows = Math.max(2, rows - 5)
  const maxOffset   = Math.max(0, messages.length - msgAreaRows)

  // Auto-scroll to bottom on new message
  useEffect(() => {
    setScrollOffset(Math.max(0, messages.length - msgAreaRows))
  }, [messages.length, msgAreaRows])

  // ─── Key handler ─────────────────────────────────────────────────────────
  useInput((input, key) => {
    if (phase === PHASE.THINKING) {
      if (key.escape) abortRef.current?.abort()
      return
    }

    // Navigation prompt takes priority
    if (navPrompt) {
      if (matchesAction('dialog.yes', input, key) || matchesAction('dialog.confirm', input, key)) {
        const nav = navPrompt
        setNavPrompt(null)
        onNavigate(nav)
        return
      }
      if (matchesAction('dialog.no', input, key)) { setNavPrompt(null); return }
      return
    }

    if (matchesAction('dialog.cancel', input, key)) { onClose(); return }

    // Scroll bindings avoid plain j/k/g/G — those are typed into the prompt.
    if (matchesAction('dialog.filter-down', input, key)) { setScrollOffset(s => Math.min(s + 1, maxOffset)); return }
    if (matchesAction('dialog.filter-up', input, key)) { setScrollOffset(s => Math.max(0, s - 1));         return }
    if (matchesAction('assistant.scroll-end', input, key)) { setScrollOffset(maxOffset); return }
    if (matchesAction('assistant.scroll-top', input, key) || (key.ctrl && input === 'g')) { setScrollOffset(0);         return }
  })

  // ─── Submit message ───────────────────────────────────────────────────────
  const submitMessage = useCallback(async () => {
    const text = inputText.trim()
    if (!text || phase !== PHASE.IDLE) return

    const userMsg = { role: 'user', text, timestamp: new Date() }
    setMessages(prev => [...prev, userMsg])
    setInputText('')
    setThinkingStatus('thinking…')
    setPhase(PHASE.THINKING)

    const controller = new AbortController()
    abortRef.current = controller

    let result
    try {
      result = await runAssistantTurn({
        messages:    conversationRef.current,
        userMessage: text,
        repo,
        ctx:         { repo, pane, selectedItem },
        aiConfig,
        onStatus:    (msg) => setThinkingStatus(msg),
        signal:      controller.signal,
      })
    } catch (err) {
      setMessages(prev => [...prev, { role: 'system', text: `Error: ${err.message}`, timestamp: new Date() }])
      setPhase(PHASE.IDLE)
      return
    }

    conversationRef.current = result.messages || conversationRef.current

    switch (result.type) {
      case 'error':
        setMessages(prev => [...prev, { role: 'system', text: result.text, timestamp: new Date() }])
        setPhase(PHASE.IDLE)
        break

      case 'navigate':
        if (result.text) {
          setMessages(prev => [...prev, { role: 'assistant', text: result.text, timestamp: new Date() }])
        }
        setNavPrompt(result.navigate)
        setPhase(PHASE.IDLE)
        break

      default: // 'answer'
        setMessages(prev => [...prev, { role: 'assistant', text: result.text, timestamp: new Date() }])
        setPhase(PHASE.IDLE)
        break
    }
  }, [inputText, phase, repo, pane, selectedItem, aiConfig])

  // ─── Render ───────────────────────────────────────────────────────────────
  const provider  = aiConfig?.provider || 'anthropic'
  const hasApiKey = provider === 'ollama'
    // Ollama is always keyless
    ? true
    : provider === 'openai'
      // Only block if using default OpenAI endpoint with no key; custom URLs are fine keyless
      ? !!(aiConfig?.openaiApiKey) || (aiConfig?.openaiBaseUrl || 'https://api.openai.com/v1') !== 'https://api.openai.com/v1'
      : !!(aiConfig?.anthropicApiKey)

  const startIdx = Math.min(scrollOffset, Math.max(0, messages.length - msgAreaRows))
  const visibleMessages = messages.slice(startIdx, startIdx + msgAreaRows)
  const inputFocused = phase === PHASE.IDLE && !navPrompt && hasApiKey

  return (
    <Box flexDirection="column" flexGrow={1} borderStyle="round" borderColor={t.ui.selected}>

      {/* ── Header ── */}
      <Box paddingX={1} justifyContent="space-between">
        <Text color={t.ui.selected} bold>AI Assistant</Text>
        <Text color={t.ui.dim}>
          {repo ? `${repo}  ·  ` : ''}{pane}{selectedItem ? ` #${selectedItem.number}` : ''}
          {'  [Esc] close'}
        </Text>
      </Box>

      {/* ── Message history ── */}
      <Box flexDirection="column" flexGrow={1} overflow="hidden" paddingX={1}>
        {messages.length === 0 ? (
          <Box flexDirection="column" gap={0}>
            <Text color={t.ui.dim}>Ask anything about this repo. Examples:</Text>
            <Text color={t.ui.dim}>  · how many open PRs does @alice have?</Text>
            <Text color={t.ui.dim}>  · show me failing CI checks on PR 42</Text>
            <Text color={t.ui.dim}>  · take me to the actions pane</Text>
          </Box>
        ) : (
	          visibleMessages.map((msg, i) => (
	            <Box key={`${msg.timestamp.getTime()}-${i}`}>
	              <MessageRow msg={msg} />
	            </Box>
	          ))
        )}
      </Box>

      {/* ── Nav prompt ── */}
      {navPrompt && (
        <Box
          paddingX={2} paddingY={0}
          borderStyle="single"
          borderColor={t.ui.selected}
          borderTop={true} borderBottom={false} borderLeft={false} borderRight={false}
        >
          <Text color={t.ui.selected}>
            Navigate to <Text bold>{navPrompt.pane}</Text>
            {navPrompt.itemNumber ? <Text bold> #{navPrompt.itemNumber}</Text> : null}
            {'?  '}
          </Text>
          <Text color={t.ui.dim}>[y/Enter] go  [n/Esc] cancel</Text>
        </Box>
      )}

      {/* ── Input / status bar ── */}
      <Box
        paddingX={1}
        borderStyle="single"
        borderTop={true} borderBottom={false} borderLeft={false} borderRight={false}
        borderColor={t.ui.border}
      >
        {phase === PHASE.THINKING ? (
          <Spinner label={thinkingStatus} />
        ) : !hasApiKey ? (
          <Text color={t.ci.fail}>
            {/* No key opens Settings from here: the overlay owns the keyboard (#485, the hint said S). */}
            {`No API key: close with ${effectiveHintKey('dialog.cancel') ?? 'Esc'}, then open Settings (${effectiveHintKey('app.settings') ?? ','}) → AI Provider`}
          </Text>
        ) : (
          <Box flexGrow={1}>
            <Text color={t.ui.muted}>&gt; </Text>
            <TextInput
              value={inputText}
              onChange={setInputText}
              placeholder="Ask a question or give a command…"
              focus={inputFocused}
              onEnter={submitMessage}
            />
          </Box>
        )}
      </Box>

    </Box>
  )
}
