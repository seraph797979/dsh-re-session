/**
 * Outbound Token Guard, installed by the Handoff Widget's Host half.
 *
 * What it measures: every request the agent loop is about to send. The
 * interception point is `agent/pre-step`, which fires for every step of every
 * turn — including the nested requests an agent emits while working through
 * tool calls — and carries the live `agent`, whose `session` is the surface
 * about to leave. It is the only place a third-party plugin sees a request
 * before dispatch; `llm/stream` already holds a deep-frozen envelope and
 * cannot be used to change what is sent.
 *
 * On a block it rejects the step. The agent loop turns that into a failed turn
 * carrying the error message, which appears in the transcript — a visible
 * stop, never a silent drop.
 *
 * What it deliberately does NOT do: rewrite the outbound messages array. The
 * agent loop derives `messages` from the session surface and freezes them, so
 * a plugin cannot remove history in place. Pretending otherwise would be the
 * silent-degradation failure this project forbids: the user would believe
 * tokens were cut when they were not. The remedies the Widget offers are the
 * ones DSH actually supports — summarize through the loaded CompactionEngine,
 * or abandon the session and continue from a handoff document.
 */
import { randomUUID } from 'node:crypto'
import { classify, normalizeLimits, measureGuardTokens, TokenGuardBlockedError, DEFAULT_LIMITS } from './guard.js'
import { GuardLedger } from './ledger.js'
import { normalizeArchiveConfig, runArchive, errorMessage } from './archive.js'
import { trace } from './trace.js'

/**
 * Register the guard and the automatic archive-on-round-threshold hook.
 * @param ctx - Host context; `tokenMeter`/`llm`/`tools` are resolved per step.
 * @param config - token guard limits from the profile patch (`tokenGuard` row config).
 * @param archiveConfigInput - archive settings from the same row (`archive`).
 * @returns the read model, also exposed as `ctx.handoffGuard`.
 */
