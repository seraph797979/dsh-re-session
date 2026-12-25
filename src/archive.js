/**
 * Archive old rounds into engram and replace them on the session surface with
 * one checkpoint summary. Runs before a request is built (`agent/pre-step`),
 * which is the only place the outbound surface can still change.
 *
 * Failure policy (confirmed with the user): nothing is truncated unless every
 * batch was summarized, saved to engram and the handoff file was written.
 * A failed summary is retried twice and then reported with explicit options;
 * there is no silent fallback to a different summarizer.
 */
import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { buildHandoffFromEvents, dshHome } from './extract.js'
import { trace } from './trace.js'

const CHECKPOINT_KIND = 'engram-handoff-archive'
const ENGRAM_TAG = 'offloaded-history'
const SAVE_BATCH = 10
const FALLBACK_OPTIONS = Object.freeze([
  'local-excerpt-then-truncate',
  'truncate-without-summary',
  'new-session-handoff',
])

const SUMMARY_SYSTEM = [
  'You compress older rounds of a coding-agent conversation into a handoff note.',
  'Write in the user\'s language. Be concise: decisions, constraints, files/paths, failures, pending items.',
  'Keep concrete identifiers (paths, commands, ids) verbatim. Never invent facts.',
  'Do not address the user; output only the note.',
].join(' ')

export class ArchiveError extends Error {
  constructor(code, message, extra = {}) {
    const hint = code === 'ARCHIVE_SUMMARY_FAILED' || code === 'ARCHIVE_INPUT_TOO_LARGE'
      ? '\n可选处理：本地摘录后截断 / 直接截断（不摘要）/ 生成 Handoff 开新会话（在重铸Session 面板操作）'
      : ''
    super(message + hint)
    this.name = 'ArchiveError'
    this.code = code
    this.options = extra.options ?? [...FALLBACK_OPTIONS]
    this.detail = extra.detail
  }
}

function isCheckpointEvent(event) {
  return event?.type === 'user/message' && event.data?.source?.kind === CHECKPOINT_KIND
}

export function normalizeArchiveConfig(raw = {}) {
  const n = (value, fallback, min = 0) => {
    const x = Number(value)
    return Number.isFinite(x) && x >= min ? x : fallback
  }
  const s = (value, fallback) => (typeof value === 'string' && value.trim() ? value.trim() : fallback)
  return {
    enabled: raw.enabled !== false,
    keepRecentRounds: Math.max(1, Math.floor(n(raw.keepRecentRounds, 10, 1))),
    summaryBatchRounds: Math.max(1, Math.floor(n(raw.summaryBatchRounds, 10, 1))),
    summaryMaxInputTokens: Math.max(256, Math.floor(n(raw.summaryMaxInputTokens, 8000, 256))),
    summaryMaxOutputTokens: Math.max(64, Math.floor(n(raw.summaryMaxOutputTokens, 1200, 64))),
    summaryRetries: Math.max(0, Math.floor(n(raw.summaryRetries, 2, 0))),
    summaryMode: ['local', 'truncate'].includes(s(raw.summaryMode, 'llm')) ? s(raw.summaryMode, 'llm') : 'llm',
    summaryProvider: s(raw.summaryProvider, ''),
    summaryModel: s(raw.summaryModel, ''),
    archiveTag: s(raw.archiveTag, ENGRAM_TAG),
    scope: s(raw.scope, 'project'),
    writeHandoffFile: raw.writeHandoffFile !== false,
  }
}

/**
 * Work out which surface nodes to archive. Only whole, completed turns are
 * eligible; the current active turn (and the system head at node 0) stay.
 * @returns null when no trim is due, else the plan with the shadowed seqs.
 */
