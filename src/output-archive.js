/**
 * Front-door token guard: fold large successful tool results into a short
 * pointer and index every successful tool output in the local archive DB.
 *
 * All failures are visible: a failed archive keeps the original result and
 * records an error in the log and in the panel status.
 */
import { openArchiveDb } from './archive-db.js'
import { indexSessions } from './session-search.js'
import { trace } from './trace.js'

const SKIP_TOOLS = new Set([
  're_session_archive', 'todo_write', 'present', 'ask_user_question',
])

function message(error) {
  return error?.message ?? String(error)
}

function contentText(content) {
  if (!Array.isArray(content) || content.length === 0) return null
  let text = ''
  for (const block of content) {
    if (block === null || typeof block !== 'object' || block.type !== 'text' || typeof block.text !== 'string') return null
    if (text !== '') text += '\n'
    text += block.text
  }
  return text
}

export function installOutputArchive(ctx, controls, logger = ctx.logger ?? console, options = {}) {
  const status = { installed: false, dbPath: '', errors: [] }
  let db = null

  function ensureDb() {
    if (db !== null) return db
    db = openArchiveDb({ path: options.dbPath })
    status.dbPath = db.path
    return db
  }

  function recordError(text) {
    status.errors = [...status.errors.slice(-9), text]
    logger.error(text)
  }

  function settings() {
    const cfg = controls.read().outputArchive
    return cfg
  }

  function pointerText({ id, toolName, byteSize, thresholdBytes }) {
    return [
      `[re-session 输出归档] 工具 ${toolName} 的输出共 ${byteSize} 字节，超过阈值 ${thresholdBytes} 字节，完整内容已归档，id=${id}。`,
      `取回全文：调用 re_session_archive，参数 {"action":"get","id":"${id}"}（可分页，单次最多 16384 字符）。`,
      '检索归档：调用 re_session_archive，参数 {"action":"search","query":"<关键词>"}。',
    ].join('\n')
  }

  async function onPostExecute(exec, result, next) {
    let cfg = null
    try { cfg = settings() } catch { /* reported below when needed */ }
    const originalText = contentText(result?.content)
    trace(logger, 'postExecute.outputArchive', {
      tool: exec?.name ?? null, enabled: cfg?.enabled ?? null, isError: result?.isError === true,
      skip: Boolean(exec && SKIP_TOOLS.has(exec.name)), threshold: cfg?.thresholdBytes ?? null,
      originalBytes: originalText === null ? null : Buffer.byteLength(originalText, 'utf8'),
    })
    // Run the rest of the post-execute chain (other plugins still do their
    // work and may block). The decision they return is kept for non-folded
    // results; for a large original result we return our pointer afterward so
    // another truncating listener cannot replace the complete archived text
    // with a lossy head/tail preview.
    const decision = await next()
    try {
      if (decision?.kind !== 'accept') return decision
      if (cfg === null) {
        recordError('dsh-re-session: output archive settings unavailable; original output kept')
        return decision
      }
      if (!cfg.enabled) return decision
      if (exec === null || typeof exec !== 'object') return decision
      if (result?.isError === true) return decision
      if (SKIP_TOOLS.has(exec.name)) return decision
      if (Object.hasOwn(decision, 'value')) return decision
      const text = originalText ?? contentText(decision.content ?? result?.content)
      if (text === null) return decision
      const byteSize = Buffer.byteLength(text, 'utf8')
      const big = byteSize > cfg.thresholdBytes
      let store
      try {
        store = ensureDb()
      } catch (error) {
        recordError(`dsh-re-session: output archive DB unavailable, output kept unarchived: ${message(error)}`)
        trace(logger, 'postExecute.outputArchive.result', { tool: exec.name, outcome: 'db-unavailable', error: message(error) })
        return decision
      }
      let row
      try {
        row = store.insertOutput({
          sessionId: typeof exec.agent?.session?.id === 'string' ? exec.agent.session.id : '',
          toolName: String(exec.name ?? ''),
          callId: typeof exec.callId === 'string' ? exec.callId : null,
          content: text,
          replaced: big,
        })
      } catch (error) {
        recordError(`dsh-re-session: output archive write failed for ${exec.name} (${byteSize} B): ${message(error)}; original output kept`)
        trace(logger, 'postExecute.outputArchive.result', { tool: exec.name, outcome: 'write-failed', bytes: byteSize, error: message(error) })
        return decision
      }
      trace(logger, 'postExecute.outputArchive.result', {
        tool: exec.name, session: exec.agent?.session?.id ?? null, id: row.id, bytes: byteSize,
        threshold: cfg.thresholdBytes, outcome: big ? 'replaced-with-pointer' : 'indexed-only',
      })
      if (!big) return decision
      return {
        ...decision,
        kind: 'accept',
        content: [{ type: 'text', text: pointerText({
          id: row.id, toolName: exec.name, byteSize, thresholdBytes: cfg.thresholdBytes,
        }) }],
      }
    } catch (error) {
      recordError(`dsh-re-session: output archive post-execute failed: ${message(error)}`)
      return decision
    }
  }

  // Prepend: run first/outermost so a later truncating listener cannot
  // overwrite the pointer for an output we archived in full.
  ctx.on('tools/post-execute', onPostExecute, { prepend: true })
  status.installed = true

  // ----- agent tool: re_session_archive -----
  async function toolExecute(args) {
    trace(logger, 'tool.re_session_archive', { action: String(args?.action ?? ''), id: args?.id ?? null, query: args?.query ?? null })
    try {
      const action = String(args?.action ?? '')
      const store = ensureDb()
      if (action === 'get') {
        if (typeof args.id !== 'string' || args.id === '') throw new Error('id is required')
        const out = store.getOutput(args.id, { offset: args.offset, limit: args.limit })
        return JSON.stringify(out)
      }
      if (action === 'search') {
        if (typeof args.query !== 'string' || args.query.trim() === '') throw new Error('query is required')
        const out = store.searchChunks(args.query, { limit: args.limit, sessionId: args.sessionId })
        return JSON.stringify(out)
      }
      if (action === 'list') {
        return JSON.stringify({ items: store.listOutputs({ limit: args.limit, offset: args.offset, sessionId: args.sessionId }) })
      }
      if (action === 'stats') {
        return JSON.stringify(store.stats())
      }
      throw new Error(`unknown action: ${action}`)
    } catch (error) {
      return `Error: ${message(error)}`
    }
  }

  async function attachTools(scope) {
    try {
      const tools = scope?.tools ?? scope?.get?.('tools')
      if (!tools || typeof tools.register !== 'function') throw new Error('tools.register is unavailable')
      const mod = await import('@deepseek-ai/dsh-tools')
      const defineTool = mod.defineTool
      if (typeof defineTool !== 'function') throw new Error('defineTool is unavailable in @deepseek-ai/dsh-tools')
      const tool = defineTool({
        name: 're_session_archive',
        description: 'Search and read tool outputs archived by dsh-re-session. Use action=get with an archive id from a pointer, or action=search with a keyword. Returns bounded text; use offset/limit to page through a long output.',
        parameters: {
          action: { type: 'string', required: true, description: 'search | get | list | stats' },
          id: { type: 'string', description: 'archive id (for action=get)' },
          query: { type: 'string', description: 'keyword (for action=search)' },
          sessionId: { type: 'string', description: 'optional session filter' },
          offset: { type: 'number', description: 'character offset (get) or item offset (list)' },
          limit: { type: 'number', description: 'result limit; default 5 for search, 10 for list, 8192 for get' },
        },
        output: {
          schema: { type: 'string' },
          render: (_args, value) => [{ type: 'text', text: String(value) }],
        },
        execute: toolExecute,
      })
      tools.register(tool)
      trace(logger, 'tool.re_session_archive.registration', { ok: true })
    } catch (error) {
      recordError(`dsh-re-session: re_session_archive tool is NOT registered: ${message(error)}`)
      trace(logger, 'tool.re_session_archive.registration', { ok: false, error: message(error) })
    }
  }

  if (typeof ctx.inject === 'function') {
    ctx.inject(['tools'], attachTools)
  } else {
    try { void attachTools(ctx) } catch (error) {
      recordError(`dsh-re-session: re_session_archive tool is NOT registered: ${message(error)}`)
    }
  }

  return {
    status: () => ({
      installed: status.installed,
      dbPath: status.dbPath || options.dbPath || '',
      errors: [...status.errors],
    }),
    list: (input = {}) => storeCall(() => ({ items: ensureDb().listOutputs(input) })),
    get: (input = {}) => storeCall(() => ensureDb().getOutput(input.id, input)),
    search: (input = {}) => storeCall(() => ensureDb().searchChunks(input.query, input)),
    stats: () => storeCall(() => ensureDb().stats()),
    remove: (input = {}) => storeCall(() => {
      const removed = ensureDb().removeOutput(input.id)
      if (!removed) throw new Error(`archive id not found: ${String(input.id)}`)
      return { removed: true }
    }),
    prune: (input = {}) => storeCall(() => ensureDb().prune(input)),
    searchSessions: (input = {}) => storeCall(() => ensureDb().searchSessionDocs(input.query, input)),
    sessionIndexStats: () => storeCall(() => ensureDb().sessionIndexStats()),
    indexSessions: (input = {}) => storeCall(() => indexSessions(ensureDb(), { ...input, logger })),
  }

  function storeCall(fn) {
    try {
      return { ok: true, ...fn() }
    } catch (error) {
      recordError(`dsh-re-session: archive operation failed: ${message(error)}`)
      return { ok: false, error: message(error) }
    }
  }
}
