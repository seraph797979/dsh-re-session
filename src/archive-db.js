/**
 * Re-session local archive: one SQLite file under `$DSH_HOME/re-session/archive.db`.
 * Stores tool-output text (all successful outputs; large ones are referenced by a
 * pointer), chunked for FTS5 search. Never opens or writes the engram stores.
 *
 * node:sqlite only; schema version lives in PRAGMA user_version.
 */
import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { dshHome } from './extract.js'

const CHUNK_BYTES = 4096
export const ARCHIVE_SCHEMA_VERSION = 1

export function archiveDbPath() {
  return path.join(dshHome(), 're-session', 'archive.db')
}

function chunkText(text, maxBytes = CHUNK_BYTES) {
  const chunks = []
  let start = 0
  let buf = ''
  let bufStartByte = 0
  const pushLine = (line, lineStartByte) => {
    const lineBytes = Buffer.byteLength(line, 'utf8')
    if (buf !== '' && Buffer.byteLength(buf, 'utf8') + lineBytes > maxBytes) {
      chunks.push({ text: buf, byteOffset: bufStartByte })
      buf = ''
      bufStartByte = lineStartByte
    }
    if (lineBytes > maxBytes) {
      // Split one long line without cutting UTF-8 code points.
      let piece = ''
      let pieceStart = lineStartByte
      let pieceBytes = 0
      for (const ch of line) {
        const b = Buffer.byteLength(ch, 'utf8')
        if (piece !== '' && pieceBytes + b > maxBytes) {
          chunks.push({ text: piece, byteOffset: pieceStart })
          piece = ''
          pieceStart += pieceBytes
          pieceBytes = 0
        }
        piece += ch
        pieceBytes += b
      }
      if (piece !== '') {
        chunks.push({ text: piece, byteOffset: pieceStart })
      }
      return
    }
    if (buf === '') bufStartByte = lineStartByte
    buf += line
  }
  let lineStart = 0
  let lineStartByte = 0
  for (let i = 0; i < text.length; i += 1) {
    if (text[i] === '\n') {
      const line = text.slice(lineStart, i + 1)
      pushLine(line, lineStartByte)
      lineStartByte += Buffer.byteLength(line, 'utf8')
      lineStart = i + 1
    }
  }
  if (lineStart < text.length) {
    pushLine(text.slice(lineStart), lineStartByte)
  }
  if (buf !== '') chunks.push({ text: buf, byteOffset: bufStartByte })
  return chunks.length > 0 ? chunks : [{ text: '', byteOffset: 0 }]
}

function snippetAround(text, query, max = 500) {
  let idx = -1
  if (query !== '') {
    const lower = text.toLowerCase()
    idx = lower.indexOf(query.toLowerCase())
  }
  if (idx < 0) return text.slice(0, max)
  const before = Math.floor((max - Math.min(query.length, max)) / 2)
  const start = Math.max(0, idx - before)
  return (start > 0 ? '…' : '') + text.slice(start, start + max) + (start + max < text.length ? '…' : '')
}