export function planArchive(session, config = {}) {
  const cfg = normalizeArchiveConfig(config)
  const events = session.snapshotEvents()
  const eventsBySeq = new Map()
  const turnOfSeq = new Map()
  const turnEvents = new Map()
  const ended = new Set()
  let currentTurn = 0
  let lastTurn = 0
  for (const event of events) {
    eventsBySeq.set(event.seq, event)
    if (event.type === 'turn/start') {
      const raw = Number(event.data?.turn)
      currentTurn = Number.isFinite(raw) ? raw : currentTurn + 1
      if (currentTurn > lastTurn) lastTurn = currentTurn
    }
    if (currentTurn > 0) {
      // Replacement nodes (e.g. a pruned tool/result) get a new seq but keep the
      // original turn; trust the event's own turn or the range guard misfires.
      const explicit = Number(event.data?.turn)
      const turn = Number.isFinite(explicit) && explicit > 0 ? explicit : currentTurn
      turnOfSeq.set(event.seq, turn)
      if (!turnEvents.has(turn)) turnEvents.set(turn, [])
      turnEvents.get(turn).push(event)
    }
    if (event.type === 'turn/end') ended.add(Number(event.data?.turn ?? currentTurn))
  }
  const activeTurn = lastTurn > 0 && !ended.has(lastTurn) ? lastTurn : null

  const surface = [...session.surface.nodes]
  const checkpointSeqs = new Set()
  const normalByTurn = new Map()
  for (let i = 0; i < surface.length; i++) {
    const seq = surface[i]
    const ev = eventsBySeq.get(seq)
    if (ev?.type === 'user/message' && ev.data?.source?.kind === CHECKPOINT_KIND) {
      checkpointSeqs.add(seq)
      continue
    }
    // The system head at node 0 is never rewritable and never counts as a round.
    if (i === 0 && ev?.type === 'system/message') continue
    const turn = turnOfSeq.get(seq)
    if (!Number.isFinite(turn) || turn <= 0) continue
    if (!normalByTurn.has(turn)) normalByTurn.set(turn, [])
    normalByTurn.get(turn).push(seq)
  }

  const turns = [...normalByTurn.keys()].sort((a, b) => a - b)
  const activeInSurface = activeTurn !== null && normalByTurn.has(activeTurn)
  const keepCount = Math.max(0, cfg.keepRecentRounds - (activeTurn !== null && !activeInSurface ? 1 : 0))
  const keepSet = new Set(turns.slice(-keepCount))
  if (activeTurn !== null) keepSet.add(activeTurn)
  const archivedTurns = turns.filter(t => !keepSet.has(t))
  if (archivedTurns.length === 0) return null

  const archivedSet = new Set()
  for (const t of archivedTurns) for (const seq of normalByTurn.get(t)) archivedSet.add(seq)
  const indexOf = new Map(surface.map((seq, i) => [seq, i]))
  const candidates = [...archivedSet, ...checkpointSeqs]
  let startIdx = Math.min(...candidates.map(seq => indexOf.get(seq)))
  let endIdx = Math.max(...candidates.map(seq => indexOf.get(seq)))
  if (!Number.isFinite(startIdx) || !Number.isFinite(endIdx)) return null
  // Node 0 can be the system prompt; rewriting it is forbidden.
  if (startIdx === 0 && eventsBySeq.get(surface[0])?.type === 'system/message') startIdx = 1
  if (startIdx > endIdx) return null

  const shadowed = surface.slice(startIdx, endIdx + 1)
  for (const seq of shadowed) {
    if (checkpointSeqs.has(seq)) continue
    // System-prompt projection replaces earlier prompt nodes in place and
    // stamps them with the current turn. They carry no round content, and the
    // system head is protected above; dropping an older prompt node is safe.
    if (eventsBySeq.get(seq)?.type === 'system/message') continue
    const turn = turnOfSeq.get(seq)
    if (!archivedSet.has(seq) && !archivedTurns.includes(turn)) {
      throw new ArchiveError(
        'ARCHIVE_RANGE_NOT_CONTIGUOUS',
        `refusing to replace a kept surface node (seq ${seq}, turn ${turn ?? '?'}); surface order changed unexpectedly`,
      )
    }
  }

  const previousTexts = []
  for (const seq of shadowed) {
    if (!checkpointSeqs.has(seq)) continue
    const ev = eventsBySeq.get(seq)
    const text = (ev?.data?.content ?? [])
      .filter(block => block?.type === 'text' && typeof block.text === 'string')
      .map(block => block.text)
      .join('\n')
    if (text.trim()) previousTexts.push(text)
  }

  const archivedEventSeqSet = new Set()
  for (const t of archivedTurns) for (const ev of turnEvents.get(t) ?? []) archivedEventSeqSet.add(ev.seq)
  const archivedEvents = events.filter(ev => archivedEventSeqSet.has(ev.seq) && !isCheckpointEvent(ev))

  return {
    archivedTurns,
    shadowedSeqs: shadowed,
    startSeq: shadowed[0],
    endSeq: shadowed[shadowed.length - 1],
    previousCheckpoint: previousTexts.join('\n\n'),
    openTurn: activeTurn,
    turnEvents,
    archivedEvents,
  }
}

