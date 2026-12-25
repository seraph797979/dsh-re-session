/**
 * Per-turn step budget: the agent loop asks the model at most `maxSteps`
 * times per turn. The last step is a tool-less summary step. The final
 * instruction is injected one step earlier so the next request sees both the
 * hidden tools and the summary directive.
 */

import { trace } from './trace.js'
import { createFinalSummary } from './final-summary.js'

export const DEFAULT_STEP_GUARD = Object.freeze({ enabled: false, maxSteps: 30 })

function positiveInt(value, fallback) {
  const n = Number(value)
  return Number.isInteger(n) && n > 0 ? n : fallback
}

export function normalizeStepGuard(raw = {}) {
  return {
    enabled: raw?.enabled === true,
    maxSteps: Math.max(2, positiveInt(raw?.maxSteps, DEFAULT_STEP_GUARD.maxSteps)),
  }
}

/** Visible explanation the final summary must start with. */
export function pauseNotice(maxSteps) {
  return `[dsh-re-session] 本轮已达到每轮 ${maxSteps} 步上限，已由 dsh-re-session 插件暂停后续执行；需要你明确回复“继续”或给出新的指示后才会继续。`
}

export function pauseInstruction(maxSteps) {
  return [
    '[re-session 步数保护]',
    `本轮下一步是第 ${maxSteps} 步（最后一步）；每轮最多 ${maxSteps} 步，工具已禁用，禁止调用任何工具。`,
    '请只输出纯文本，不要只写在 reasoning 中，并严格按以下结构：',
    `1. 第一行原样输出：${pauseNotice(maxSteps)}`,
    '2. 简要总结本轮已完成和未完成事项。',
    '3. 询问用户：是否继续？请回复明确的“继续”或给出新的指示。',
    '不要继续执行任务；不要调用工具。',
  ].join('\n')
}

export function pauseRule(maxSteps) {
  return [
    '## 每轮步数保护（dsh-re-session）',
    `每轮最多 ${maxSteps} 次模型调用；第 ${maxSteps} 步是最后总结步，工具会被禁用，只做总结并询问用户是否继续。`,
    `收到 [re-session 步数保护] 收尾指令时，第一行原样输出：${pauseNotice(maxSteps)}；`,
    '然后简短总结已完成和未完成事项，并询问用户是否继续。用户明确回复“继续”或给出新指示后才继续。',
  ].join('\n')
}

function errorMessage(error) {
  return error?.message ?? String(error)
}

export function installStepGuard(ctx, rawConfig = {}, logger = ctx.logger ?? console, finalSummary = createFinalSummary(ctx, logger)) {
  const store = rawConfig !== null && typeof rawConfig === 'object' && typeof rawConfig.read === 'function'
    ? rawConfig
    : null
  function settings() {
    return normalizeStepGuard(store !== null ? store.read().stepGuard : rawConfig)
  }
  const status = { errors: [], lastArm: null }
  const warnedFinal = new Set()

  function onPreStep(payload, next) {
    const agent = payload?.agent
    const session = agent?.session
    if (agent === undefined || session === undefined) return next()
    const turn = Number(payload?.turn ?? 0)
    const step = Number(payload?.step ?? 0)
    const config = settings()

    if (!config.enabled) {
      trace(logger, 'prestep.stepGuard', { session: session.id, turn, step, enabled: false })
      return next()
    }

    if (step >= config.maxSteps - 1 && !finalSummary.active(agent)) {
      try {
        finalSummary.request(agent, {
          notice: pauseNotice(config.maxSteps),
          instruction: pauseInstruction(config.maxSteps),
          sourceKind: 're-session-step-guard',
          turn,
        })
        status.lastArm = { session: session.id, turn, step, maxSteps: config.maxSteps, at: Date.now() }
        trace(logger, 'stepGuard.arm', { session: session.id, turn, step, maxSteps: config.maxSteps })
        logger.info(
          `dsh-re-session: step guard armed in session ${session.id} at turn ${turn} step ${step}; ` +
          `next step ${config.maxSteps} is the final summary step`,
        )
      } catch (error) {
        status.errors.push(errorMessage(error))
        throw error
      }
    }

    if (step >= config.maxSteps && finalSummary.active(agent)) {
      const key = `${session.id}:${turn}`
      if (!warnedFinal.has(key)) {
        warnedFinal.add(key)
        trace(logger, 'stepGuard.final', { session: session.id, turn, step, maxSteps: config.maxSteps })
        logger.info(
          `dsh-re-session: step guard final summary step in session ${session.id} ` +
          `(turn ${turn}, step ${step}/${config.maxSteps}); tools are hidden`,
        )
      }
    }

    trace(logger, 'prestep.stepGuard', {
      session: session.id,
      turn,
      step,
      enabled: true,
      maxSteps: config.maxSteps,
      active: finalSummary.active(agent),
    })
    return next()
  }

  let promptInstalled = false
  function attachPrompt(promptCtx) {
    try {
      const prompt = promptCtx?.systemPrompt ?? promptCtx?.get?.('systemPrompt')
      if (!prompt || typeof prompt.section !== 'function') {
        throw new Error('systemPrompt.section is unavailable')
      }
      prompt.section({
        name: 're-session:step-guard',
        order: 21,
        interpolate: false,
        text: () => {
          const config = settings()
          return config.enabled ? pauseRule(config.maxSteps) : ''
        },
      })
      promptInstalled = true
    } catch (error) {
      const text = `dsh-re-session: step guard prompt rule NOT injected: ${errorMessage(error)}`
      status.errors.push(text)
      logger.error(text)
    }
  }
  try {
    const prompt = ctx.get?.('systemPrompt')
    if (prompt !== undefined) attachPrompt({ systemPrompt: prompt })
    else if (typeof ctx.inject === 'function') ctx.inject(['systemPrompt'], attachPrompt)
  } catch (error) {
    status.errors.push(`dsh-re-session: step guard prompt setup failed: ${errorMessage(error)}`)
  }

  ctx.on('agent/pre-step', onPreStep)

  return {
    status: () => {
      const config = settings()
      return {
        enabled: config.enabled,
        maxSteps: config.maxSteps,
        promptInstalled,
        errors: [...status.errors],
        lastArm: status.lastArm,
        finalSummary: finalSummary.status?.() ?? null,
      }
    },
    config: () => ({ ...settings() }),
  }
}