export function installGuard(ctx, config = {}, archiveConfigInput = undefined, options = {}) {
  let limits = normalizeLimits(config)
  let archive = normalizeArchiveConfig(archiveConfigInput ?? {})
  const finalSummary = options.finalSummary ?? null
  const generateHandoff = options.generateHandoff
  const readHandoff = options.readHandoff
  const ledger = new GuardLedger()
  const logger = ctx.logger ?? console

  function appendNotice(session, text, sourceKind = 're-session-token-guard') {
    try {
      session.append('user/message', {
        id: randomUUID(),
        role: 'user',
        source: { kind: sourceKind, sessionId: session.id },
        content: [{ type: 'text', text }],
      }, { surfaceOp: 'append' })
      return true
    } catch (error) {
      logger.error(`dsh-re-session: could not append token-guard notice: ${errorMessage(error)}`)
      return false
    }
  }

  function questionService() {
    return ctx.get?.('userQuestions') ?? ctx.userQuestions
  }

  function matchChoice(input, options) {
    const text = String(input ?? '').trim()
    if (text === '') return null
    const labels = options.map(option => option.label)
    if (labels.includes(text)) return text
    const lower = text.toLowerCase()
    const exact = labels.find(label => label.toLowerCase() === lower)
    if (exact !== undefined) return exact
    const coded = labels.find(label => label.split(/\s*[·:：\-]\s*/)[0].trim().toLowerCase() === lower)
    if (coded !== undefined) return coded
    const prefixed = labels.filter(label => label.toLowerCase().startsWith(lower))
    if (prefixed.length === 1) return prefixed[0]
    if (prefixed.length > 1) return null
    const contained = labels.filter(label => label.toLowerCase().includes(lower))
    return contained.length === 1 ? contained[0] : null
  }

  async function askChoice(agent, signal, { header, question, options }) {
    const service = questionService()
    if (service === undefined || typeof service.ask !== 'function') {
      logger.error(`dsh-re-session: userQuestions service unavailable for askChoice (${header}); service=${typeof service}`)
      throw new Error('userQuestions service is unavailable')
    }
    const session = agent?.session
    const labels = options.map(option => option.label)
    let invalid = null
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const startedAt = Date.now()
      const prompt = invalid === null
        ? question
        : `${question}\n上一次自定义输入「${invalid}」不在选项中。请重新选择，或直接输入选项字母/完整文案：${labels.join(' / ')}`
      logger.info(`dsh-re-session: askChoice start (${header}); attempt=${attempt + 1}; options=${options.length}; signalAborted=${signal?.aborted === true}`)
      let result
      try {
        result = await service.ask({
          agent,
          signal,
          questions: [{
            id: 'choice',
            header,
            question: prompt,
            options: options.map(option => ({ label: option.label, description: option.description })),
            multiSelect: false,
          }],
        })
      } catch (error) {
        logger.error(
          `dsh-re-session: askChoice failed (${header}) after ${Date.now() - startedAt}ms; ` +
          `signalAborted=${signal?.aborted === true}; error=${errorMessage(error)}`,
        )
        throw error
      }
      const answer = result?.answers?.[0]
      const selected = Array.isArray(answer?.selected) ? answer.selected[0] : undefined
      const custom = typeof answer?.custom === 'string' ? answer.custom.trim() : ''
      const raw = typeof selected === 'string' && selected.trim() !== '' ? selected.trim() : custom
      const chosen = raw === '' ? null : matchChoice(raw, options)
      logger.info(
        `dsh-re-session: askChoice result (${header}); elapsedMs=${Date.now() - startedAt}; ` +
        `selected=${JSON.stringify(selected ?? null)}; custom=${JSON.stringify(answer?.custom ?? null)}; ` +
        `raw=${JSON.stringify(raw)}; chosen=${JSON.stringify(chosen)}; answers=${Array.isArray(result?.answers) ? result.answers.length : 0}`,
      )
      if (raw === '') return null
      if (chosen !== null) return chosen
      invalid = raw
      logger.warn(`dsh-re-session: invalid custom choice (${header}); input=${JSON.stringify(raw)}; allowed=${JSON.stringify(labels)}`)
      appendNotice(session, `[dsh-re-session] 自定义输入「${raw}」无效；请从以下选项中选择：${labels.join(' / ')}`)
    }
    logger.error(`dsh-re-session: custom choice invalid 5 times (${header}); last=${JSON.stringify(invalid)}; request rejected`)
    return null
  }

  function measureNow(session) {
    try {
      const meter = ctx.get?.('tokenMeter')
      if (meter === undefined) return null
      return measureGuardTokens(session, meter).tokens
    } catch (error) {
      logger.error(`dsh-re-session: token measure after compression failed: ${errorMessage(error)}`)
      return null
    }
  }

  async function compressMode(agent, session, signal, mode, keepRecentRounds) {
    const config = {
      ...archive,
      keepRecentRounds,
      summaryMode: mode === 'C2' ? 'truncate' : 'llm',
    }
    const outcome = await runArchive(ctx, session, {
      agent,
      config,
      signal,
      logger,
    })
    const tokensAfter = measureNow(session)
    trace(logger, 'tokenGuard.compress', {
      session: session.id,
      mode,
      keepRecentRounds,
      archived: outcome?.archived === true,
      tokensAfter,
    })
    return { outcome, tokensAfter }
  }

  async function handoffStop(session, signal) {
    try {
      if (typeof generateHandoff !== 'function') throw new Error('handoff generator is unavailable')
      const generated = await generateHandoff({ sessionId: session.id })
      if (generated?.ok !== true) throw new Error(generated?.error ?? 'handoff generation failed')
      let markdown = ''
      if (typeof readHandoff === 'function') {
        const read = await readHandoff(generated.path)
        if (read?.ok === true && typeof read.markdown === 'string') markdown = read.markdown
      }
      const text = [
        '[dsh-re-session] 已生成 Handoff，当前轮已停止；如要继续，请自行新开会话或发送新的指示。',
        `文件：${generated.path}`,
        markdown === '' ? '' : `\n${markdown}`,
      ].join('\n')
      appendNotice(session, text, 're-session-handoff-notice')
      trace(logger, 'tokenGuard.handoff', { session: session.id, path: generated.path, chars: markdown.length })
    } catch (error) {
      appendNotice(session, `[dsh-re-session] 生成 Handoff 失败：${errorMessage(error)}。请求未发送。`)
      logger.error(`dsh-re-session: handoff generation failed: ${errorMessage(error)}`)
    }
    return { kind: 'reject' }
  }

  function waitForIdle(agent) {
    return new Promise((resolve) => {
      let left = 200
      const tick = () => {
        if (agent?.status === 'idle') { resolve(true); return }
        if (left <= 0) { resolve(false); return }
        left -= 1
        setTimeout(tick, 25)
      }
      tick()
    })
  }

  async function runNativeCompact(agent, session) {
    try {
      const engine = ctx.get?.('agentPresets')?.serviceFor?.(agent, 'compaction') ?? ctx.get?.('compaction')
      if (engine === undefined || typeof engine.compactNow !== 'function') {
        throw new Error('no compaction engine is loaded')
      }
      const result = await engine.compactNow(agent, new AbortController().signal)
      if (result === null) throw new Error('nothing safe to compact in this session')
      appendNotice(session, '[dsh-re-session] 原生 compact 已完成。需要你明确回复“继续”或给出新的指示后才会继续。')
      trace(logger, 'tokenGuard.nativeCompact', { session: session.id, done: true })
    } catch (error) {
      appendNotice(session, `[dsh-re-session] 原生 compact 失败：${errorMessage(error)}。请求未发送，请修复后重试。`)
      logger.error(`dsh-re-session: native compact failed: ${errorMessage(error)}`)
    }
  }

  function scheduleNativeCompact(agent, session) {
    let done = false
    let off
    try {
      off = ctx.on('session/event', (eventSession, event) => {
        if (done || eventSession?.id !== session.id || event?.type !== 'turn/end') return
        done = true
        try { off?.() } catch { /* already disposed */ }
        waitForIdle(agent).then((idle) => {
          if (!idle) {
            appendNotice(session, '[dsh-re-session] 原生 compact 未执行：等待 agent idle 超时。请重试或手动处理。')
            return
          }
          return runNativeCompact(agent, session)
        })
      })
    } catch (error) {
      logger.error(`dsh-re-session: could not schedule native compact: ${errorMessage(error)}`)
      appendNotice(session, `[dsh-re-session] 无法安排原生 compact：${errorMessage(error)}。请求未发送。`)
    }
  }

  async function compressAndContinue(agent, session, active, signal, mode, keepRecentRounds, next) {
    let result
    try {
      result = await compressMode(agent, session, signal, mode, keepRecentRounds)
    } catch (error) {
      appendNotice(session, `[dsh-re-session] 压缩失败（${mode}）：${errorMessage(error)}。请求未发送。`)
      logger.error(`dsh-re-session: token-guard compression failed: ${errorMessage(error)}`)
      return { kind: 'reject' }
    }
    if (result.tokensAfter !== null && result.tokensAfter < active.fuse) {
      if (mode === 'A') {
        logger.info(`dsh-re-session: context compressed by A to ${result.tokensAfter} tokens; continuing`)
        return next()
      }
      appendNotice(session, `[dsh-re-session] 截断归档完成，当前约 ${result.tokensAfter} tokens（低于 ${active.fuse}）。需要你明确回复“继续”或给出新的指示后才会继续。`)
      return { kind: 'reject' }
    }
    return secondCompressionChoice(agent, session, active, signal, mode, result.tokensAfter, next)
  }

  async function secondCompressionChoice(agent, session, active, signal, mode, tokensAfter, next) {
    const base = archive.keepRecentRounds
    const halved = Math.max(1, Math.floor(base / 2))
    const canHalve = halved < base
    const lowerLabel = `降低保留轮次到 ${halved} 再压缩一次`
    const handoffLabel = '生成 Handoff'
    let chosen
    try {
      chosen = await askChoice(agent, signal, {
        header: '压缩后仍超过限制',
        question: `压缩后仍约 ${tokensAfter ?? '?'} tokens，仍达到 ${active.fuse} 阈值。请选择：`,
        options: [
          ...(canHalve ? [{ label: lowerLabel, description: `临时使用 ${halved} 个保留轮次再压缩一次；不改插件设置。` }] : []),
          { label: handoffLabel, description: '结束当前轮，显示 Handoff；是否新开会话由你决定。' },
        ],
      })
    } catch (error) {
      appendNotice(session, `[dsh-re-session] 无法弹出第二次选择窗口：${errorMessage(error)}。请求未发送。`)
      logger.error(`dsh-re-session: second compression choice failed: ${errorMessage(error)}`)
      return { kind: 'reject' }
    }
    if (chosen === handoffLabel) return handoffStop(session, signal)
    if (chosen !== lowerLabel || !canHalve) {
      logger.warn(
        `dsh-re-session: second compression choice rejected in session ${session.id}; ` +
        `chosen=${JSON.stringify(chosen)}; expected=${JSON.stringify(lowerLabel)}; canHalve=${canHalve}`,
      )
      return { kind: 'reject' }
    }

    let retry
    try {
      retry = await compressMode(agent, session, signal, mode, halved)
    } catch (error) {
      appendNotice(session, `[dsh-re-session] 降低保留轮次后压缩失败：${errorMessage(error)}。请求未发送。`)
      return { kind: 'reject' }
    }
    if (retry.tokensAfter !== null && retry.tokensAfter < active.fuse) {
      if (mode === 'A') return next()
      appendNotice(session, `[dsh-re-session] 截断归档完成，当前约 ${retry.tokensAfter} tokens（低于 ${active.fuse}）。需要你明确回复“继续”或给出新的指示后才会继续。`)
      return { kind: 'reject' }
    }

    let only
    try {
      only = await askChoice(agent, signal, {
        header: '仍超过限制',
        question: `降低保留轮次后仍约 ${retry.tokensAfter ?? '?'} tokens，已经不能再降保留轮次。请选择：`,
        options: [{ label: handoffLabel, description: '生成 Handoff 后停止当前轮。' }],
      })
    } catch (error) {
      appendNotice(session, `[dsh-re-session] 无法弹出最终选择窗口：${errorMessage(error)}。请求未发送。`)
      return { kind: 'reject' }
    }
    if (only === handoffLabel) return handoffStop(session, signal)
    return { kind: 'reject' }
  }

  async function handleFuse(agent, session, tokens, active, signal, next) {
    const labels = {
      a: 'A · Context Mode 压缩（压完继续）',
      b: 'B · 原生 compact（压完由你继续）',
      c: 'C · Handoff / 截断归档',
      c1: 'C1 · Handoff（结束当前轮）',
      c2: 'C2 · 截断归档（压完由你继续）',
    }
    // Call the pre-step Context Mode compression directly first; the popup
    // choice is only needed when the automatic pass cannot get below fuse.
    try {
      const pre = await compressMode(agent, session, signal, 'A', archive.keepRecentRounds)
      logger.info(`dsh-re-session: fuse auto pre-compression in session ${session.id}; tokens=${tokens}; tokensAfter=${pre.tokensAfter ?? '?'}`)
      trace(logger, 'tokenGuard.preCompress', { session: session.id, tokens, tokensAfter: pre.tokensAfter ?? null, fuse: active.fuse })
      if (pre.tokensAfter !== null && pre.tokensAfter < active.fuse) return next()
    } catch (error) {
      appendNotice(session, `[dsh-re-session] 自动预压缩失败：${errorMessage(error)}。请求未发送。`)
      logger.error(`dsh-re-session: fuse auto pre-compression failed: ${errorMessage(error)}`)
      return { kind: 'reject' }
    }
    let chosen
    try {
      chosen = await askChoice(agent, signal, {
        header: '上下文超过 200K',
        question: `当前上下文约 ${tokens} tokens，已达到 ${active.fuse} 熔断阈值。请求暂不发送，请选择压缩方式：`,
        options: [
          { label: labels.a, description: '用 Context Mode 压缩较早轮次；低于阈值后当前轮继续。' },
          { label: labels.b, description: '使用 DSH 原生 compact；本轮停止，压缩完成后由你决定是否继续。' },
          { label: labels.c, description: '选择 Handoff 或截断归档。' },
        ],
      })
    } catch (error) {
      appendNotice(session, `[dsh-re-session] 无法弹出压缩选择窗口：${errorMessage(error)}。请求未发送。`)
      logger.error(`dsh-re-session: user choice failed: ${errorMessage(error)}`)
      return { kind: 'reject' }
    }
    if (chosen === null) {
      logger.warn(`dsh-re-session: fuse choice returned no selection in session ${session.id}; request rejected`)
      return { kind: 'reject' }
    }

    let mode = null
    if (chosen === labels.a) mode = 'A'
    else if (chosen === labels.b) {
      appendNotice(session, '[dsh-re-session] 已选择原生 compact；当前轮将停止，压缩完成后需要你明确回复“继续”。')
      scheduleNativeCompact(agent, session)
      return { kind: 'reject' }
    } else if (chosen === labels.c) {
      let sub
      try {
        sub = await askChoice(agent, signal, {
          header: 'Handoff / 截断归档',
          question: '请选择 C 的具体方式：',
          options: [
            { label: labels.c1, description: '生成 Handoff 并结束当前轮；是否新开会话由你决定。' },
            { label: labels.c2, description: '截断归档较早轮次；完成后由你决定是否继续。' },
          ],
        })
      } catch (error) {
        appendNotice(session, `[dsh-re-session] 无法弹出 C 选项窗口：${errorMessage(error)}。请求未发送。`)
        return { kind: 'reject' }
      }
      if (sub === labels.c1) return handoffStop(session, signal)
      if (sub === labels.c2) mode = 'C2'
    }
    if (mode === null) return { kind: 'reject' }
    return compressAndContinue(agent, session, active, signal, mode, archive.keepRecentRounds, next)
  }

  ctx.on('agent/pre-step', async (payload, next) => {
    const session = payload?.agent?.session
    if (session === undefined) return next()
    trace(logger, 'prestep.guard', { session: session.id, step: payload?.step, archiveEnabled: archive.enabled, guardEnabled: limits.enabled, monitorSubRequests: limits.monitorSubRequests })

    // Auto archive runs before the token guard so an over-limit session can be
    // shrunk before it is measured; a failure aborts the step visibly.
    // DSH numbers the top-level request step starting at 1 (observed trace:
    // step 1, then nested tool-loop steps 2..N), so "top-level" is step <= 1.
    // The old `step > 0` check skipped even step 1, which meant auto archive
    // never ran in real sessions.
    const topLevelStep = Number(payload?.step ?? 0) <= 1
    if (archive.enabled && topLevelStep) {
      try {
        const outcome = await runArchive(ctx, session, {
          agent: payload.agent,
          config: archive,
          signal: payload.signal,
          logger,
        })
        trace(logger, 'prestep.guard.archive', { session: session.id, step: payload?.step ?? null, archived: outcome?.archived === true, reason: outcome?.reason ?? null, rounds: outcome?.archivedTurns?.length ?? 0 })
        if (outcome.archived) logger.info(`dsh-re-session: auto archive ${JSON.stringify({ turns: outcome.archivedTurns?.length, batches: outcome.batches?.length, tokensBefore: outcome.tokensBefore, tokensAfter: outcome.tokensAfter })}`)
      } catch (error) {
        logger.error(`dsh-re-session: auto archive failed: ${errorMessage(error)}`)
        throw error
      }
    }

    const active = limits
    if (!active.enabled) {
      trace(logger, 'prestep.tokenGuard', { enabled: false, result: 'skip' })
      return next()
    }

    // The top-level step and the nested tool-loop steps both arrive here; the
    // `monitorSubRequests` switch decides whether the nested ones count.
    if (!active.monitorSubRequests && !topLevelStep) {
      trace(logger, 'prestep.tokenGuard', { enabled: true, result: 'skip-subrequest', step: payload?.step })
      return next()
    }
    if (finalSummary?.active?.(payload.agent) === true) {
      trace(logger, 'prestep.tokenGuard', { enabled: true, result: 'skip-final-summary', step: payload?.step })
      return next()
    }

    const meter = ctx.get?.('tokenMeter')
    if (meter === undefined) {
      trace(logger, 'prestep.tokenGuard', { enabled: true, result: 'skip-no-meter' })
      // No meter means no honest measurement. Say so rather than pass silently.
      logger.warn(
        'dsh-re-session: token guard could not measure this step — the tokenMeter service is not loaded. ' +
        'The request proceeds UNGUARDED. Load @deepseek-ai/dsh-token-meter, or turn the guard off to silence this.',
      )
      return next()
    }

    let tokens
    try {
      const measured = measureGuardTokens(session, meter)
      tokens = measured.tokens
      trace(logger, 'prestep.tokenGuard', {
        enabled: true, result: 'measured', tokens, mode: measured.mode,
        imagesExcluded: measured.imagesExcluded, soft: active.soft, hard: active.hard, fuse: active.fuse,
      })
    } catch (error) {
      logger.warn(
        `dsh-re-session: token guard could not measure session ${session.id}: ` +
        `${error?.message ?? String(error)}. The request proceeds UNGUARDED.`,
      )
      return next()
    }
    if (!Number.isFinite(tokens)) return next()

    const zone = classify(tokens, active)
    trace(logger, 'prestep.tokenGuard', { enabled: true, result: 'classified', tokens, zone })
    ledger.record(session.id, tokens, zone, { limit: active.hard })

    if (zone === 'green') return next()
    if (zone === 'soft') {
      logger.info(
        `dsh-re-session: session ${session.id} is at ${tokens} input tokens (soft ${active.soft}).`,
      )
      return next()
    }

    if (zone === 'fuse') {
      logger.warn(
        `dsh-re-session: session ${session.id} reached fuse (${tokens} >= ${active.fuse}); ` +
        'asking the user how to compress before sending.',
      )
      return handleFuse(payload.agent, session, tokens, active, payload.signal, next)
    }

    // hard: stop the tool loop and make the next model call a final summary.
    if (finalSummary !== null) {
      const notice = `[dsh-re-session] 本轮上下文达到 ${active.hard} tokens 硬阈值，已暂停继续；需要你明确回复“继续”或给出新的指示后才会继续。`
      const instruction = [
        '[re-session token 硬阈值收尾]',
        `本轮上下文达到 ${active.hard} tokens 硬阈值，工具已禁用，禁止调用任何工具。`,
        '请只输出纯文本，不要只写在 reasoning 中，并严格按以下结构：',
        `1. 第一行原样输出：${notice}`,
        '2. 简要总结已完成和未完成事项。',
        '3. 询问用户：是否继续？请回复明确的“继续”或给出新的指示。',
        '不要继续执行任务；不要调用工具。',
      ].join('\n')
      try {
        finalSummary.request(payload.agent, {
          notice,
          instruction,
          sourceKind: 're-session-token-guard',
          turn: payload?.turn,
        })
        logger.info(`dsh-re-session: session ${session.id} reached hard (${tokens} >= ${active.hard}); final summary step armed`)
        return next()
      } catch (error) {
        logger.error(`dsh-re-session: token guard could not arm the hard-threshold summary: ${errorMessage(error)}`)
      }
    }

    const detail = {
      requestId: `${session.id}:${Date.now()}:${Math.random().toString(36).slice(2, 8)}`,
      sessionId: session.id,
      tokens,
      limit: active.hard,
      zone,
    }
    ledger.block(detail, payload?.agent)
    logger.error(
      `dsh-re-session: BLOCKED outbound request in session ${detail.sessionId} — ` +
      `${tokens} input tokens >= ${detail.limit} (${zone}). Request ${detail.requestId}.`,
    )
    throw new TokenGuardBlockedError(detail)
  })

  /**
   * Summarize the blocked session with whichever CompactionEngine is loaded.
   *
   * Only valid once the blocked turn has ended, because the engine reserves an
   * idle agent. A refusal here is reported to the caller, never swallowed: if
   * compaction did not run, the user still believes the history is too large,
   * which is the truthful state.
   * @returns `{ ok, summarized, detail }` or `{ ok:false, error }`.
   */
  async function summarizeBlocked() {
    const block = ledger.snapshot().lastBlock
    if (block === null) return { ok: false, error: 'no blocked request to summarize' }
    const agent = ledger.agentOf(block.sessionId)
    if (agent === undefined) return { ok: false, error: 'the blocked session is no longer known' }
    // compaction-basic lives inside the preset's isolated cordis:group, so the
    // Host realm lookup finds nothing; resolve it through the agent's preset.
    const engine = ctx.get?.('agentPresets')?.serviceFor?.(agent, 'compaction') ?? ctx.get?.('compaction')
    if (engine === undefined) {
      return { ok: false, error: 'no compaction engine is loaded — load @deepseek-ai/dsh-compaction-basic' }
    }
    const controller = new AbortController()
    try {
      const result = await engine.compactNow(agent, controller.signal)
      if (result === null) {
        return { ok: false, error: 'nothing safe to summarize in this session' }
      }
      ledger.clearBlock(block.requestId)
      return { ok: true, summarized: true, detail: { range: result.range ?? null } }
    } catch (error) {
      return { ok: false, error: `compaction failed: ${error?.message ?? String(error)}` }
    }
  }

  const model = {
    limits: () => ({ ...limits }),
    setLimits: (next) => {
      limits = normalizeLimits({ ...limits, ...next })
      return { ...limits }
    },
    snapshot: () => ledger.snapshot(),
    clearBlock: (requestId) => ledger.clearBlock(requestId),
    defaults: () => ({ ...DEFAULT_LIMITS }),
    summarizeBlocked,
    archiveConfig: () => ({ ...archive }),
    setArchiveConfig: (next) => {
      archive = normalizeArchiveConfig({ ...archive, ...(next ?? {}) })
      return { ...archive }
    },
  }
  // Cordis only allows assigning a service that this fiber provided, so the
  // read model is registered as one rather than poked onto the context.
  ctx.provide('handoffGuard', model)
  return model
}
