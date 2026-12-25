/**
 * Loop guard: stop pure-thinking stalls and tool-call churn without silently
 * dropping work.
 *
 *   - agent/assistant-stream: pure reasoning with no text/tool call for
 *     `thinkingOnlyMs`, or reasoning volume over `maxThinkingChars`, or a
 *     degenerate repeating pattern -> cancel the current activity and explain.
 *   - tools/pre-execute: identical calls past `repeatThreshold`, repeated
 *     targets past `targetRepeatThreshold`, or a turn past its call/time budget
 *     -> deny the call, cancel the turn, and explain. A user message starts a
 *     new turn and clears repetition memory; it does not reset a turn budget
 *     mid-turn. Read chunks with different offset/limit use different call
 *     arguments, so they only count toward the separate target limit. Calls
 *     refused by the re-session auto-redirect are rolled back and do not count.
 */

import { trace } from './trace.js'

const PAUSE_TOOLS = new Set(['ask_user_question', 'wait_agent', 'job_output'])
const EXCLUDED_REPEAT_TOOLS = new Set([
  'todo_write', 'present', 'ask_user_question', 'wait_agent',
  'job_output', 'job_list', 'job_kill',
])
const MUTATION_TOOLS = new Set(['write', 'edit', 'apply_patch', 'multi_edit', 'create_file', 'delete_file'])
const TARGET_KEYS = [
  'url', 'uri', 'path', 'file_path', 'filepath', 'file',
  'dir', 'directory', 'filename', 'source', 'target',
]

const DEGENERATE = {
  repeatThreshold: 3,
  repeatUnitMax: 40,
  gramWindow: 600,
  gramSize: 6,
  gramDensity: 0.16,
  gramMinDistinct: 40,
  sentenceRepeatRatio: 0.6,
  sentenceMinPeak: 8,
  sentenceMinParts: 10,
  sparseWindow: 4000,
  sparseMaxUnit: 12,
  sparseMinTotal: 10,
  sparseMinCount: 3,
  sparseMinRatio: 0.2,
  checkEveryChars: 200,
}

function message(error) {
  return error?.message ?? String(error)
}

