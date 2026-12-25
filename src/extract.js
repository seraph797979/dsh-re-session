/**
 * Mechanical handoff extraction from DSH session logs and the engram store.
 *
 * No LLM calls. Every section is derived by structure rules so the output is
 * deterministic, auditable, and cheap enough for very large logs.
 *
 * Real v4 log event shape: `{ type, seq, time, data }`. Messages live under
 * `data`; `user/message` carries `data.content`, `assistant/message` and
 * `tool/result` carry `data.message.content`, and `tool/call` carries
 * `data.name` with `data.arguments` as a JSON *string*.
 */
import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
import os from 'node:os'

const ZSTD_MAGIC = Buffer.from([0x28, 0xb5, 0x2f, 0xfd])

/** DSH data root: `$DSH_HOME`, else `~/.dsh`. */
export function dshHome() {
  const fromEnv = process.env.DSH_HOME
  return fromEnv !== undefined && fromEnv.trim() !== '' ? fromEnv.trim() : path.join(os.homedir(), '.dsh')
}

/** Root directory holding every workspace's session logs. */
export function sessionsRoot() {
  return path.join(dshHome(), 'sessions')
}

/** Root directory holding every engram SQLite store. */
export function engramRoot() {
  return path.join(dshHome(), 'engram')
}

/**
 * Decode a whole `.jsonl.zstd` log.
 *
 * The file is a chain of concatenated zstd frames, so one decompress call
 * yields only the first frame (often just the `session` header). Every frame
 * start is located by its magic.
 * @param buffer - full file contents.
 * @returns the concatenated decoded text.
 */
export function decompressFrames(buffer) {
  const starts = []
  for (let i = 0; i + 4 <= buffer.length; i++) {
    if (buffer[i] === ZSTD_MAGIC[0] && buffer[i + 1] === ZSTD_MAGIC[1]
      && buffer[i + 2] === ZSTD_MAGIC[2] && buffer[i + 3] === ZSTD_MAGIC[3]) starts.push(i)
  }
  if (starts.length === 0) throw new Error('not a zstd log: no frame magic found')
  const parts = []
  for (let k = 0; k < starts.length; k++) {
    const end = k + 1 < starts.length ? starts[k + 1] : buffer.length
    try {
      parts.push(zlib.zstdDecompressSync(buffer.subarray(starts[k], end)).toString('utf8'))
    } catch {
      // A trailing partial frame is normal while a session is still writing.
    }
  }
  return parts.join('')
}

/**
 * Parse decoded log text into events, skipping unparseable lines.
 * @param text - decoded JSONL.
 */
export function parseEvents(text) {
  const events = []
  for (const line of text.split('\n')) {
    if (!line.trim()) continue
    try { events.push(JSON.parse(line)) } catch { /* partial trailing line */ }
  }
  return events
}

/** Decode one session log by absolute file path. */
export function readSessionEvents(file) {
  return parseEvents(decompressFrames(fs.readFileSync(file)))
}

/**
 * Recover a readable workspace path from the encoded directory name.
 *
 * The encoding is lossy: path separators became `-` and real `-` stayed `-`,
 * so `C:\Users\x\my-proj` and `C:\Users\x\my\proj` encode alike. Only `_` is
 * recoverable (`~5F`). The session header's `cwd` is authoritative; this is a
 * best-effort label for listings that have not read a header yet.
 * @param name - encoded directory name such as `--D-Study-AIGC~5B66~4E60-x--`.
 */
export function decodeWorkspace(name) {
  let body = name
  if (body.startsWith('--') && body.endsWith('--')) body = body.slice(2, -2)
  return body.replace(/~5F/g, '_').replace(/~/g, '%')
}

/**
 * Read the authoritative `cwd` from a session log's header event.
 *
 * Only the first frame is read: the header is always its first record, so this
 * is cheap even for a very large log.
 * @param file - absolute path to `session.v4.jsonl.zstd`.
 * @returns the recorded cwd, or `null` when unavailable.
 */
