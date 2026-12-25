/**
 * Fold old image blocks in the outbound request to text notes so only the
 * most recent images stay inline. Runs as a tool-less `agent/pre-step`
 * waterfall listener: it calls next() and rewrites the returned `enter`
 * decision's messages. Off by default (enabled in settings).
 *
 * Limitation: this changes the request the model receives, not the session
 * log; the images remain reconstructable from the session events.
 */
import { trace } from './trace.js'
import { largeContentActive } from './large-content.js'

const FOLDED_TEXT = '[re-session] 较早的图片已折叠以节省上下文（原图仍保存在会话日志中）。'

export function foldImagesInMessages(messages, cfg) {
  const keep = Math.max(0, Number(cfg.keepRecentImages) || 0)
  const keepRounds = Math.max(0, Number(cfg.keepRecentRounds) || 0)
  if (!Array.isArray(messages)) return { messages, folded: 0 }
  // Allocate from the newest message backwards: images in the last keepRounds
  // user turns always stay; outside them only the newest `keep` images stay.
  let userMessagesSeen = 0
  let remaining = keep
  const keepFlags = messages.map(() => null)
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const m = messages[i]
    if (m?.role === 'user') userMessagesSeen += 1
    if (m === null || typeof m !== 'object' || !Array.isArray(m.content)) continue
    const flags = m.content.map(() => false)
    for (let j = m.content.length - 1; j >= 0; j -= 1) {
      if (m.content[j]?.type !== 'image') continue
      if (userMessagesSeen <= keepRounds) {
        flags[j] = true
      } else if (remaining > 0) {
        flags[j] = true
        remaining -= 1
      }
    }
    keepFlags[i] = flags
  }
  let folded = 0
  const out = messages.map((m, idx) => {
    if (m === null || typeof m !== 'object' || !Array.isArray(m.content)) return m
    const flags = keepFlags[idx] ?? m.content.map(() => false)
    let changed = false
    const content = m.content.map((block, j) => {
      if (block?.type !== 'image') return block
      if (flags[j]) return block
      changed = true
      folded += 1
      return { type: 'text', text: FOLDED_TEXT }
    })
    return changed ? { ...m, content } : m
  })
  return { messages: out, folded }
}

export function installImageFold(ctx, controls, logger = ctx.logger ?? console, options = {}) {
  const status = { installed: false, folded: 0, errors: [] }
  async function onPreStep(payload, next) {
    const decision = await next()
    try {
      const cfg = controls.read().imageFold
      const active = largeContentActive(controls, options.tokenGuard)
      if (!active) {
        trace(logger, 'prestep.imageFold', { enabled: false, largeContent: false, result: 'skip' })
        return decision
      }
      if (decision?.kind !== 'enter' || !Array.isArray(decision.messages)) {
        trace(logger, 'prestep.imageFold', { enabled: true, result: 'skip-no-messages', kind: decision?.kind ?? null })
        return decision
      }
      const { messages, folded } = foldImagesInMessages(decision.messages, cfg)
      trace(logger, 'prestep.imageFold', { enabled: true, folded, messages: decision.messages.length, keepRecentImages: cfg.keepRecentImages, keepRecentRounds: cfg.keepRecentRounds })
      if (folded === 0) return decision
      status.folded += folded
      return { ...decision, messages }
    } catch (error) {
      const text = `dsh-re-session: image fold failed: ${error?.message ?? String(error)}`
      status.errors = [...status.errors.slice(-9), text]
      logger.error(text)
      return decision
    }
  }
  try {
    ctx.on('agent/pre-step', onPreStep)
    status.installed = true
  } catch (error) {
    const text = `dsh-re-session: image fold hook is NOT installed: ${error?.message ?? String(error)}`
    status.errors = [text]
    logger.error(text)
  }
  return { status: () => ({ installed: status.installed, folded: status.folded, errors: [...status.errors] }), foldImagesInMessages }
}
