/**
 * Shared "final summary" pause: hide tools, inject one plain-text instruction,
 * clean up at turn end, and make sure the user sees something if the model
 * writes its final answer only into a reasoning block.
 */

import { randomUUID } from 'node:crypto'
import { trace } from './trace.js'

function errorMessage(error) {
  return error?.message ?? String(error)
}

function contentHasText(content) {
  return Array.isArray(content) && content.some(block => block?.type === 'text'
    && typeof block.text === 'string' && block.text.trim() !== '')
}

function reasoningText(content) {
  return (Array.isArray(content) ? content : [])
    .filter(block => block?.type === 'reasoning' && typeof block.text === 'string')
    .map(block => block.text)
    .join('\n')
    .trim()
}

export function createFinalSummary(ctx, logger = ctx.logger ?? console) {
  const states = new WeakMap()
  const bySession = new Map()
  const errors = []

  function stateOf(agent) {
    let state = states.get(agent)
    if (state === undefined) {
      state = {
        agent,
        sessionId: agent?.session?.id,
        turn: null,
        restriction: null,
        pendingMessageId: null,
        notice: '',
        notified: false,
      }
      states.set(agent, state)
      if (typeof state.sessionId === 'string') bySession.set(state.sessionId, state)
    }
    return state
  }

  function disposeRestriction(state) {
    const dispose = state.restriction
    state.restriction = null
    if (dispose === null || dispose === undefined) return false
    try {
      if (typeof dispose === 'function') dispose()
      else if (typeof dispose.dispose === 'function') dispose.dispose()
      return true
    } catch (error) {
      const text = `final summary restriction cleanup failed: ${errorMessage(error)}`
      errors.push(text)
      logger.error(`dsh-re-session: ${text}`)
      return false
    }
  }

  function removePending(state) {
    const id = state.pendingMessageId
    state.pendingMessageId = null
    if (id === null) return false
    try {
      const inbox = state.agent?.inbox
      const next = inbox?.nextStep
      if (Array.isArray(next) && next.some(message => message?.id === id)
        && typeof inbox.remove === 'function') {
        inbox.remove(id)
        return true
      }
    } catch (error) {
      const text = `final summary pending-message cleanup failed: ${errorMessage(error)}`
      errors.push(text)
      logger.error(`dsh-re-session: ${text}`)
    }
    return false
  }

  function cleanup(state, reason) {
    const restrictionDisposed = disposeRestriction(state)
    const pendingRemoved = removePending(state)
    state.turn = null
    state.notice = ''
    state.notified = false
    trace(logger, 'finalSummary.cleanup', {
      session: state.sessionId ?? null,
      reason,
      restrictionDisposed,
      pendingRemoved,
    })
  }

  /**
   * Arm the final summary step for the next model call. The current step has
   * already resolved its tools, so the restriction and injected message land
   * on the next step.
   */
  function request(agent, options = {}) {
    const session = agent?.session
    if (session === undefined) throw new Error('final summary requires an agent session')
    const state = stateOf(agent)
    if (state.restriction !== null || state.pendingMessageId !== null) {
      trace(logger, 'finalSummary.request', { session: state.sessionId, result: 'already-armed' })
      return false
    }
    const sourceKind = options.sourceKind ?? 're-session-final-summary'
    const notice = String(options.notice ?? '')
    const instruction = String(options.instruction ?? '')
    if (notice === '' || instruction === '') throw new Error('final summary needs notice and instruction')

    let restriction
    try {
      const tools = agent?.ctx?.tools
      if (tools === undefined || typeof tools.restrict !== 'function') {
        throw new Error('agent.ctx.tools.restrict is unavailable')
      }
      restriction = tools.restrict({ allow: [] })
    } catch (error) {
      const text = `final summary could not hide tools: ${errorMessage(error)}`
      errors.push(text)
      logger.error(`dsh-re-session: ${text}`)
      throw error
    }
    state.restriction = restriction

    try {
      if (typeof agent.inject !== 'function') throw new Error('agent.inject is unavailable')
      const msg = {
        id: randomUUID(),
        role: 'user',
        source: { kind: sourceKind, sessionId: state.sessionId },
        content: [{ type: 'text', text: instruction }],
      }
      agent.inject(msg)
      state.pendingMessageId = msg.id
      state.notice = notice
      state.turn = Number.isFinite(Number(options.turn)) ? Number(options.turn) : null
      state.notified = false
    } catch (error) {
      disposeRestriction(state)
      const text = `final summary could not inject instruction: ${errorMessage(error)}`
      errors.push(text)
      logger.error(`dsh-re-session: ${text}`)
      throw error
    }

    trace(logger, 'finalSummary.request', {
      session: state.sessionId,
      turn: state.turn,
      sourceKind,
      pendingMessageId: state.pendingMessageId,
    })
    return true
  }

  function active(agent) {
    const state = states.get(agent)
    return state !== undefined && (state.restriction !== null || state.pendingMessageId !== null)
  }

  function appendNotice(state, text) {
    if (state.notified) return false
    state.notified = true
    try {
      state.agent.session.append('user/message', {
        id: randomUUID(),
        role: 'user',
        source: { kind: 're-session-final-notice', sessionId: state.sessionId },
        content: [{ type: 'text', text }],
      }, { surfaceOp: 'append' })
      return true
    } catch (error) {
      const text2 = `final summary visible fallback failed: ${errorMessage(error)}`
      errors.push(text2)
      logger.error(`dsh-re-session: ${text2}`)
      return false
    }
  }

  function onSessionEvent(session, event) {
    if (event?.type === 'turn/end') {
      const state = bySession.get(session?.id)
      if (state !== undefined) cleanup(state, 'turn-end')
      return
    }
    if (event?.type !== 'assistant/message') return
    const state = bySession.get(session?.id)
    if (state === undefined) return
    const data = event.data ?? {}
    if (state.turn !== null && Number(data.turn) !== state.turn) return
    const content = data.message?.content ?? []
    if (contentHasText(content)) return
    if (Array.isArray(content) && content.some(block => block?.type === 'tool-call')) return
    // The turn is about to end with no visible answer. Surface the same notice
    // (and any summary the model wrote into reasoning) as a visible message.
    const reasoning = reasoningText(content)
    const text = reasoning === '' ? state.notice : `${state.notice}\n\n${reasoning}`
    appendNotice(state, text)
  }

  function onAgentDisposed(payload) {
    const state = states.get(payload?.agent)
    if (state === undefined) return
    cleanup(state, 'agent-disposed')
    if (typeof state.sessionId === 'string') bySession.delete(state.sessionId)
    states.delete(payload.agent)
  }

  ctx.on('session/event', onSessionEvent)
  try {
    ctx.on('agent/disposed', onAgentDisposed, { global: true })
  } catch { /* optional cleanup only */ }

  return {
    request,
    active,
    cleanup: (agent, reason = 'manual') => {
      const state = states.get(agent)
      if (state !== undefined) cleanup(state, reason)
    },
    status: () => ({ errors: [...errors] }),
  }
}
