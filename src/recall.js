/**
 * State block (push, not pull): after an archive/compaction, inject a small
 * deterministic block of the session's key state so the model is told what it
 * may have forgotten and how to retrieve details from the archive.
 *
 * Candidate extraction and scoring reuse context-mode's compaction modules
 * (vendored under src/vendor/context-mode).
 */
import { randomUUID } from 'node:crypto'
import { buildCandidates } from './vendor/context-mode/compaction/candidates.js'
import { scoreCandidates } from './vendor/context-mode/compaction/score.js'
import { trace } from './trace.js'

const STATE_BUDGET = 2048
const MARKER = '[re-session 状态块]'
const FILE_TOOLS = new Set(['write', 'edit', 'write_file', 'edit_file', 'apply_patch', 'multi_edit'])

function message(error) {
  return error?.message ?? String(error)
}

function textOf(content) {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content.filter(b => b && b.type === 'text' && typeof b.text === 'string').map(b => b.text).join('\n')
}

function filesOfInput(input) {
  const out = []
  if (input === null || typeof input !== 'object') return out
  for (const key of ['file_path', 'filePath', 'path', 'target_file', 'notebook_path']) {
    if (typeof input[key] === 'string' && input[key].trim() !== '') out.push(input[key].trim())
  }
  return out
}

/**
 * Turn DSH session events into context-mode StateRow records.
 * kind mapping: user message -> prompt; file tool call -> edit; failed tool result -> toolerr.
 */
export function rowsFromEvents(events, sessionId) {
  const rows = []
  let turn = 0
  const seqOf = (event, index) => Number.isFinite(event?.seq) ? event.seq : index + 1
  for (let i = 0; i < events.length; i += 1) {
    const event = events[i]
    const data = event?.data
    if (event?.type === 'user/message') {
      const kind = data?.source?.kind
      if (kind && kind !== 'user') continue
      const text = textOf(data?.content).trim()
      if (text === '') continue
      turn += 1
      rows.push({
        seq: seqOf(event, i), session_id: sessionId, kind: 'prompt', tool: null, key: null,
        path: null, ok: 1, body: text, turn,
      })
    } else if (event?.type === 'tool/call' && typeof data?.name === 'string') {
      if (!FILE_TOOLS.has(data.name)) continue
      let input = {}
      try { input = JSON.parse(data.arguments ?? '{}') } catch { input = {} }
      for (const file of filesOfInput(input)) {
        rows.push({
          seq: seqOf(event, i), session_id: sessionId, kind: 'edit', tool: data.name, key: null,
          path: file, ok: 1, body: file, turn: Math.max(1, turn),
        })
      }
    } else if (event?.type === 'tool/result') {
      const failed = data?.isError === true || data?.message?.isError === true
      if (!failed) continue
      const name = data?.toolName ?? data?.name ?? data?.message?.name ?? 'tool'
      const text = (textOf(data?.content) || textOf(data?.message?.content)).trim()
      if (text === '') continue
      const firstLine = text.split('\n').find(l => l.trim() !== '')?.trim() ?? ''
      rows.push({
        seq: seqOf(event, i), session_id: sessionId, kind: 'toolerr', tool: name,
        key: firstLine.slice(0, 120), path: null, ok: 0, body: text.slice(0, 640),
        turn: Math.max(1, turn),
      })
    }
  }
  return { rows, turns: turn }
}

function bytesOf(text) {
  return Buffer.byteLength(text, 'utf8')
}

export function renderBlock({ sessionId, rows, currentTurn, archiveLines, notes = [] }) {
  const lines = [`${MARKER} session=${sessionId}`]
  let used = bytesOf(lines[0]) + 1
  const append = (line) => {
    if (typeof line !== 'string' || line.trim() === '') return false
    const clean = line.replace(/\r/g, ' ').trim()
    const cost = bytesOf(clean) + 1
    if (used + cost > STATE_BUDGET - 80) return false
    lines.push(clean)
    used += cost
    return true
  }

  const set = buildCandidates(rows, sessionId)
  if (set.lastRequest !== null) append(set.lastRequest.text)

  const sections = [
    [...set.openErrors],
    [...set.changedFiles],
    [...set.decisions],
    [...set.earlierRequests],
  ].map(list => scoreCandidates(list, currentTurn).sort((a, b) => b.score - a.score))

  for (const list of sections) {
    for (const c of list) {
      const line = c.bytes > 640 ? `#${c.seq} (${c.bytes} B) 内容较长，见会话日志` : c.text
      if (!append(line)) break
    }
  }
  for (const line of archiveLines) {
    if (!append(line)) break
  }
  for (const note of notes) append(note)
  lines.push('检索/取回：调用 re_session_archive {"action":"search","query":"..."} 或 {"action":"get","id":"..."}')
  lines.push(`[/re-session 状态块]`)
  return lines.join('\n')
}

