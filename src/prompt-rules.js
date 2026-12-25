/**
 * Inject checked rules into DSH's system prompt.
 *
 * One dynamic section reads the controls store each assembly, so checking or
 * unchecking a rule takes effect without re-registering a section or
 * restarting the plugin. `interpolate: false` keeps literal `{{...}}` in user
 * rule text from being parsed as prompt variables.
 */

import { trace } from './trace.js'

function message(error) {
  return error?.message ?? String(error)
}

export const MAX_PROMPT_RULES_CHARS = 4096

export function installPromptRules(ctx, store, logger = ctx.logger ?? console) {
  const status = {
    installed: false,
    activeCount: 0,
    warnings: [],
    errors: [],
  }

  let lastStoreError = ''

  function buildText() {
    try {
      const controls = store.read()
      const fileError = store.status?.().error ?? ''
      if (fileError !== lastStoreError) {
        lastStoreError = fileError
        if (fileError !== '') logger.error(`dsh-re-session: prompt rules store error: ${fileError}`)
      }
      const active = controls.rules.filter((rule) => rule.enabled && rule.text.trim() !== '')
      status.activeCount = active.length
      status.errors = fileError === '' ? [] : [`controls file error: ${fileError}`]
      if (active.length === 0) {
        trace(logger, 'systemPrompt.rules', { active: 0, injected: false, error: fileError })
        return ''
      }
      const full = active
        .map((rule) => `## ${rule.title}\n${rule.text.trim()}`)
        .join('\n\n')
      if (full.length > MAX_PROMPT_RULES_CHARS) {
        const marker = `\n\n[re-session] 规则文本超过 ${MAX_PROMPT_RULES_CHARS} 字符上限，已截断（原 ${full.length} 字符）`
        const kept = full.slice(0, MAX_PROMPT_RULES_CHARS - marker.length)
        const warning = `dsh-re-session: prompt rules exceeded ${MAX_PROMPT_RULES_CHARS} chars (${full.length}); truncated`
        status.warnings = [warning]
        logger.warn(warning)
        trace(logger, 'systemPrompt.rules', { active: active.length, chars: full.length, truncated: true, kept: kept.length })
        return kept + marker
      }
      status.warnings = []
      trace(logger, 'systemPrompt.rules', { active: active.length, chars: full.length, truncated: false })
      return full
    } catch (error) {
      const text = `dsh-re-session: prompt rules are NOT injected: ${message(error)}`
      status.errors = [text]
      logger.error(text)
      return ''
    }
  }

  function attach(promptCtx) {
    try {
      const prompt = promptCtx?.systemPrompt ?? promptCtx?.get?.('systemPrompt')
      if (!prompt || typeof prompt.section !== 'function') {
        throw new Error('systemPrompt.section is unavailable')
      }
      prompt.section({
        name: 're-session:rules',
        order: 20,
        interpolate: false,
        text: () => buildText(),
      })
      status.installed = true
    } catch (error) {
      const text = `dsh-re-session: prompt rules are NOT injected: ${message(error)}`
      status.errors = [text]
      logger.error(text)
    }
  }

  let direct
  try { direct = ctx.get?.('systemPrompt') } catch { direct = undefined }
  if (direct !== undefined) {
    attach({ systemPrompt: direct })
  } else if (typeof ctx.inject === 'function') {
    ctx.inject(['systemPrompt'], attach)
  } else {
    const text = 'dsh-re-session: prompt rules NOT injected — systemPrompt service is unavailable'
    status.errors = [text]
    logger.error(text)
  }

  return {
    status: () => {
      try {
        status.activeCount = store.read().rules
          .filter((rule) => rule.enabled && rule.text.trim() !== '').length
        const fileError = store.status?.().error
        status.errors = fileError ? [`controls file error: ${fileError}`] : []
      } catch { /* buildText reports read errors */ }
      return {
        installed: status.installed,
        activeCount: status.activeCount,
        errors: [...status.errors],
        warnings: [...status.warnings],
      }
    },
    preview: () => buildText(),
  }
}