/**
 * Read the leading frames of a session log once and recover the two labels the
 * Web UI needs: the header `cwd` (first event) and the sidebar title (the
 * `session/title` event). Both live at low sequence numbers — titles are the
 * fallback line then an LLM title — so a bounded head read is enough and avoids
 * decompressing the whole file just to label a listing.
 * @param file - session log path.
 * @param maxBytes - head window; frames are small, 256 KB covers every title.
 * @returns {{ cwd: string | null, title: string | null }}
 */
export function readSessionHead(file, maxBytes = 256 * 1024) {
  let head
  try {
    const fd = fs.openSync(file, 'r')
    try {
      const buffer = Buffer.alloc(maxBytes)
      const read = fs.readSync(fd, buffer, 0, maxBytes, 0)
      head = buffer.subarray(0, read)
    } finally {
      fs.closeSync(fd)
    }
  } catch { return { cwd: null, title: null } }
  const out = decompressFramesSafe(head)
  let cwd = null
  let title = null
  for (const line of out.split('\n')) {
    if (!line) continue
    let event
    try { event = JSON.parse(line) } catch { continue }
    if (event?.type === 'session' && cwd === null && typeof event.cwd === 'string') cwd = event.cwd
    // A session can log a fallback title first and the model-generated title
    // later; the sidebar shows the latest one, so keep scanning past the first.
    if (event?.type === 'session/title' && typeof event.data?.title === 'string' && event.data.title.trim()) {
      title = event.data.title.trim()
    }
  }
  return { cwd, title }
}

/** decompressFrames that tolerates a truncated tail frame from a bounded read. */
function decompressFramesSafe(buffer) {
  try { return decompressFrames(buffer) } catch { return '' }
}

export function readSessionCwd(file) {
  return readSessionHead(file).cwd
}

/**
 * Locate the log file of one session id across every workspace.
 * @param sessionId - session directory name, or a plain uuid.
 * @param root - sessions root directory.
 */
export function findSessionFile(sessionId, root = sessionsRoot()) {
  const id = sessionId.startsWith('session-') ? sessionId : `session-${sessionId}`
  let workspaces = []
  try { workspaces = fs.readdirSync(root) } catch { return null }
  for (const ws of workspaces) {
    const file = path.join(root, ws, id, 'session.v4.jsonl.zstd')
    if (fs.existsSync(file)) return file
  }
  return null
}

/**
 * List sessions across workspaces, newest first.
 * @param root - sessions root directory.
 * @param limit - maximum entries returned.
 */
export function listSessions(root = sessionsRoot(), limit = 300) {
  const out = []
  let workspaces = []
  try { workspaces = fs.readdirSync(root, { withFileTypes: true }) } catch { return out }
  for (const ws of workspaces) {
    if (!ws.isDirectory()) continue
    const wsDir = path.join(root, ws.name)
    let ids = []
    try { ids = fs.readdirSync(wsDir, { withFileTypes: true }) } catch { continue }
    for (const entry of ids) {
      if (!entry.isDirectory() || !entry.name.startsWith('session-')) continue
      const file = path.join(wsDir, entry.name, 'session.v4.jsonl.zstd')
      let stat
      try { stat = fs.statSync(file) } catch { continue }
      out.push({
        id: entry.name,
        workspace: decodeWorkspace(ws.name),
        // The header records the real cwd; read it only when a caller asks for it.
        cwd: null,
        workspaceKey: ws.name,
        file,
        bytes: stat.size,
        mtime: stat.mtimeMs,
      })
    }
  }
  out.sort((a, b) => b.mtime - a.mtime)
  return out.slice(0, limit)
}

/** Text blocks of a content array joined as plain text. */
function textOf(content) {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  const parts = []
  for (const block of content) {
    if (block && typeof block === 'object' && block.type === 'text' && typeof block.text === 'string') parts.push(block.text)
  }
  return parts.join('\n')
}