function estimateTokens(ctx, text) {
  try {
    const meter = ctx.get?.('tokenMeter')
    if (meter?.estimateMessage) {
      return meter.estimateMessage({
        id: 'engram-handoff-archive-input',
        role: 'user',
        source: { kind: 'user' },
        content: [{ type: 'text', text }],
      })
    }
  } catch { /* fall through to the same fixed-density heuristic the meter documents */ }
  return Math.ceil(text.length / 4)
}

function resolveRoute(ctx, session, cfg) {
  if (cfg.summaryProvider && cfg.summaryModel) {
    return { provider: cfg.summaryProvider, model: cfg.summaryModel }
  }
  const def = ctx.get?.('agentDefaultModel')?.currentSelection?.()
  if (def?.provider && def?.model) return { provider: def.provider, model: def.model }
  const rc = session.requestContext?.()
  if (rc?.provider && rc?.model) return { provider: rc.provider, model: rc.model }
  throw new ArchiveError('NO_SUMMARY_MODEL', 'no provider/model for summarization: configure agent-default-model or summaryProvider/summaryModel')
}

const noReasoningCache = new WeakMap()

async function supportsNoReasoning(ctx, route) {
  const key = `${route.provider}\u0000${route.model}`
  let cache = noReasoningCache.get(ctx)
  if (cache === undefined) {
    cache = new Map()
    noReasoningCache.set(ctx, cache)
  }
  if (cache.has(key)) return cache.get(key)
  let result = false
  try {
    const info = await ctx.get?.('llm')?.resolveModelInfo?.(route.provider, route.model)
    result = info?.reasoning?.efforts?.some(effort => effort.id === 'off') ?? false
  } catch { result = false }
  cache.set(key, result)
  return result
}

async function streamSummary(ctx, route, input, cfg, signal, sessionId) {
  const llm = ctx.get?.('llm')
  if (!llm?.stream) throw new ArchiveError('NO_LLM', 'the llm service is not loaded')
  const messages = [{
    id: randomUUID(),
    role: 'user',
    source: { kind: 'plugin:engram-handoff' },
    content: [{ type: 'text', text: input }],
  }]
  const options = {
    provider: route.provider,
    model: route.model,
    messages,
    system: SUMMARY_SYSTEM,
    maxTokens: cfg.summaryMaxOutputTokens,
    // No sessionId on purpose: it makes the DeepSeek adapter attach the whole
    // pending `dsh_session_log` (~8MB). Big sessions then exceed the gateway
    // body limit and fail with 403. A standalone summary call needs no log.
    purpose: 'engram-handoff-archive',
    signal,
  }
  if (await supportsNoReasoning(ctx, route)) options.reasoningEffort = 'off'
  let deltas = ''
  let blocks = ''
  let finish = null
  for await (const chunk of llm.stream(options)) {
    signal?.throwIfAborted?.()
    if (chunk.type === 'text-delta' && typeof chunk.text === 'string') deltas += chunk.text
    else if (chunk.type === 'block-end' && chunk.block?.type === 'text' && typeof chunk.block.text === 'string') blocks += chunk.block.text
    else if (chunk.type === 'finish') finish = chunk.reason
  }
  if (finish && finish.kind && finish.kind !== 'stop') {
    throw new Error(`summary finish was ${finish.kind}${finish.failure?.message ? `: ${finish.failure.message}` : ''}`)
  }
  const text = (deltas || blocks).trim()
  if (!text) throw new Error('summary was empty')
  return text
}

async function summarizeWithRetry(ctx, route, input, cfg, signal, logger, sessionId) {
  let lastError
  for (let attempt = 1; attempt <= cfg.summaryRetries + 1; attempt++) {
    signal?.throwIfAborted?.()
    try {
      return await streamSummary(ctx, route, input, cfg, signal, sessionId)
    } catch (error) {
      lastError = error
      logger.warn(`dsh-re-session: archive summary attempt ${attempt}/${cfg.summaryRetries + 1} failed on ${route.provider}/${route.model}: ${errorMessage(error)}`)
      if (attempt <= cfg.summaryRetries) await new Promise(resolve => setTimeout(resolve, 300 * attempt))
    }
  }
  throw new ArchiveError(
    'ARCHIVE_SUMMARY_FAILED',
    `summarization failed after ${cfg.summaryRetries + 1} attempts via ${route.provider}/${route.model}: ${lastError?.message ?? String(lastError)}`,
    { detail: { cause: String(lastError?.message ?? lastError) } },
  )
}

