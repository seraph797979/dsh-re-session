/**
 * Outbound Token Guard — host half of dsh-re-session.
 *
 * Responsibilities, and the boundary of what this plugin can honestly do:
 *
 *  - Pre-measure every outbound LLM request (top level and nested tool-loop
 *    requests; `agent/pre-step` fires for both) with the official
 *    `ctx.tokenMeter`.
 *  - Compare against soft / hard / fuse thresholds per session.
 *  - On the hard threshold, refuse the request by rejecting the step and
 *    record a `token:over_limit` event for the Widget.
 *  - Offer the two remedies DSH actually supports: summarize the history via
 *    the existing `ctx.compaction` engine, or abandon and start a fresh
 *    session from a handoff document.
 *
 * What it deliberately does not do:
 *
 *  - It never rewrites the outbound messages array. `llm/stream` receives a
 *    deep-frozen request and the agent loop builds `messages` from the
 *    session surface; a third-party plugin cannot remove history in place.
 *    Claiming otherwise would be the silent-degradation failure this project
 *    forbids: the user would believe tokens were cut when they were not.
 *  - It does not implement its own summarizer. Summarization is delegated to
 *    whichever CompactionEngine is loaded.
 *
 * Every refusal writes a log line naming the session, the measured tokens and
 * the threshold that tripped, so a blocked turn is never silent.
 */

/** Threshold defaults, from the requirement doc section 7.3 (input-token scope). */
export const DEFAULT_LIMITS = Object.freeze({
  enabled: true,
  soft: 150000,
  hard: 180000,
  fuse: 200000,
  monitorSubRequests: true,
})

/** Read one positive integer, falling back to `fallback` for anything else. */
function positiveInt(value, fallback) {
  const n = Number(value)
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback
}

/** Normalize user config into a complete limit set, preserving the soft<=hard<=fuse order. */
export function normalizeLimits(raw = {}) {
  const soft = positiveInt(raw.soft, DEFAULT_LIMITS.soft)
  const hard = Math.max(positiveInt(raw.hard, DEFAULT_LIMITS.hard), soft)
  const fuse = Math.max(positiveInt(raw.fuse, DEFAULT_LIMITS.fuse), hard)
  return {
    enabled: raw.enabled !== false,
    soft,
    hard,
    fuse,
    monitorSubRequests: raw.monitorSubRequests !== false,
  }
}

/**
 * Classify one measurement.
 * @param tokens - measured input tokens for the request about to leave.
 * @param limits - normalized limits.
 * @returns the zone, which is also the action the caller must take.
 */
export function classify(tokens, limits) {
  if (tokens >= limits.fuse) return 'fuse'
  if (tokens >= limits.hard) return 'hard'
  if (tokens >= limits.soft) return 'soft'
  return 'green'
}

/** Error returned to the agent loop so a blocked step fails visibly instead of quietly proceeding. */
/**
 * Media blocks are excluded from the guard's token count (user requirement:
 * only text counts as context for the guard); media too large for DSH to read
 * is rejected at tool pre-execute instead of being archived or converted here.
 * Text blocks — including text extracted from PDFs and long tool output — are
 * always counted, so the guard still protects the real context budget.
 */
export const MEDIA_BLOCK_TYPES = Object.freeze(new Set([
  'image', 'file', 'audio', 'video', 'pdf', 'document', 'attachment', 'binary', 'blob', 'resource',
]))

export function isMediaBlock(block) {
  return block !== null && typeof block === 'object' && MEDIA_BLOCK_TYPES.has(block.type)
}

/**
 * Measure the outbound request for the token guard. Non-text media blocks are
 * excluded from the count; when none are present the official meter
 * measurement is used unchanged.
 * @param session - live session about to send a request.
 * @param meter - ctx.tokenMeter service.
 * @returns `{ tokens, mode, imagesExcluded, mediaExcluded }`.
 */
export function measureGuardTokens(session, meter) {
  try {
    const messages = typeof session?.deriveMessages === 'function' ? session.deriveMessages() : undefined
    if (Array.isArray(messages) && typeof meter?.estimateMessage === 'function') {
      let tokens = 0
      let media = 0
      for (const message of messages) {
        if (message === null || typeof message !== 'object') continue
        const content = Array.isArray(message.content)
          ? message.content.filter(block => !isMediaBlock(block))
          : message.content
        if (Array.isArray(message.content)) media += message.content.length - (Array.isArray(content) ? content.length : 0)
        tokens += meter.estimateMessage({ ...message, content })
      }
      if (media > 0) return { tokens, mode: 'text-only', imagesExcluded: media, mediaExcluded: media }
    }
  } catch { /* fall through to the official measurement */ }
  const total = meter.measure(session).totalTokens
  return { tokens: total, mode: 'meter', imagesExcluded: 0, mediaExcluded: 0 }
}

export class TokenGuardBlockedError extends Error {
  code = 'TOKEN_GUARD_BLOCKED'
  name = 'TokenGuardBlockedError'
  /** @param detail - session, measurement and zone that produced the block. */
  constructor(detail) {
    super(
      `dsh-re-session: outbound request blocked by the token guard — ` +
      `${detail.tokens} input tokens >= ${detail.limit} (${detail.zone}) in session ${detail.sessionId}. ` +
      `Open the Re-session panel to summarize the history or abandon and start a new session from a handoff document.`,
    )
    this.detail = detail
  }
}