/** Structured tool calls recorded in one assistant message. */
function callsOfMessage(message) {
  const out = []
  if (!Array.isArray(message?.content)) return out
  for (const block of message.content) {
    if (block?.type !== 'tool-call' || typeof block.name !== 'string') continue
    let input = {}
    if (typeof block.arguments === 'string') {
      try { input = JSON.parse(block.arguments) } catch { input = {} }
    } else if (block.arguments && typeof block.arguments === 'object') input = block.arguments
    out.push({ name: block.name, input })
  }
  return out
}

const FILE_TOOLS = new Set([
  'write', 'write_file', 'edit', 'edit_file', 'multiedit', 'multi_edit', 'notebook_edit',
  'create_file', 'apply_patch', 'str_replace_editor', 'str_replace',
])
const FILE_ARG_KEYS = ['file_path', 'filePath', 'path', 'file', 'target_file', 'notebook_path']

/** Absolute-looking file paths a tool call writes or edits. */
function filesOf(call) {
  const out = []
  for (const key of FILE_ARG_KEYS) {
    const value = call.input?.[key]
    if (typeof value === 'string' && /[\\/]/.test(value) && value.length > 3) out.push(value)
  }
  const patch = call.input?.patch ?? call.input?.patchText ?? call.input?.diff ?? call.input?.input
  if (typeof patch === 'string') {
    for (const m of patch.matchAll(/^\*\*\* (?:Add|Update|Delete) File: (.+)$/gm)) out.push(m[1].trim())
    for (const m of patch.matchAll(/^\+\+\+ b\/(.+)$/gm)) out.push(m[1].trim())
  }
  return out
}

const DECISION_PATTERNS = [
  /不要/, /必须/, /改成/, /记住/, /禁止/, /我决定/, /就这[么样]/,
  /阈值/, /不(?:要|能|许|用|做)/, /只(?:能|做|用|要)/, /优先/,
  /默认/, /规则/, /设(?:成|为|置)/, /给我/, /要求/,
]

/**
 * Speech-to-text fillers and repeated-character stutters carry no decision.
 * A line dense with them is conversational noise, not an instruction.
 */
const FILLER = /[呃嗯哦啊哈吧呢嘛噢诶欸哦]|你你|我我|他他|就就|这这|那那|是是|的的|了了|对对/g

