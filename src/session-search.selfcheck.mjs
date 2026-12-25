// Run: node src/session-search.selfcheck.mjs
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import zlib from 'node:zlib'
import { indexSessions } from './session-search.js'
import { openArchiveDb } from './archive-db.js'

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 're-session-sessions-'))
const prevHome = process.env.DSH_HOME
process.env.DSH_HOME = dir
try {
  const sessionDir = path.join(dir, 'sessions', '--C-project--', 'session-abc123')
  fs.mkdirSync(sessionDir, { recursive: true })
  const events = [
    { seq: 1, time: 1000, type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text: '检查数据库迁移失败的原因' }] } },
    { seq: 2, time: 2000, type: 'assistant/message', data: { message: { content: [{ type: 'text', text: 'migration script crashed' }] } } },
  ]
  const buf = zlib.zstdCompressSync(Buffer.from(events.map(e => JSON.stringify(e)).join('\n') + '\n'))
  // concatenate two frames like real logs? one frame is enough for the reader.
  fs.writeFileSync(path.join(sessionDir, 'session.v4.jsonl.zstd'), buf)

  const db = openArchiveDb({ path: path.join(dir, 're-session', 'archive.db') })
  const first = indexSessions(db)
  assert.equal(first.errors.length, 0, JSON.stringify(first.errors))
  assert.equal(first.indexedFiles, 1)
  assert.equal(first.docs, 2)
  const hit = db.searchSessionDocs('数据库迁移')
  assert.equal(hit.matches.length, 1)
  assert.equal(hit.matches[0].kind, 'user')
  const hit2 = db.searchSessionDocs('migration')
  assert.equal(hit2.matches.length, 1)
  const second = indexSessions(db)
  assert.equal(second.indexedFiles, 0, 'unchanged file must be skipped')
  const force = indexSessions(db, { force: true })
  assert.equal(force.indexedFiles, 1)
  assert.equal(force.docs, 0, 'existing docs are not duplicated')
  db.close()
  console.log('session-search.selfcheck PASS')
} finally {
  if (prevHome === undefined) delete process.env.DSH_HOME
  else process.env.DSH_HOME = prevHome
  try { fs.rmSync(dir, { recursive: true, force: true }) } catch { /* temp cleanup */ }
}
