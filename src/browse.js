/**
 * Engram memory library: browse, retag, delete and add entries.
 *
 * The store is the same SQLite database `src/extract.js` reads. Writes here
 * keep the FTS index in sync, because otherwise `engram_search` would keep
 * returning rows this panel deleted — a silent inconsistency.
 *
 * Only the `nodes` table is written. `edges` and `tour_routes` are also
 * touched on delete so nothing points at a removed node.
 */
import fs from 'node:fs'
import path from 'node:path'
import { engramRoot } from './extract.js'

/** Pick the stores to operate on: one named file, or every `.db` in the root. */
function dbFiles(root, dbFile) {
  if (dbFile) return [path.join(root, dbFile)]
  return fs.readdirSync(root).filter(n => n.endsWith('.db')).map(n => path.join(root, n))
}

/**
 * Whether a store carries the memory schema.
 *
 * Not every `.db` in the engram root is a memory store — a half-created or
 * foreign database has no `nodes` table. Treating that as "entry missing"
 * would report the wrong reason, so those files are skipped explicitly.
 */
function hasNodes(db) {
  try {
    return db.prepare("SELECT 1 AS x FROM sqlite_master WHERE type='table' AND name='nodes'").get() !== undefined
  } catch { return false }
}

/**
 * Browse entries, newest first, with an optional substring filter.
 * @param options - `root`, `dbFile`, `limit`, `offset`, `query`.
 */
export async function listNodes(options = {}) {
  const { DatabaseSync } = await import('node:sqlite')
  const root = options.root ?? engramRoot()
  const limit = Math.min(Math.max(Number(options.limit) || 50, 1), 500)
  const offset = Math.max(Number(options.offset) || 0, 0)
  const query = typeof options.query === 'string' ? options.query.trim() : ''

  const out = []
  let total = 0
  for (const file of dbFiles(root, options.dbFile)) {
    if (!fs.existsSync(file)) continue
    let db
    try { db = new DatabaseSync(file, { readOnly: true }) } catch { continue }
    try {
      if (!hasNodes(db)) continue
      const where = query ? 'WHERE content LIKE ?' : ''
      const args = query ? [`%${query}%`] : []
      const count = db.prepare(`SELECT count(*) AS c FROM nodes ${where}`).get(...args)
      total += count?.c ?? 0
      const rows = db.prepare(
        `SELECT id, scope, kind, content, importance, created_at, source_session_id, slot_room
         FROM nodes ${where} ORDER BY created_at DESC, id LIMIT ? OFFSET ?`
      ).all(...args, limit, offset)
      for (const r of rows) {
        out.push({
          id: r.id,
          store: path.basename(file),
          scope: r.scope,
          kind: r.kind,
          content: r.content,
          importance: r.importance,
          createdAt: r.created_at,
          sourceSessionId: r.source_session_id,
          room: r.slot_room,
        })
      }
    } catch {
      // A store with an unexpected schema is skipped; the caller still sees
      // entries from the stores that match.
    } finally {
      db.close()
    }
  }
  out.sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0))
  return { total, limit, offset, nodes: out.slice(0, limit) }
}

/**
 * Update one entry's content, kind, importance or room.
 * @returns `{ ok, changed }`, or `{ ok:false, error }` when the id is unknown.
 */
export async function updateNode(options = {}) {
  const { DatabaseSync } = await import('node:sqlite')
  const root = options.root ?? engramRoot()
  const nodeId = options.id
  if (typeof nodeId !== 'string' || nodeId === '') return { ok: false, error: 'id is required' }

  const sets = []
  const args = []
  for (const [column, value] of [
    ['content', options.content],
    ['kind', options.kind],
    ['scope', options.scope],
    ['slot_room', options.room],
  ]) {
    if (value === undefined) continue
    if (typeof value !== 'string') return { ok: false, error: `${column} must be a string` }
    sets.push(`${column} = ?`)
    args.push(value)
  }
  if (options.importance !== undefined) {
    const n = Number(options.importance)
    if (!Number.isFinite(n)) return { ok: false, error: 'importance must be a number' }
    sets.push('importance = ?')
    args.push(n)
  }
  if (sets.length === 0) return { ok: false, error: 'nothing to update' }

  for (const file of dbFiles(root, options.dbFile)) {
    if (!fs.existsSync(file)) continue
    let db
    try { db = new DatabaseSync(file) } catch { continue }
    try {
      if (!hasNodes(db)) continue
      const exists = db.prepare('SELECT 1 AS x FROM nodes WHERE id = ?').get(nodeId)
      if (exists === undefined) continue
      const updatedAt = Date.now()
      const nowSets = sets.includes('content = ?') ? [`last_accessed_at = ?`] : []
      const nowArgs = nowSets.length > 0 ? [updatedAt] : []
      db.exec('BEGIN')
      try {
        db.prepare(`UPDATE nodes SET ${[...sets, ...nowSets].join(', ')} WHERE id = ?`).run(...args, ...nowArgs, nodeId)
        // Keep FTS in step with the content column.
        if (options.content !== undefined) {
          db.prepare('DELETE FROM nodes_fts WHERE node_id = ?').run(nodeId)
          db.prepare('INSERT INTO nodes_fts (node_id, content) VALUES (?, ?)').run(nodeId, options.content)
        }
        db.exec('COMMIT')
      } catch (error) {
        db.exec('ROLLBACK')
        throw error
      }
      return { ok: true, changed: true, store: path.basename(file) }
    } catch (error) {
      return { ok: false, error: `update failed: ${error?.message ?? String(error)}` }
    } finally {
      db.close()
    }
  }
  return { ok: false, error: `entry not found: ${nodeId}` }
}