function stableJson(value) {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`
  if (value !== null && typeof value === 'object') {
    const sorted = {}
    for (const key of Object.keys(value).sort()) sorted[key] = stableJson(value[key])
    return JSON.stringify(sorted)
  }
  return JSON.stringify(value)
}

export function callKey(name, args) {
  return `${name}|${stableJson(args ?? {})}`
}

function normalizeTargetValue(value) {
  const trimmed = value.trim()
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)) {
    try {
      const url = new URL(trimmed)
      return `${url.origin}${url.pathname}`.toLowerCase()
    } catch {
      return trimmed.toLowerCase()
    }
  }
  return trimmed
    .replace(/\\/g, '/')
    .replace(/\/+/g, '/')
    .replace(/^\.\//, '')
    .replace(/\/$/, '')
    .toLowerCase()
}

export function targetKey(name, args) {
  if (args === null || typeof args !== 'object' || Array.isArray(args)) return ''
  const parts = []
  for (const key of TARGET_KEYS) {
    if (typeof args[key] === 'string' && args[key].trim() !== '') {
      parts.push(`${key}=${normalizeTargetValue(args[key])}`)
    }
  }
  if (parts.length === 0) return ''
  return `${name}|${parts.sort().join('&')}`
}

export function detectDegenerate(text, cfg = DEGENERATE) {
  const window = (text ?? '').slice(-cfg.gramWindow)
  if (window.trim().length < 120) return null

  for (let unit = 4; unit <= cfg.repeatUnitMax; unit += 1) {
    let count = 1
    let cursor = window.length - unit
    while (cursor - unit >= 0 && window.slice(cursor - unit, cursor) === window.slice(cursor, cursor + unit)) {
      count += 1
      cursor -= unit
    }
    if (count >= cfg.repeatThreshold) {
      return { kind: 'repeat-unit', unit: window.slice(window.length - unit), count }
    }
  }

  const normalized = window.replace(/\d+/g, '#').replace(/[ \t]+/g, '')
  const parts = normalized
    .split(/(?<=[。！？!?\n])|(?<=\.)(?=\s|$)/)
    .map((part) => part.trim())
    .filter((part) => part.length >= 4 && /\p{L}/u.test(part))
  if (parts.length >= cfg.sentenceMinParts) {
    const freq = new Map()
    for (const part of parts) freq.set(part, (freq.get(part) ?? 0) + 1)
    let peak = 0
    let peakPart = ''
    for (const [part, count] of freq) {
      if (count > peak) { peak = count; peakPart = part }
    }
    const ratio = peak / parts.length
    if (peak >= cfg.sentenceMinPeak && ratio >= cfg.sentenceRepeatRatio) {
      return { kind: 'sentence-repeat', sample: peakPart.slice(0, 40), count: peak, ratio: Number(ratio.toFixed(3)) }
    }
  }

  const bigWindow = (text ?? '').slice(-cfg.sparseWindow)
  const shortParts = bigWindow
    .split(/(?<=[。！？!?\n])|(?<=\.)(?=\s|$)/)
    .map((part) => part.trim())
    .filter((part) => part.length >= 2 && part.length <= cfg.sparseMaxUnit && /\p{L}/u.test(part))
  if (shortParts.length >= cfg.sparseMinTotal) {
    const shortFreq = new Map()
    for (const part of shortParts) shortFreq.set(part, (shortFreq.get(part) ?? 0) + 1)
    let peak = 0
    let peakPart = ''
    for (const [part, count] of shortFreq) {
      if (count > peak) { peak = count; peakPart = part }
    }
    const share = peak / shortParts.length
    if (peak >= cfg.sparseMinCount && share >= cfg.sparseMinRatio) {
      return { kind: 'sparse-repeat', sample: peakPart.slice(0, 24), count: peak, share: Number(share.toFixed(4)) }
    }
  }

  const grams = new Map()
  for (let i = 0; i + cfg.gramSize <= window.length; i += 1) {
    const gram = window.slice(i, i + cfg.gramSize)
    grams.set(gram, (grams.get(gram) ?? 0) + 1)
  }
  if (grams.size >= cfg.gramMinDistinct) {
    let peak = 0
    for (const count of grams.values()) if (count > peak) peak = count
    const density = peak / grams.size
    if (density >= cfg.gramDensity) return { kind: 'gram-density', density: Number(density.toFixed(3)), peak }
  }
  return null
}

function explainDegenerate(detail) {
  if (detail.kind === 'repeat-unit') return `短语「${detail.unit}」连续重复 ${detail.count} 次`
  if (detail.kind === 'sentence-repeat') return `句模「${detail.sample}」重复 ${detail.count} 次（占比 ${detail.ratio}）`
  if (detail.kind === 'sparse-repeat') return `短句「${detail.sample}」重复 ${detail.count} 次（稀疏复读）`
  return `N-gram 密度 ${detail.density}`
}

const REDIRECT_MARKER = '[re-session 自动重定向]'

function isRedirectRefusal(result) {
  if (result?.isError !== true) return false
  const parts = []
  if (typeof result?.error?.message === 'string') parts.push(result.error.message)
  if (Array.isArray(result?.content)) {
    for (const item of result.content) {
      if (typeof item?.text === 'string') parts.push(item.text)
    }
  }
  return parts.some((text) => text.includes(REDIRECT_MARKER))
}

export function installLoopGuard(ctx, store, logger = ctx.logger ?? console, finalSummary = null) {
  const states = new WeakMap()
  const pendingCounts = new WeakMap()
  const thinkingStates = new Map()
  const persistentErrors = []
  const status = { errors: [], lastTrip: null, listeners: 0 }

  function settings() {
    const controls = store.read()
    const fileError = store.status?.().error
    status.errors = [...persistentErrors, ...(fileError ? [fileError] : [])]
    return controls.loopGuard
  }

  function cancelAgent(agent, reason, detail) {
    try {
      // DSH AgentCancelCause only accepts user/parent/disposed/hook; an unknown
      // kind hits assertNever and leaves turn/end.reason as null.
      agent?.cancel?.({ kind: 'hook', reason }, { keepInbox: true })
    } catch (error) {
      const text = `dsh-re-session loop guard could not cancel the agent: ${message(error)}`
      persistentErrors.push(text)
      status.errors = [...persistentErrors]
      logger.error(text)
    }
  }

  function softPauseInstruction(reason) {
    const notice = `[dsh-re-session] 本轮已被 loop guard 暂停：${reason}。需要你明确回复“继续”或给出新的指示后才会继续。`
    return {
      notice,
      instruction: [
        '[re-session 空转守卫收尾]',
        '工具已禁用，禁止调用任何工具。',
        '请只输出纯文本，不要只写在 reasoning 中，并严格按以下结构：',
        `1. 第一行原样输出：${notice}`,
        '2. 简要总结已完成和未完成事项。',
        '3. 询问用户：是否继续？请回复明确的“继续”或给出新的指示。',
        '不要继续执行任务；不要调用工具。',
      ].join('\n'),
    }
  }

  function trip(agent, reason, detail) {
    status.lastTrip = {
      at: Date.now(),
      sessionId: agent?.session?.id ?? null,
      kind: detail?.kind ?? 'loop',
      reason,
    }
    logger.error(`dsh-re-session loop guard [${detail?.kind ?? 'loop'}]: ${reason}`)
    if (finalSummary === null) {
      cancelAgent(agent, reason, detail)
      return
    }
    try {
      const entry = agent === undefined ? undefined : stateOf(agent)
      const pause = softPauseInstruction(reason)
      finalSummary.request(agent, {
        ...pause,
        sourceKind: 're-session-loop-guard',
        turn: entry?.turn?.number ?? null,
      })
      logger.info(`dsh-re-session loop guard soft-paused session ${agent?.session?.id ?? '?'}: ${detail?.kind ?? 'loop'}`)
      trace(logger, 'loopGuard.softPause', {
        session: agent?.session?.id ?? null,
        turn: entry?.turn?.number ?? null,
        kind: detail?.kind ?? 'loop',
      })
    } catch (error) {
      const text = `loop guard soft pause failed: ${message(error)}`
      persistentErrors.push(text)
      status.errors = [...persistentErrors]
      logger.error(text)
      // Fallback: stop the turn with the valid cancel kind rather than
      // leaving the loop running with no visible pause.
      cancelAgent(agent, reason, detail)
    }
  }

  function stateOf(agent) {
    let entry = states.get(agent)
    if (entry === undefined) {
      entry = {
        turn: { number: undefined, startedAt: Date.now(), toolCalls: 0, pausedMs: 0, pauseStart: null },
        calls: new Map(),
        targets: new Map(),
        tripped: '',
      }
      states.set(agent, entry)
    }
    return entry
  }

  function clearRepetition(entry) {
    entry.calls.clear()
    entry.targets.clear()
    entry.tripped = ''
  }

  function resetTurn(entry, turn) {
    entry.turn = { number: turn, startedAt: Date.now(), toolCalls: 0, pausedMs: 0, pauseStart: null }
    entry.tripped = ''
  }

  function deny(agent, entry, reason, detail) {
    entry.tripped = reason
    trip(agent, reason, detail)
    return { kind: 'deny', reason }
  }

  function preExecute(exec, next) {
    let cfg
    try { cfg = settings() } catch (error) {
      const text = `dsh-re-session loop guard disabled: ${message(error)}`
      status.errors = [text]
      logger.error(text)
      return next()
    }
    if (exec?.agent) trace(logger, 'preExecute.loopGuard', { tool: exec.name, enabled: cfg.enabled })
    if (!cfg.enabled || !exec?.agent) return next()

    const agent = exec.agent
    const entry = stateOf(agent)
    const now = Date.now()

    if (entry.tripped !== '') {
      return { kind: 'deny', reason: entry.tripped }
    }

    if (cfg.maxTurnMinutes > 0) {
      const elapsed = now - entry.turn.startedAt - entry.turn.pausedMs
      if (elapsed > cfg.maxTurnMinutes * 60 * 1000) {
        const reason = `[re-session 空转守卫] 本回合已运行超过 ${cfg.maxTurnMinutes} 分钟（已调用 ${entry.turn.toolCalls} 次工具），已拒绝 ${exec.name} 并停止本轮。请稍后由用户继续，或调高 maxTurnMinutes。`
        return deny(agent, entry, reason, { kind: 'turn-time-budget' })
      }
    }

    if (cfg.maxToolCallsPerTurn > 0 && entry.turn.toolCalls >= cfg.maxToolCallsPerTurn) {
      const reason = `[re-session 空转守卫] 本回合工具调用次数已达上限 ${cfg.maxToolCallsPerTurn} 次，已拒绝 ${exec.name} 并停止本轮，等待用户继续。`
      return deny(agent, entry, reason, { kind: 'turn-tool-budget' })
    }

    entry.turn.toolCalls += 1
    if (PAUSE_TOOLS.has(exec.name)) entry.turn.pauseStart = now

    if (EXCLUDED_REPEAT_TOOLS.has(exec.name)) return next()

    const exact = callKey(exec.name, exec.arguments)
    const exactCount = (entry.calls.get(exact) ?? 0) + 1
    entry.calls.set(exact, exactCount)
    if (exactCount > cfg.repeatThreshold) {
      const reason = `[re-session 空转守卫] 已硬性拒绝：${exec.name} 以相同参数累计调用 ${exactCount} 次（上限 ${cfg.repeatThreshold} 次）。停止原地打转：改用新证据（加日志、编译、复现）或等待用户继续。`
      return deny(agent, entry, reason, { kind: 'repeated-call' })
    }

    const target = targetKey(exec.name, exec.arguments)
    if (target !== '') {
      const targetLimit = cfg.targetRepeatThreshold ?? cfg.repeatThreshold
      const targetCount = (entry.targets.get(target) ?? 0) + 1
      entry.targets.set(target, targetCount)
      if (targetCount > targetLimit) {
        const reason = `[re-session 空转守卫] 已硬性拒绝：${exec.name} 对同一目标累计访问 ${targetCount} 次（上限 ${targetLimit} 次）。停止反复猜测同一目标：改变方式、获取新证据，或等待用户继续。`
        return deny(agent, entry, reason, { kind: 'repeated-target' })
      }
    }

    pendingCounts.set(exec, { exact, target: target !== '' ? target : null })
    return next()
  }

  function postExecute(exec, result, next) {
    trace(logger, 'postExecute.loopGuard', { tool: exec?.name ?? null })
    const agent = exec?.agent
    if (agent && exec !== undefined) {
      const entry = states.get(agent)
      if (entry !== undefined) {
        const now = Date.now()
        if (PAUSE_TOOLS.has(exec.name) && entry.turn.pauseStart !== null) {
          entry.turn.pausedMs += now - entry.turn.pauseStart
          entry.turn.pauseStart = null
        }
        if (MUTATION_TOOLS.has(exec.name)) clearRepetition(entry)
        const pending = pendingCounts.get(exec)
        if (pending !== undefined) {
          pendingCounts.delete(exec)
          if (isRedirectRefusal(result)) {
            const exactCount = entry.calls.get(pending.exact)
            if (exactCount !== undefined) {
              if (exactCount <= 1) entry.calls.delete(pending.exact)
              else entry.calls.set(pending.exact, exactCount - 1)
            }
            if (pending.target !== null) {
              const targetCount = entry.targets.get(pending.target)
              if (targetCount !== undefined) {
                if (targetCount <= 1) entry.targets.delete(pending.target)
                else entry.targets.set(pending.target, targetCount - 1)
              }
            }
          }
        }
      }
    }
    return next()
  }

  function preStep(payload, next) {
    trace(logger, 'prestep.loopGuard', { session: payload?.agent?.session?.id ?? null, turn: payload?.turn ?? null, messages: Array.isArray(payload?.messages) ? payload.messages.length : null })
    const agent = payload?.agent
    if (agent !== undefined && payload !== undefined) {
      const entry = stateOf(agent)
      const turn = payload.turn
      if (turn !== undefined && turn !== entry.turn.number) resetTurn(entry, turn)
      if (Array.isArray(payload.messages)
        && payload.messages.some((item) => item?.source?.kind === 'user')) {
        clearRepetition(entry)
      }
    }
    return next()
  }

  function nowSecondsStats(state) {
    return `reasoning ${state.reasoningChars} 字符，text ${state.textChars} 字符，工具调用 ${state.toolCalls} 次`
  }

  function onStream(payload) {
    let cfg
    try { cfg = settings() } catch (error) {
      const text = `dsh-re-session loop guard disabled: ${message(error)}`
      persistentErrors.push(text)
      status.errors = [...persistentErrors]
      logger.error(text)
      return
    }
    const frame = payload?.frame
    if (frame?.type === 'start') trace(logger, 'stream.loopGuard', { enabled: cfg.enabled, session: payload?.agent?.session?.id ?? null })
    if (!cfg.enabled) return
    const agent = payload?.agent
    if (agent === undefined || frame === undefined) return
    const sessionId = agent?.session?.id
    if (typeof sessionId !== 'string') return

    if (frame.type === 'start') {
      thinkingStates.set(sessionId, {
        agent,
        sessionId,
        attemptId: frame.attemptId,
        reasoningChars: 0,
        textChars: 0,
        toolCalls: 0,
        lastProgressAt: Date.now(),
        tail: '',
        sinceCheck: 0,
        fired: false,
      })
      return
    }
    if (frame.type === 'end') {
      thinkingStates.delete(sessionId)
      return
    }
    if (frame.type !== 'chunk') return
    const state = thinkingStates.get(sessionId)
    if (state === undefined || state.fired) return
    const chunk = frame.chunk
    if (chunk === undefined || typeof chunk.type !== 'string') return

    const handleTrip = (reason, detail) => {
      state.fired = true
      trip(state.agent, `${reason}（${nowSecondsStats(state)}）`, detail)
    }

    if (chunk.type === 'reasoning-delta') {
      const text = typeof chunk.text === 'string' ? chunk.text : ''
      if (text === '') return
      state.reasoningChars += text.length
      state.sinceCheck += text.length
      state.tail = (state.tail + text).slice(-DEGENERATE.gramWindow * 2)
      if (state.reasoningChars >= cfg.maxThinkingChars) {
        handleTrip(`[re-session 空转守卫] 单次思考内容已达 ${state.reasoningChars} 字符（上限 ${cfg.maxThinkingChars}），停止当前活动，等待用户继续。`, { kind: 'thinking-volume', chars: state.reasoningChars })
        return
      }
      const noProgress = state.textChars === 0 && state.toolCalls === 0
      if (noProgress) {
        const heldMs = Date.now() - state.lastProgressAt
        if (heldMs >= cfg.thinkingOnlyMs) {
          handleTrip(`[re-session 空转守卫] 连续 ${Math.round(heldMs / 1000)} 秒只有思考内容，没有文本或工具调用，停止当前活动，等待用户继续。`, { kind: 'thinking-only-timeout', heldMs })
          return
        }
      }
      if (state.sinceCheck >= DEGENERATE.checkEveryChars) {
        state.sinceCheck = 0
        const hit = detectDegenerate(state.tail)
        if (hit !== null) {
          handleTrip(`[re-session 空转守卫] 检测到思考内容陷入重复循环（${explainDegenerate(hit)}），停止当前活动，等待用户继续。`, { kind: 'degenerate-loop', ...hit })
          return
        }
      }
      return
    }

    if (chunk.type === 'text-delta') {
      const text = typeof chunk.text === 'string' ? chunk.text : ''
      if (text.trim() !== '') {
        state.textChars += text.length
        state.lastProgressAt = Date.now()
        state.sinceCheck += text.length
        state.tail = (state.tail + text).slice(-DEGENERATE.gramWindow * 2)
        if (state.sinceCheck >= DEGENERATE.checkEveryChars) {
          state.sinceCheck = 0
          const hit = detectDegenerate(state.tail)
          if (hit !== null) {
            handleTrip(`[re-session 空转守卫] 检测到回复内容陷入重复循环（${explainDegenerate(hit)}），停止当前活动，等待用户继续。`, { kind: 'degenerate-loop', ...hit })
          }
        }
      }
      return
    }

    if (chunk.type === 'tool-call-delta'
      || (chunk.type === 'block-start' && chunk.blockType === 'tool-call')) {
      state.toolCalls += 1
      state.lastProgressAt = Date.now()
      return
    }
    if (chunk.type === 'block-start' && chunk.blockType === 'text') {
      state.lastProgressAt = Date.now()
    }
  }

  const taps = [
    ['agent/assistant-stream', onStream, { global: true }],
    ['agent/disposed', (payload) => {
      const sessionId = payload?.agent?.session?.id
      if (typeof sessionId === 'string') thinkingStates.delete(sessionId)
    }, { global: true }],
    ['tools/pre-execute', preExecute, undefined],
    ['tools/post-execute', postExecute, undefined],
    ['agent/pre-step', preStep, undefined],
  ]
  for (const [event, handler, options] of taps) {
    try {
      if (typeof ctx.on !== 'function') throw new Error('ctx.on is unavailable')
      if (options === undefined) ctx.on(event, handler)
      else ctx.on(event, handler, options)
      status.listeners += 1
    } catch (error) {
      const text = `dsh-re-session loop guard failed to attach ${event}: ${message(error)}`
      persistentErrors.push(text)
      status.errors = [...persistentErrors]
      logger.error(text)
    }
  }

  return {
    status: () => {
      const fileError = store.status?.().error
      return {
        installed: status.listeners > 0,
        listeners: status.listeners,
        errors: [...persistentErrors, ...(fileError ? [fileError] : [])],
        lastTrip: status.lastTrip,
      }
    },
  }
}
