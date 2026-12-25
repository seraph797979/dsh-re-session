// Run: node src/archive-db.selfcheck.mjs
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { openArchiveDb } from './archive-db.js'

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 're-session-archive-'))
const db = openArchiveDb({ path: path.join(dir, 'archive.db'), maxStoreBytes: 1024 * 1024 })
try {
  const big = 'first line 第一行\n' + '错误信息 line\n'.repeat(600)
  const r = db.insertOutput({ sessionId: 's1', toolName: 'shell', content: big, replaced: true })
  assert.equal(r.byteSize, Buffer.byteLength(big, 'utf8'))
  assert.ok(r.chunks > 1, 'long text must be chunked')

  const fts = db.searchChunks('错误信息', { limit: 2 })
  assert.equal(fts.mode, 'fts5-trigram')
  assert.ok(fts.matches.length > 0)
  assert.ok(fts.matches[0].snippet.includes('错误信息'))

  const short = db.searchChunks('第一', { limit: 2 })
  assert.equal(short.mode, 'instr-fallback')
  assert.ok(short.matches.length > 0)

  const page = db.getOutput(r.id, { offset: 10, limit: 50 })
  assert.equal(page.totalChars, big.length)
  assert.equal(page.text, big.slice(10, 60))

  assert.equal(db.listOutputs({ sessionId: 's1' }).length, 1)
  const stats = db.stats()
  assert.equal(stats.count, 1)
  assert.equal(stats.totalBytes, r.byteSize)
  assert.equal(stats.replacedCount, 1)

  // small output (replaced=false) is still stored/searchable
  const small = db.insertOutput({ sessionId: 's1', toolName: 'read', content: 'small needle abc', replaced: false })
  assert.equal(db.searchChunks('needle', {}).matches.length, 1)

  // session docs + index state
  assert.equal(db.indexSessionDoc({ sessionId: 's1', eventSeq: 1, kind: 'user', text: '请检查数据库问题 alpha', createdAt: 1 }), true)
  assert.equal(db.indexSessionDoc({ sessionId: 's1', eventSeq: 1, kind: 'user', text: '请检查数据库问题 alpha', createdAt: 1 }), false)
  const sres = db.searchSessionDocs('数据库问题', { limit: 5 })
  assert.ok(sres.matches.length === 1)
  db.setIndexState({ path: 'x', sessionId: 's1', size: 10, mtime: 20 })
  assert.equal(db.indexState('x').size, 10)
  assert.equal(db.sessionIndexStats().docs, 1)

  assert.equal(db.removeOutput(r.id), true)
  assert.equal(db.stats().count, 1)
  assert.equal(db.searchChunks('错误信息', {}).matches.length, 0)
  assert.equal(db.removeOutput(small.id), true)
  assert.equal(db.stats().count, 0)

  // oversize rejection
  const tiny = openArchiveDb({ path: path.join(dir, 'tiny.db'), maxStoreBytes: 16 })
  assert.throws(() => tiny.insertOutput({ sessionId: 's', toolName: 'x', content: 'x'.repeat(40) }), /maxStoreBytes/)
  tiny.close()
  console.log('archive-db.selfcheck PASS')
} finally {
  db.close()
  try { fs.rmSync(dir, { recursive: true, force: true }) } catch { /* temp cleanup */ }
}