async function callEngramSave(ctx, items, { agent, sessionId, scope, signal }) {
  const tools = ctx.get?.('tools')
  const def = tools?.get?.('engram_save', agent)
  if (!def?.execute) {
    throw new ArchiveError(
      'ENGRAM_UNAVAILABLE',
      'engram_save tool is not registered — enable @kenz1117/dsh-engram before archiving',
    )
  }
  const saved = []
  for (let i = 0; i < items.length; i += SAVE_BATCH) {
    signal?.throwIfAborted?.()
    const part = items.slice(i, i + SAVE_BATCH)
    const result = await def.execute({ items: part, scope }, { agent: agent ?? { id: sessionId }, signal })
    if (Array.isArray(result?.failed) && result.failed.length > 0) {
      throw new ArchiveError(
        'ENGRAM_SAVE_FAILED',
        `engram_save rejected ${result.failed.length}/${part.length} archive entries: ${JSON.stringify(result.failed).slice(0, 500)}`,
      )
    }
    if (!result || result.count !== part.length) {
      throw new ArchiveError(
        'ENGRAM_SAVE_FAILED',
        `engram_save saved ${result?.count ?? '?'} of ${part.length} archive entries`,
      )
    }
    saved.push(result)
  }
  return saved
}

function writeArchiveFile(sessionId, text) {
  const dir = path.join(dshHome(), 'handoffs')
  fs.mkdirSync(dir, { recursive: true })
  const safe = String(sessionId).replace(/[^a-zA-Z0-9._-]/g, '_')
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
  const file = path.join(dir, `archive-${safe}-${stamp}.md`)
  fs.writeFileSync(file, text, 'utf8')
  return file
}

/** Message for logs and return values even when the thrown value is not an Error. */
export function errorMessage(error) {
  if (error instanceof Error) return error.message
  const json = JSON.stringify(error)
  return json === undefined ? String(error) : json
}

/** Sessions with an archive run in flight; manual and auto runs share this set. */
const activeArchives = new Map()

/** Timestamp when this session's archive started, or undefined when idle. */
export function archiveInProgress(sessionId) {
  return activeArchives.get(sessionId)
}

/**
 * Summarize batches, save them to engram, and replace the archived surface
 * range with one checkpoint message. Throws before truncation on any failure.
 * One archive per session at a time: a concurrent run is rejected, not queued.
 */
export async function runArchive(ctx, session, options = {}) {
  if (options.dryRun) return runArchiveNow(ctx, session, options)
  const runningSince = activeArchives.get(session.id)
  if (runningSince !== undefined) {
    throw new ArchiveError(
      'ARCHIVE_IN_PROGRESS',
      `archive already in progress for session ${session.id} (started ${new Date(runningSince).toISOString()}); wait for it to finish`,
    )
  }
  activeArchives.set(session.id, Date.now())
  try {
    return await runArchiveNow(ctx, session, options)
  } finally {
    activeArchives.delete(session.id)
  }
}