/**
 * Delete one entry, plus its edges, tour position and FTS row.
 * @returns `{ ok, deleted }` or `{ ok:false, error }`.
 */
export async function deleteNode(options = {}) {
  const { DatabaseSync } = await import('node:sqlite')
  const root = options.root ?? engramRoot()
  const nodeId = options.id
  if (typeof nodeId !== 'string' || nodeId === '') return { ok: false, error: 'id is required' }

  for (const file of dbFiles(root, options.dbFile)) {
    if (!fs.existsSync(file)) continue
    let db
    try { db = new DatabaseSync(file) } catch { continue }
    try {
      if (!hasNodes(db)) continue
      const exists = db.prepare('SELECT 1 AS x FROM nodes WHERE id = ?').get(nodeId)
      if (exists === undefined) continue
      db.exec('BEGIN')
      try {
        db.prepare('DELETE FROM nodes WHERE id = ?').run(nodeId)
        db.prepare('DELETE FROM edges WHERE from_id = ? OR to_id = ?').run(nodeId, nodeId)
        db.prepare('DELETE FROM nodes_fts WHERE node_id = ?').run(nodeId)
        db.prepare('DELETE FROM tour_routes WHERE node_id = ?').run(nodeId)
        db.exec('COMMIT')
      } catch (error) {
        db.exec('ROLLBACK')
        throw error
      }
      return { ok: true, deleted: true, store: path.basename(file) }
    } catch (error) {
      return { ok: false, error: `delete failed: ${error?.message ?? String(error)}` }
    } finally {
      db.close()
    }
  }
  return { ok: false, error: `entry not found: ${nodeId}` }
}

/** Pick the store to write into: an explicit one, else the first store with a nodes table. */
async function writableStore(root, dbFile) {
  if (dbFile) return path.join(root, dbFile)
  const { DatabaseSync } = await import('node:sqlite')
  const files = fs.readdirSync(root).filter(n => n.endsWith('.db'))
  for (const name of [...files.filter(n => n.startsWith('project-')), ...files.filter(n => !n.startsWith('project-'))]) {
    const file = path.join(root, name)
    let db
    try { db = new DatabaseSync(file, { readOnly: true }) } catch { continue }
    const ok = hasNodes(db)
    db.close()
    if (ok) return file
  }
  return null
}

/**
 * Add one entry by hand, for facts the model failed to archive.
 * Mirrors the columns `engram_save` fills, so the row is indistinguishable
 * from a model-written one to every reader.
 */
export async function addNode(options = {}) {
  const { DatabaseSync } = await import('node:sqlite')
  const crypto = await import('node:crypto')
  const root = options.root ?? engramRoot()
  const content = options.content
  if (typeof content !== 'string' || content.trim() === '') {
    return { ok: false, error: 'content is required' }
  }
  // Writing into a store that does not exist would silently create an empty
  // database; refuse instead and name the stores that are available.
  const file = await writableStore(root, options.dbFile)
  if (file === null) {
    return { ok: false, error: `no engram store found in ${root}` }
  }
  const store = path.basename(file)
  const id = crypto.randomUUID()
  const memoryId = crypto.randomUUID()
  const now = Date.now()

  let db
  try { db = new DatabaseSync(file) } catch (error) {
    return { ok: false, error: `cannot open store ${store}: ${error?.message ?? String(error)}` }
  }
  try {
    if (!hasNodes(db)) {
      return { ok: false, error: `store ${store} has no memory schema` }
    }
    db.exec('BEGIN')
    try {
      db.prepare(
        `INSERT INTO nodes (id, memory_id, scope, kind, content, importance, confidence, status,
                            created_at, last_accessed_at, access_count, source_session_id,
                            source_round, source_seq, slot_room, slot_index, imagery_score,
                            next_review_at, ease_factor, interval_days, review_reps)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, 0, 0, ?, NULL, 0, NULL, 2.5, 0, 0)`
      ).run(
        id, memoryId,
        options.scope ?? 'project',
        options.kind ?? 'note',
        content,
        Number.isFinite(Number(options.importance)) ? Number(options.importance) : 0.5,
        0.5, 'active',
        now, now,
        options.sessionId ?? null,
        options.room ?? null,
      )
      db.prepare('INSERT INTO nodes_fts (node_id, content) VALUES (?, ?)').run(id, content)
      db.exec('COMMIT')
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
    return { ok: true, id, store, createdAt: now }
  } catch (error) {
    return { ok: false, error: `insert failed: ${error?.message ?? String(error)}` }
  } finally {
    db.close()
  }
}