/** Whether a candidate line reads like a real instruction rather than dictation noise. */
function isInstructional(line) {
  const fillers = (line.match(FILLER) ?? []).length
  if (fillers >= 2) return false
  if (fillers === 1 && line.length < 16) return false
  // A heading or numbered item is a real structural decision.
  if (/^#{1,6}\s|^\d+[.、)]\s/.test(line)) return true
  // Too short to carry a decision once fillers are removed.
  const core = line.replace(FILLER, '')
  if (core.length < 8) return false
  return DECISION_PATTERNS.some(p => p.test(line))
}

/** Sentences in a user message that carry an instruction or decision. */
function decisionSentences(text) {
  const out = []
  for (const raw of text.split(/[\n。;；!！?？]/)) {
    const line = raw.trim().replace(/\s+/g, ' ')
    if (line.length < 6 || line.length > 400) continue
    if (isInstructional(line)) out.push(line)
  }
  return out
}

/**
 * Extract a handoff document from one session log.
 * @param file - absolute path to `session.v4.jsonl.zstd`.
 * @param options - `limitRounds` keeps only the newest N user turns; `maxDecisions`
 *   and `maxFiles` cap the emitted lists.
 * @returns `{ markdown, stats }`.
 */
export function buildHandoff(file, options = {}) {
  return buildHandoffFromEvents(readSessionEvents(file), options, file)
}

/**
 * Build the same handoff from an in-memory event slice (live session or a
 * turn range). `file` only supplies the session id and the log path shown in
 * the header; pass `sessionId` when there is no file.
 */
export function buildHandoffFromEvents(events, options = {}, file = null) {
  const limitRounds = Number.isFinite(options.limitRounds) && options.limitRounds > 0 ? options.limitRounds : 0
  const maxDecisions = Number.isFinite(options.maxDecisions) && options.maxDecisions > 0 ? options.maxDecisions : 60
  const maxFiles = Number.isFinite(options.maxFiles) && options.maxFiles > 0 ? options.maxFiles : 100
  const maxErrors = Number.isFinite(options.maxErrors) && options.maxErrors > 0 ? options.maxErrors : 15

  let header = options.header ?? null
  const userTexts = []
  const files = new Map()
  const toolCounts = new Map()
  const errorCounts = new Map()
  const errorSamples = []
  let todos = null
  let compactions = 0

  for (const event of events) {
    const data = event?.data
    if (event.type === 'session') header = data
    if (event.type === 'compaction/summary') compactions++

    if (event.type === 'user/message') {
      // Injected system notices are not user decisions.
      const kind = data?.source?.kind
      if (kind && kind !== 'user') continue
      const text = textOf(data?.content)
      if (text.trim()) userTexts.push(text)
    }

    if (event.type === 'assistant/message') {
      for (const call of callsOfMessage(data?.message)) {
        toolCounts.set(call.name, (toolCounts.get(call.name) ?? 0) + 1)
        if (FILE_TOOLS.has(call.name) || filesOf(call).length) {
          for (const f of filesOf(call)) if (!files.has(f)) files.set(f, call.name)
        }
      }
    }

    if (event.type === 'tool/call' && typeof data?.name === 'string') {
      toolCounts.set(data.name, (toolCounts.get(data.name) ?? 0) + 1)
      let input = {}
      try { input = JSON.parse(data.arguments ?? '{}') } catch { input = {} }
      if (FILE_TOOLS.has(data.name)) {
        for (const f of filesOf({ name: data.name, input })) if (!files.has(f)) files.set(f, data.name)
      }
    }

    if (event.type === 'tool/result') {
      const failed = data?.isError === true || data?.message?.isError === true
      if (failed) {
        const name = data?.toolName ?? data?.name ?? data?.message?.name ?? '?'
        errorCounts.set(name, (errorCounts.get(name) ?? 0) + 1)
        const text = textOf(data?.content) || textOf(data?.message?.content)
        if (text && errorSamples.length < maxErrors) errorSamples.push({ name, text })
      }
    }

    if (event.type === 'todo/write' && Array.isArray(data?.todos)) todos = data.todos
  }

  const recent = limitRounds ? userTexts.slice(-limitRounds) : userTexts

  const decisions = []
  const seen = new Set()
  for (const text of recent) {
    for (const line of decisionSentences(text)) {
      const key = line.replace(/\s+/g, '')
      if (seen.has(key)) continue
      seen.add(key)
      decisions.push(line)
    }
  }

  const todoList = todos ?? []
  const pending = todoList.filter(t => t.status !== 'completed')
  const completed = todoList.filter(t => t.status === 'completed')

  const sessionId = options.sessionId ?? (file ? path.basename(path.dirname(file)) : 'unknown')
  const lines = []
  lines.push(`# Handoff: ${sessionId}`)
  lines.push('')
  lines.push('> 机械抽取生成，**不含原始对话全文**。细节按路径/ID 回查。')
  lines.push('')
  lines.push('## 1. 会话元信息')
  lines.push('')
  lines.push(`- 会话 ID: \`${sessionId}\``)
  if (header?.cwd) lines.push(`- 工作目录: \`${header.cwd}\``)
  if (header?.agentPreset) lines.push(`- Agent 预设: ${header.agentPreset}`)
  if (header?.createdAt) lines.push(`- 创建时间: ${new Date(header.createdAt).toISOString()}`)
  if (file) lines.push(`- 日志文件: \`${file}\``)
  lines.push(`- 事件总数: ${events.length}（压缩摘要 ${compactions} 次）`)
  lines.push(`- 用户消息: ${userTexts.length}（抽取最近 ${limitRounds || userTexts.length} 条）`)
  lines.push(`- 工具调用: ${[...toolCounts.values()].reduce((a, b) => a + b, 0)}`)
  lines.push(`- 生成时间: ${new Date().toISOString()}`)
  lines.push('')

  lines.push('## 2. 用户决策与指示')
  lines.push('')
  if (decisions.length === 0) lines.push('_未抽取到决策句。_')
  else {
    for (const d of decisions.slice(0, maxDecisions)) lines.push(`- ${d}`)
    if (decisions.length > maxDecisions) lines.push(`- …另有 ${decisions.length - maxDecisions} 条（需提高上限）`)
  }
  lines.push('')

  lines.push('## 3. 改动过的文件')
  lines.push('')
  if (files.size === 0) lines.push('_未记录到文件写入/编辑。_')
  else {
    for (const [f, tool] of [...files].slice(0, maxFiles)) lines.push(`- \`${f}\` — ${tool}`)
    if (files.size > maxFiles) lines.push(`- …另有 ${files.size - maxFiles} 个（需提高上限）`)
  }
  lines.push('')

  lines.push('## 4. 踩过的坑与报错')
  lines.push('')
  if (errorCounts.size === 0) lines.push('_未记录到工具报错。_')
  else {
    lines.push(`按工具统计: ${[...errorCounts].map(([t, n]) => `${t}×${n}`).join(', ')}`)
    lines.push('')
    for (const e of errorSamples) lines.push(`- **${e.name}**: ${e.text.replace(/\s+/g, ' ').slice(0, 260)}`)
  }
  lines.push('')

  lines.push('## 5. 未完成待办')
  lines.push('')
  if (pending.length === 0) lines.push('_无待办，或该会话未使用 todo_write。_')
  else for (const t of pending) lines.push(`- [ ] ${t.content}${t.status && t.status !== 'pending' ? ` _(${t.status})_` : ''}`)
  if (completed.length) {
    lines.push('')
    lines.push(`已完成 ${completed.length} 项（略）。`)
  }
  lines.push('')

  lines.push('## 6. 工具使用分布')
  lines.push('')
  const top = [...toolCounts].sort((a, b) => b[1] - a[1]).slice(0, 20)
  if (top.length === 0) lines.push('_无工具调用。_')
  else for (const [name, n] of top) lines.push(`- ${name}: ${n}`)
  lines.push('')

  return {
    markdown: lines.join('\n'),
    stats: {
      events: events.length,
      users: userTexts.length,
      tools: [...toolCounts.values()].reduce((a, b) => a + b, 0),
      files: files.size,
      errors: [...errorCounts.values()].reduce((a, b) => a + b, 0),
      decisions: decisions.length,
      pending: pending.length,
      compactions,
      chars: 0,
    },
  }
}

/**
 * Read engram nodes for one session or for the whole store.
 * @param options - `sessionId` filters by `source_session_id`; `dbFile` picks one store.
 */
export async function queryEngram(options = {}) {
  const { DatabaseSync } = await import('node:sqlite')
  const root = options.root ?? engramRoot()
  const files = options.dbFile
    ? [options.dbFile]
    : fs.readdirSync(root).filter(n => n.endsWith('.db'))
  const out = []
  for (const name of files) {
    let db
    try { db = new DatabaseSync(path.join(root, name), { readOnly: true }) } catch { continue }
    try {
      const base = 'SELECT id, kind, content, importance, status, source_session_id, created_at FROM nodes WHERE status = \'active\''
      const rows = options.sessionId
        ? db.prepare(`${base} AND source_session_id = ? ORDER BY importance DESC, created_at DESC LIMIT 200`).all(options.sessionId)
        : db.prepare(`${base} ORDER BY importance DESC, created_at DESC LIMIT 200`).all()
      for (const row of rows) out.push({ ...row, store: name })
    } catch { /* store without a nodes table */ } finally {
      try { db.close() } catch { /* already closed */ }
    }
  }
  return out
}

/** Render the engram section appended to a handoff document. */
export function renderEngramSection(nodes) {
  const lines = ['## 7. engram 沉淀条目', '']
  if (nodes.length === 0) {
    lines.push('_该会话在 engram 库中无沉淀记忆，本节为空（这很常见）。_')
  } else {
    for (const n of nodes.slice(0, 60)) {
      lines.push(`- **[${n.kind}]** ${String(n.content).replace(/\s+/g, ' ').slice(0, 300)}`)
    }
  }
  lines.push('')
  return lines.join('\n')
}