/** The archive transaction itself; the caller holds the per-session lock. */
async function runArchiveNow(ctx, session, options = {}) {
  const cfg = normalizeArchiveConfig(options.config ?? options)
  const agent = options.agent
  const signal = options.signal
  const logger = options.logger ?? ctx.logger ?? console
  const plan = planArchive(session, cfg)
  const eventsForTrace = typeof session.snapshotEvents === 'function' ? session.snapshotEvents() : []
  trace(logger, 'archive.plan', {
    session: session.id, mode: cfg.summaryMode, dryRun: options.dryRun === true,
    keepRecentRounds: cfg.keepRecentRounds, events: eventsForTrace.length,
    surfaceNodes: Array.isArray(session.surface?.nodes) ? session.surface.nodes.length : null,
    plan: plan === null ? null : { rounds: plan.archivedTurns.length, shadowed: plan.shadowedSeqs.length },
  })
  if (plan === null) {
    trace(logger, 'archive.result', { session: session.id, archived: false, reason: 'within-round-threshold' })
    return { ok: true, archived: false, reason: 'within-round-threshold' }
  }
  if (options.dryRun) {
    return {
      ok: true,
      archived: false,
      dryRun: true,
      plan: {
        archivedTurns: plan.archivedTurns,
        shadowedCount: plan.shadowedSeqs.length,
        startSeq: plan.startSeq,
        endSeq: plan.endSeq,
      },
    }
  }

  const route = cfg.summaryMode === 'llm'
    ? resolveRoute(ctx, session, cfg)
    : { provider: `engram-handoff-${cfg.summaryMode}`, model: cfg.summaryMode === 'local' ? 'mechanical-excerpt' : 'direct-truncate' }
  const report = typeof options.onProgress === 'function' ? options.onProgress : () => {}
  const totalRounds = plan.archivedTurns.length
  report({ phase: cfg.summaryMode === 'truncate' ? 'saving' : 'summarizing', done: 0, total: totalRounds, message: cfg.summaryMode === 'truncate' ? '准备截断…' : '开始摘要…' })
  const batches = []
  if (cfg.summaryMode !== 'truncate') {
    const sizesTried = []
    let size = Math.min(cfg.summaryBatchRounds, plan.archivedTurns.length)
    let i = 0
    while (i < plan.archivedTurns.length) {
      signal?.throwIfAborted?.()
      const turns = plan.archivedTurns.slice(i, i + size)
      const events = []
      for (const t of turns) {
        for (const ev of plan.turnEvents.get(t) ?? []) {
          if (!isCheckpointEvent(ev)) events.push(ev)
        }
      }
      const mechanical = buildHandoffFromEvents(events, { sessionId: session.id, header: session.header }).markdown
      const tokens = estimateTokens(ctx, mechanical) + estimateTokens(ctx, SUMMARY_SYSTEM)
      if (tokens > cfg.summaryMaxInputTokens) {
        if (size <= 2) {
          throw new ArchiveError(
            'ARCHIVE_INPUT_TOO_LARGE',
            `a ${turns.length}-round summary input is ${tokens} tokens, over the ${cfg.summaryMaxInputTokens}-token limit; made ${sizesTried.concat(size).join('→')} attempts`,
            { detail: { turns, tokens, limit: cfg.summaryMaxInputTokens } },
          )
        }
        const next = Math.max(2, Math.floor(size / 2))
        if (next >= size) throw new ArchiveError('ARCHIVE_INPUT_TOO_LARGE', `cannot shrink batch below ${size} rounds (${tokens} tokens)`)
        sizesTried.push(size)
        logger.info(`dsh-re-session: archive batch ${size} rounds is ${tokens} tokens; retrying with ${next} rounds`)
        size = next
        continue
      }
      const summary = cfg.summaryMode === 'local'
        ? mechanical
        : await summarizeWithRetry(ctx, route, mechanical, cfg, signal, logger, session.id)
      batches.push({ turns, tokens, summary, mechanical })
      i += turns.length
      report({ phase: 'summarizing', done: i, total: totalRounds, message: `已摘要 ${i}/${totalRounds} 轮` })
    }
  }
  const newSummaryText = cfg.summaryMode === 'truncate'
    ? '较早轮次已按用户选择直接截断（未生成摘要，原始内容仍在会话日志中）。'
    : batches
      .map(batch => `### 第 ${batch.turns[0]}–${batch.turns[batch.turns.length - 1]} 轮（${batch.turns.length} 轮）\n${batch.summary}`)
      .join('\n\n')
  const prior = plan.previousCheckpoint.trim()
  let handoffFile = null
  const combinedForFile = [prior, newSummaryText].filter(Boolean).join('\n\n')
  if (cfg.writeHandoffFile) {
    handoffFile = writeArchiveFile(session.id, `# Archive: ${session.id}\n\n${combinedForFile}\n`)
  }

  const items = cfg.summaryMode === 'truncate' ? [] : batches.map(batch => ({
    content: `[${ENGRAM_TAG}] session=${session.id} turns=${batch.turns[0]}-${batch.turns[batch.turns.length - 1]}\n${batch.summary}`,
    kind: 'episode',
    importance: 0.6,
  }))
  const engram = items.length === 0 ? [] : await callEngramSave(ctx, items, {
    agent,
    sessionId: session.id,
    scope: cfg.scope,
    signal,
  })

  report({ phase: 'replacing', done: totalRounds, total: totalRounds, message: '写入 engram 完成，替换表层…' })

  const checkpointParts = [
    '## 较早轮次已归档（engram-handoff-archive）',
    prior,
    newSummaryText,
    items.length > 0
      ? `检索原文：engram_search（tag=${ENGRAM_TAG}, session=${session.id}）` +
        (handoffFile ? `；handoff 文件：\`${handoffFile}\`` : '')
      : '本次按用户选择直接截断，未写入 engram；原始事件仍在会话日志中。',
  ].filter(Boolean)
  const message = {
    id: randomUUID(),
    role: 'user',
    source: { kind: CHECKPOINT_KIND, sessionId: session.id },
    content: [{ type: 'text', text: checkpointParts.join('\n\n') }],
  }

  // Re-check the surface has not moved since the plan was computed.
  const surface = [...session.surface.nodes]
  for (const seq of plan.shadowedSeqs) {
    if (!surface.includes(seq)) {
      throw new ArchiveError(
        'ARCHIVE_SURFACE_CHANGED',
        `surface node ${seq} vanished before truncation — the session surface changed during summarization. ` +
        'Nothing was truncated. Click 归档截断 again to recompute the archive plan.',
      )
    }
  }
  const before = surface.length
  let tokensBefore = null
  let tokensAfter = null
  let shadowedTokenCount = null
  try {
    const meter = ctx.get?.('tokenMeter')
    if (meter?.measure) {
      const measurement = meter.measure(session)
      tokensBefore = measurement.totalTokens
      const bySeq = new Map((measurement.nodes ?? []).map(node => [node.seq, node]))
      shadowedTokenCount = 0
      for (const seq of plan.shadowedSeqs) shadowedTokenCount += bySeq.get(seq)?.heuristicTokens ?? 0
    }
  } catch { /* measurement is reported when available */ }
  if (!Number.isFinite(shadowedTokenCount)) {
    // No meter: no contextPressure projection exists to consume this claim, so
    // the exact heuristic need not match; still state a price for the record.
    shadowedTokenCount = plan.shadowedSeqs.reduce((sum, seq) => {
      const event = session.eventAt?.(seq)
      return sum + Math.ceil(JSON.stringify(event?.data ?? {}).length / 4)
    }, 0)
  }

  // Context-pressure projection only shrinks on a replace preceded by a
  // shadow-price claim (compaction/summary or compaction/prune). Mirror the
  // compaction transaction so the UI's context meter refreshes immediately.
  const compactionId = randomUUID()
  const lifecycle = { compactionId, turn: plan.openTurn ?? null }
  const startEvent = session.append('compaction/start', lifecycle)
  let summaryEvent
  try {
    summaryEvent = session.append('compaction/summary', {
      compactionId,
      summary: [{ type: 'text', text: checkpointParts.join('\n\n') }],
      shadowedRange: { start: plan.startSeq, end: plan.endSeq },
      shadowedSeqs: [...plan.shadowedSeqs],
      shadowedTokenCount,
      provider: route.provider,
      model: route.model,
      maxTokens: cfg.summaryMaxOutputTokens,
    })
    session.append('user/message', message, {
      surfaceOp: { op: 'replace', startSeq: plan.startSeq, endSeq: plan.endSeq },
      sourceEventSeqs: [startEvent.seq, summaryEvent.seq, ...plan.shadowedSeqs],
    })
    session.append('compaction/end', lifecycle)
  } catch (error) {
    try { session.append('compaction/end', { ...lifecycle, error: errorMessage(error) }) } catch { /* preserve the original failure */ }
    throw error
  }
  const after = session.surface.nodes.length
  if (after >= before) {
    throw new ArchiveError('ARCHIVE_NOT_APPLIED', `surface replacement did not shrink the surface (${before} → ${after})`)
  }
  try {
    const meter = ctx.get?.('tokenMeter')
    if (meter?.measure) tokensAfter = meter.measure(session).totalTokens
  } catch { /* measurement is reported when available */ }

  logger.info(
    `dsh-re-session: archived ${plan.archivedTurns.length} round(s) ` +
    `(${plan.shadowedSeqs.length} surface nodes → 1 checkpoint), ${batches.length} summary batch(es), ${items.length} engram item(s)`,
  )
  trace(logger, 'archive.result', {
    session: session.id, archived: true, rounds: plan.archivedTurns.length,
    shadowed: plan.shadowedSeqs.length, batches: batches.length, engram: items.length,
    tokensBefore, tokensAfter,
  })
  return {
    ok: true,
    archived: true,
    archivedTurns: plan.archivedTurns,
    shadowedCount: plan.shadowedSeqs.length,
    shadowedTokenCount,
    batches: batches.map(b => ({ turns: b.turns, tokens: b.tokens })),
    engramSaved: items.length,
    handoffFile,
    surfaceBefore: before,
    surfaceAfter: after,
    tokensBefore,
    tokensAfter,
  }
}

/** Archive only when the round threshold is exceeded. */
export async function archiveIfNeeded(ctx, session, options = {}) {
  return runArchive(ctx, session, options)
}

export { FALLBACK_OPTIONS, ENGRAM_TAG, CHECKPOINT_KIND }
