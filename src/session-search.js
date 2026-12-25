/**
 * Full-text index of DSH session logs (user messages, assistant text, tool
 * calls/results) in the same re-session SQLite archive. Incremental by file
 * size/mtime; reuses extract.js's log reader.
 */
import fs from 'node:fs'
import { listSessions, readSessionEvents } from './extract.js'
import { trace } from './trace.js'

function message(error) {
  return error?.message ?? String(error)
}

function textOf(content) {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content.filter(b => b && b.type === 'text' && typeof b.text === 'string').map(b => b.text).join('\n')
}

function docsOfEvents(sessionId, events) {
  const docs = []
  for (let i = 0; i < events.length; i += 1) {
    const event = events[i]
    const data = event?.data
    const seq = Number.isFinite(event?.seq) ? event.seq : i + 1
    const createdAt = Number.isFinite(event?.time) ? event.time : Date.now()
    if (event?.type === 'user/message') {
      const kind = data?.source?.kind
      if (kind && kind !== 'user') continue
      const text = textOf(data?.content).trim()
      if (text !== '') docs.push({ eventSeq: seq, kind: 'user', text, createdAt })
    } else if (event?.type === 'assistant/message') {
      const text = textOf(data?.message?.content ?? data?.content).trim()
      if (text !== '') docs.push({ eventSeq: seq, kind: 'assistant', text, createdAt })
    } else if (event?.type === 'tool/result') {
      const name = data?.toolName ?? data?.name ?? data?.message?.name ?? 'tool'
      const text = (textOf(data?.content) || textOf(data?.message?.content)).trim()
      if (text !== '') docs.push({ eventSeq: seq, kind: 'tool_result', text: `[${name}] ${text.slice(0, 4000)}`, createdAt })
    } else if (event?.type === 'tool/call' && typeof data?.name === 'string') {
      const args = typeof data?.arguments === 'string' ? data.arguments.slice(0, 1000) : ''
      docs.push({ eventSeq: seq, kind: 'tool_call', text: `[${data.name}] ${args}`, createdAt })
    }
  }
  return docs
}

export function indexSessions(store, options = {}) {
  const limit = Number.isFinite(options.limit) ? options.limit : 5000
  const force = options.force === true
  const sessions = listSessions(undefined, limit)
  let indexedFiles = 0
  let docs = 0
  const errors = []
  for (const session of sessions) {
    try {
      const stat = fs.statSync(session.file)
      const prev = store.indexState(session.file)
      if (!force && prev !== undefined && prev.size === stat.size && prev.mtime === Math.floor(stat.mtimeMs)) continue
      const events = readSessionEvents(session.file)
      let added = 0
      for (const doc of docsOfEvents(session.id, events)) {
        if (store.indexSessionDoc({ sessionId: session.id, ...doc })) added += 1
      }
      store.setIndexState({
        path: session.file, sessionId: session.id, size: stat.size, mtime: Math.floor(stat.mtimeMs),
      })
      indexedFiles += 1
      docs += added
    } catch (error) {
      errors.push(`${session.id}: ${message(error)}`)
    }
  }
  trace(options.logger ?? console, 'sessionSearch.indexSessions', { sessions: sessions.length, indexedFiles, docs, errors: errors.length })
  return { indexedFiles, docs, errors }
}