export function installRecall(ctx, controls, archiveController, logger = ctx.logger ?? console, options = {}) {
  const status = { installed: false, injected: 0, errors: [] }
  const lastInjectedSeq = new Map()

  function recordError(text) {
    status.errors = [...status.errors.slice(-9), text]
    logger.error(text)
  }

  function archiveLinesFor(sessionId, limit = 5) {
    if (!archiveController || typeof archiveController.list !== 'function') return []
    try {
      const res = archiveController.list({ sessionId, limit })
      if (!res?.ok) return []
      return (res.items ?? []).map(item =>
        `archive ${item.id} ${item.toolName} ${item.byteSize} B` + (item.replaced ? ' (已替换原文)' : ''))
    } catch {
      return []
    }
  }

  function buildFor(agent) {
    const session = agent?.session
    const sessionId = session?.id
    if (typeof sessionId !== 'string') throw new Error('agent session id is unavailable')
    const events = typeof session.snapshotEvents === 'function' ? session.snapshotEvents() : []
    const { rows, turns } = rowsFromEvents(events, sessionId)
    return renderBlock({
      sessionId, rows, currentTurn: turns + 1,
      archiveLines: archiveLinesFor(sessionId),
    })
  }

  function latestCompaction(events) {
    for (let i = events.length - 1; i >= 0; i -= 1) {
      const e = events[i]
      if (e?.type === 'compaction/end' && !e.data?.error) return { index: i, seq: e.seq ?? i + 1 }
      if (e?.type === 'compaction/summary') return { index: i, seq: e.seq ?? i + 1 }
    }
    return null
  }

  function hasMarkerAfter(events, index) {
    for (let i = events.length - 1; i > index; i -= 1) {
      const e = events[i]
      if (e?.type === 'user/message') {
        const text = textOf(e.data?.content)
        if (text.includes(MARKER)) return true
      }
    }
    return false
  }

  function injectNow(agent, reason = 'archive') {
    const sessionId = agent?.session?.id
    if (typeof sessionId !== 'string') {
      recordError(`dsh-re-session: state block not injected (${reason}): agent session id unavailable`)
      return false
    }
    try {
      const block = buildFor(agent)
      const msg = {
        id: randomUUID(),
        role: 'user',
        source: { kind: 're-session-state', sessionId },
        content: [{ type: 'text', text: block }],
      }
      if (typeof agent.inject === 'function') agent.inject(msg)
      else if (typeof agent.steer === 'function') agent.steer(msg)
      else throw new Error('agent.inject/steer unavailable')
      status.injected += 1
      try {
        const events = typeof agent?.session?.snapshotEvents === 'function' ? agent.session.snapshotEvents() : []
        const comp = latestCompaction(events)
        if (comp !== null) lastInjectedSeq.set(sessionId, comp.seq)
      } catch { /* marker check on the next step still prevents a duplicate */ }
      logger.info(`dsh-re-session: state block injected (${reason}, ${bytesOf(block)} B)`)
      trace(logger, 'stateBlock.inject', { session: sessionId, reason, bytes: bytesOf(block), ok: true })
      return true
    } catch (error) {
      recordError(`dsh-re-session: state block injection failed (${reason}): ${message(error)}`)
      trace(logger, 'stateBlock.inject', { session: sessionId, reason, ok: false, error: message(error) })
      return false
    }
  }

  async function onPreStep(payload, next) {
    try {
      const agent = payload?.agent
      const session = agent?.session
      if (session !== undefined && typeof session.snapshotEvents === 'function') {
        const events = session.snapshotEvents()
        const comp = latestCompaction(events)
        let compInfo = null
        if (comp !== null) {
          const marked = hasMarkerAfter(events, comp.index)
          compInfo = { seq: comp.seq, marked }
          if (!marked && lastInjectedSeq.get(session.id) !== comp.seq) {
            injectNow(agent, 'compaction')
          }
        }
        trace(logger, 'prestep.recall', {
          session: session.id, events: events.length,
          compaction: compInfo, lastInjectedSeq: lastInjectedSeq.get(session.id) ?? null,
        })
      } else {
        trace(logger, 'prestep.recall', { session: session?.id ?? null, result: 'skip-no-session-events' })
      }
    } catch (error) {
      recordError(`dsh-re-session: state block pre-step check failed: ${message(error)}`)
    }
    return next()
  }

  if (options.noHooks !== true) {
    try {
      ctx.on('agent/pre-step', onPreStep)
      status.installed = true
    } catch (error) {
      recordError(`dsh-re-session: state block hook is NOT installed: ${message(error)}`)
    }
  }

  return {
    status: () => ({ installed: status.installed, injected: status.injected, errors: [...status.errors] }),
    injectNow,
    buildBlock: (agent) => buildFor(agent),
    renderBlock,
    rowsFromEvents,
  }
}