function escapeFtsPhrase(query) {
  return '"' + query.replace(/"/g, '""') + '"'
}

export function openArchiveDb(options = {}) {
  const dbPath = options.path ?? archiveDbPath()
  const maxStoreBytes = Number.isFinite(options.maxStoreBytes) && options.maxStoreBytes > 0
    ? options.maxStoreBytes : 32 * 1024 * 1024
  const nowFn = typeof options.now === 'function' ? options.now : () => Date.now()
  fs.mkdirSync(path.dirname(dbPath), { recursive: true })

  let DatabaseSync
  let sqlite
  // open synchronously; node:sqlite is built-in in the DSH runtime (same as browse.js)
  try {
    sqlite = requireSqlite()
    DatabaseSync = sqlite.DatabaseSync
  } catch (error) {
    throw new Error(`archive-db could not load node:sqlite: ${error?.message ?? error}`)
  }

  const db = new DatabaseSync(dbPath)
  db.exec('PRAGMA journal_mode = WAL')
  db.exec('PRAGMA busy_timeout = 5000')
  const version = db.prepare('PRAGMA user_version').get()?.user_version ?? 0
  if (version > ARCHIVE_SCHEMA_VERSION) {
    db.close()
    throw new Error(`archive-db schema ${version} is newer than supported ${ARCHIVE_SCHEMA_VERSION}`)
  }
  db.exec(`
    CREATE TABLE IF NOT EXISTS archived_output (
      id          TEXT PRIMARY KEY,
      session_id  TEXT NOT NULL,
      tool_name   TEXT NOT NULL,
      call_id     TEXT,
      created_at  INTEGER NOT NULL,
      byte_size   INTEGER NOT NULL,
      replaced    INTEGER NOT NULL,
      content     TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_archived_output_session
      ON archived_output(session_id, created_at DESC);
    CREATE TABLE IF NOT EXISTS archived_output_chunk (
      chunk_id    INTEGER PRIMARY KEY,
      output_id   TEXT NOT NULL,
      ord         INTEGER NOT NULL,
      byte_offset INTEGER NOT NULL,
      text        TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_archived_chunk_output
      ON archived_output_chunk(output_id);
    CREATE VIRTUAL TABLE IF NOT EXISTS archived_output_fts USING fts5(
      text,
      content = 'archived_output_chunk',
      content_rowid = 'chunk_id',
      tokenize = 'trigram'
    );
    CREATE TABLE IF NOT EXISTS session_doc (
      id          INTEGER PRIMARY KEY,
      session_id  TEXT NOT NULL,
      event_seq   INTEGER NOT NULL,
      kind        TEXT NOT NULL,
      text        TEXT NOT NULL,
      created_at  INTEGER NOT NULL,
      UNIQUE(session_id, event_seq, kind)
    );
    CREATE INDEX IF NOT EXISTS idx_session_doc_session ON session_doc(session_id);
    CREATE VIRTUAL TABLE IF NOT EXISTS session_fts USING fts5(
      text,
      content = 'session_doc',
      content_rowid = 'id',
      tokenize = 'trigram'
    );
    CREATE TABLE IF NOT EXISTS index_state (
      path        TEXT PRIMARY KEY,
      session_id  TEXT NOT NULL,
      size        INTEGER NOT NULL,
      mtime       INTEGER NOT NULL,
      indexed_at  INTEGER NOT NULL
    );
    PRAGMA user_version = ${ARCHIVE_SCHEMA_VERSION};
  `)

  function requireSqlite() {
    // Dynamic import is async, so this module uses a static dependency injected
    // by the caller in tests; in production node:sqlite is loaded lazily below.
    if (runtimeSqlite === undefined) throw new Error('archive-db not initialized')
    return runtimeSqlite
  }

  function insertChunkFts(chunkId, text) {
    db.prepare('INSERT INTO archived_output_fts(rowid, text) VALUES (?, ?)').run(chunkId, text)
  }

  function removeFtsChunk(chunkId, text) {
    db.prepare("INSERT INTO archived_output_fts(archived_output_fts, rowid, text) VALUES ('delete', ?, ?)").run(chunkId, text)
  }

  function insertOutput(input) {
    const content = typeof input?.content === 'string' ? input.content : ''
    const byteSize = Buffer.byteLength(content, 'utf8')
    if (byteSize > maxStoreBytes) {
      throw new Error(`output is ${byteSize} bytes, over maxStoreBytes ${maxStoreBytes}; not archived`)
    }
    const id = input.id ?? `rs-${randomUUID()}`
    const createdAt = Number.isFinite(input.createdAt) ? input.createdAt : nowFn()
    const sessionId = String(input.sessionId ?? '')
    const toolName = String(input.toolName ?? '')
    const replaced = input.replaced === true ? 1 : 0
    const chunks = chunkText(content)
    db.exec('BEGIN')
    try {
      db.prepare(`INSERT INTO archived_output
        (id, session_id, tool_name, call_id, created_at, byte_size, replaced, content)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(
        id, sessionId, toolName, input.callId ?? null, createdAt, byteSize, replaced, content,
      )
      const insChunk = db.prepare('INSERT INTO archived_output_chunk(output_id, ord, byte_offset, text) VALUES (?, ?, ?, ?)')
      for (let i = 0; i < chunks.length; i += 1) {
        const res = insChunk.run(id, i, chunks[i].byteOffset, chunks[i].text)
        insertChunkFts(Number(res.lastInsertRowid), chunks[i].text)
      }
      db.exec('COMMIT')
    } catch (error) {
      try { db.exec('ROLLBACK') } catch { /* original error wins */ }
      throw error
    }
    return { id, sessionId, toolName, byteSize, createdAt, replaced: replaced === 1, chunks: chunks.length }
  }

  function getOutput(id, opts = {}) {
    const row = db.prepare('SELECT id, session_id, tool_name, created_at, byte_size, replaced, content FROM archived_output WHERE id = ?').get(String(id))
    if (row === undefined) throw new Error(`archive id not found: ${String(id)}`)
    const offset = Math.max(0, Math.floor(Number(opts.offset) || 0))
    const limit = Math.min(Math.max(Math.floor(Number(opts.limit) || 8192), 1), 16384)
    return {
      id: row.id,
      sessionId: row.session_id,
      toolName: row.tool_name,
      createdAt: row.created_at,
      byteSize: row.byte_size,
      replaced: row.replaced === 1,
      totalChars: row.content.length,
      offset,
      text: row.content.slice(offset, offset + limit),
    }
  }

  function searchChunks(query, opts = {}) {
    const q = typeof query === 'string' ? query.trim() : ''
    if (q === '') throw new Error('search query must not be empty')
    const limit = Math.min(Math.max(Math.floor(Number(opts.limit) || 5), 1), 20)
    const useFts = [...q].length >= 3
    const sessionId = typeof opts.sessionId === 'string' && opts.sessionId !== '' ? opts.sessionId : null
    const rows = useFts
      ? db.prepare(`
          SELECT c.chunk_id, c.output_id, c.ord, c.byte_offset, c.text, a.tool_name, a.byte_size, a.created_at, a.session_id
          FROM archived_output_fts f
          JOIN archived_output_chunk c ON c.chunk_id = f.rowid
          JOIN archived_output a ON a.id = c.output_id
          WHERE archived_output_fts MATCH ?
            AND (? IS NULL OR a.session_id = ?)
          ORDER BY bm25(archived_output_fts)
          LIMIT ?`).all(escapeFtsPhrase(q), sessionId, sessionId, limit)
      : db.prepare(`
          SELECT c.chunk_id, c.output_id, c.ord, c.byte_offset, c.text, a.tool_name, a.byte_size, a.created_at, a.session_id
          FROM archived_output_chunk c
          JOIN archived_output a ON a.id = c.output_id
          WHERE instr(lower(c.text), lower(?)) > 0
            AND (? IS NULL OR a.session_id = ?)
          ORDER BY a.created_at DESC
          LIMIT ?`).all(q, sessionId, sessionId, limit)
    return {
      matches: rows.map(r => ({
        id: r.output_id,
        toolName: r.tool_name,
        byteSize: r.byte_size,
        createdAt: r.created_at,
        sessionId: r.session_id,
        ord: r.ord,
        byteOffset: r.byte_offset,
        snippet: snippetAround(r.text, q, 500),
      })),
      mode: useFts ? 'fts5-trigram' : 'instr-fallback',
    }
  }

  function listOutputs(opts = {}) {
    const limit = Math.min(Math.max(Math.floor(Number(opts.limit) || 20), 1), 50)
    const offset = Math.max(0, Math.floor(Number(opts.offset) || 0))
    const sessionId = typeof opts.sessionId === 'string' && opts.sessionId !== '' ? opts.sessionId : null
    const rows = db.prepare(`
      SELECT id, session_id, tool_name, created_at, byte_size, replaced, substr(content, 1, 160) AS preview
      FROM archived_output
      WHERE (? IS NULL OR session_id = ?)
      ORDER BY created_at DESC, id DESC
      LIMIT ? OFFSET ?`).all(sessionId, sessionId, limit, offset)
    return rows.map(r => ({
      id: r.id,
      sessionId: r.session_id,
      toolName: r.tool_name,
      createdAt: r.created_at,
      byteSize: r.byte_size,
      replaced: r.replaced === 1,
      preview: r.preview,
    }))
  }

  function stats() {
    const row = db.prepare(`SELECT count(*) AS count, coalesce(sum(byte_size), 0) AS totalBytes,
      count(DISTINCT session_id) AS sessions, coalesce(sum(CASE WHEN replaced=1 THEN 1 ELSE 0 END), 0) AS replacedCount
      FROM archived_output`).get()
    const size = fs.existsSync(dbPath) ? fs.statSync(dbPath).size : 0
    return {
      path: dbPath,
      count: row.count,
      totalBytes: row.totalBytes,
      sessions: row.sessions,
      replacedCount: row.replacedCount,
      fileBytes: size,
      schemaVersion: ARCHIVE_SCHEMA_VERSION,
    }
  }

  function removeOutput(id) {
    const row = db.prepare('SELECT id FROM archived_output WHERE id = ?').get(String(id))
    if (row === undefined) return false
    const chunks = db.prepare('SELECT chunk_id, text FROM archived_output_chunk WHERE output_id = ?').all(String(id))
    db.exec('BEGIN')
    try {
      for (const c of chunks) removeFtsChunk(c.chunk_id, c.text)
      db.prepare('DELETE FROM archived_output_chunk WHERE output_id = ?').run(String(id))
      db.prepare('DELETE FROM archived_output WHERE id = ?').run(String(id))
      db.exec('COMMIT')
    } catch (error) {
      try { db.exec('ROLLBACK') } catch { /* original error wins */ }
      throw error
    }
    return true
  }

  function prune(opts = {}) {
    const retentionDays = Number(opts.retentionDays) || 0
    const maxDbBytes = Number(opts.maxDbBytes) || 0
    let removed = 0
    if (retentionDays > 0) {
      const cutoff = nowFn() - retentionDays * 86400000
      const ids = db.prepare('SELECT id FROM archived_output WHERE created_at < ?').all(cutoff)
      for (const r of ids) {
        if (removeOutput(r.id)) removed += 1
      }
    }
    if (maxDbBytes > 0) {
      let size = fs.existsSync(dbPath) ? fs.statSync(dbPath).size : 0
      while (size > maxDbBytes) {
        const oldest = db.prepare('SELECT id FROM archived_output ORDER BY created_at ASC LIMIT 1').get()
        if (oldest === undefined) break
        if (!removeOutput(oldest.id)) break
        removed += 1
        size = fs.statSync(dbPath).size
      }
    }
    return { removed }
  }

  // ----- session log full-text index -----
  function indexSessionDoc(input) {
    const sessionId = String(input?.sessionId ?? '')
    const eventSeq = Number(input?.eventSeq)
    const kind = String(input?.kind ?? '')
    const text = String(input?.text ?? '')
    if (sessionId === '' || !Number.isFinite(eventSeq) || kind === '' || text.trim() === '') return false
    const exists = db.prepare('SELECT id FROM session_doc WHERE session_id = ? AND event_seq = ? AND kind = ?').get(sessionId, eventSeq, kind)
    if (exists !== undefined) return false
    const createdAt = Number.isFinite(input.createdAt) ? input.createdAt : nowFn()
    const docText = text.length > 20000 ? text.slice(0, 20000) : text
    db.exec('BEGIN')
    try {
      const res = db.prepare('INSERT INTO session_doc(session_id, event_seq, kind, text, created_at) VALUES (?, ?, ?, ?, ?)')
        .run(sessionId, eventSeq, kind, docText, createdAt)
      db.prepare('INSERT INTO session_fts(rowid, text) VALUES (?, ?)').run(Number(res.lastInsertRowid), docText)
      db.exec('COMMIT')
    } catch (error) {
      try { db.exec('ROLLBACK') } catch { /* original error wins */ }
      throw error
    }
    return true
  }

  function indexState(pathName) {
    return db.prepare('SELECT path, session_id, size, mtime FROM index_state WHERE path = ?').get(pathName)
  }

  function setIndexState({ path: pathName, sessionId, size, mtime, indexedAt }) {
    db.prepare(`INSERT INTO index_state(path, session_id, size, mtime, indexed_at) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(path) DO UPDATE SET session_id = excluded.session_id, size = excluded.size, mtime = excluded.mtime, indexed_at = excluded.indexed_at`)
      .run(pathName, sessionId, size, mtime, indexedAt ?? nowFn())
  }

  function searchSessionDocs(query, opts = {}) {
    const q = typeof query === 'string' ? query.trim() : ''
    if (q === '') throw new Error('session search query must not be empty')
    const limit = Math.min(Math.max(Math.floor(Number(opts.limit) || 5), 1), 20)
    const useFts = [...q].length >= 3
    const sessionId = typeof opts.sessionId === 'string' && opts.sessionId !== '' ? opts.sessionId : null
    const rows = useFts
      ? db.prepare(`
          SELECT d.id, d.session_id, d.event_seq, d.kind, d.text, d.created_at
          FROM session_fts f JOIN session_doc d ON d.id = f.rowid
          WHERE session_fts MATCH ? AND (? IS NULL OR d.session_id = ?)
          ORDER BY bm25(session_fts) LIMIT ?`).all(escapeFtsPhrase(q), sessionId, sessionId, limit)
      : db.prepare(`
          SELECT d.id, d.session_id, d.event_seq, d.kind, d.text, d.created_at
          FROM session_doc d
          WHERE instr(lower(d.text), lower(?)) > 0 AND (? IS NULL OR d.session_id = ?)
          ORDER BY d.created_at DESC LIMIT ?`).all(q, sessionId, sessionId, limit)
    return {
      mode: useFts ? 'fts5-trigram' : 'instr-fallback',
      matches: rows.map(r => ({
        id: r.id, sessionId: r.session_id, eventSeq: r.event_seq, kind: r.kind,
        createdAt: r.created_at, snippet: snippetAround(r.text, q, 500),
      })),
    }
  }

  function sessionIndexStats() {
    const docs = db.prepare('SELECT count(*) AS count, count(DISTINCT session_id) AS sessions FROM session_doc').get()
    const state = db.prepare('SELECT count(*) AS files, coalesce(max(indexed_at), 0) AS lastIndexedAt FROM index_state').get()
    return { docs: docs.count, sessions: docs.sessions, files: state.files, lastIndexedAt: state.lastIndexedAt }
  }

  return {
    path: dbPath,
    indexSessionDoc,
    indexState,
    setIndexState,
    searchSessionDocs,
    sessionIndexStats,
    insertOutput,
    getOutput,
    searchChunks,
    listOutputs,
    stats,
    removeOutput,
    prune,
    close() { try { db.close() } catch { /* already closed */ } },
  }
}

// node:sqlite cannot be imported synchronously with top-level await without making
// every importer async; ESM top-level await is allowed, so load it once here.
const runtimeSqlite = await import('node:sqlite')
