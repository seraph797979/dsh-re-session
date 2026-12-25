/**
 * Self-check for the extraction engine against the real logs on this machine.
 * Run with: node src/extract.selfcheck.mjs
 */
import assert from 'node:assert'
import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
import {
  listSessions, buildHandoff, queryEngram, decompressFrames, readSessionCwd,
  renderEngramSection, findSessionFile, sessionsRoot, engramRoot,
} from './extract.js'

// 1. Multi-frame decoding: one decompress call sees only the first frame.
const sessions = listSessions(sessionsRoot(), 30)
assert.ok(sessions.length > 0, 'expected at least one session log')

const biggest = sessions.reduce((a, b) => (b.bytes > a.bytes ? b : a))
const raw = fs.readFileSync(biggest.file)
const oneShot = zlib.zstdDecompressSync(raw).toString('utf8').split('\n').filter(Boolean).length
const decoded = decompressFrames(raw)
const lineCount = decoded.split('\n').filter(Boolean).length
assert.ok(lineCount > 1, `expected multiple events from ${biggest.file}, got ${lineCount}`)
assert.ok(lineCount >= oneShot, 'frame walking must not lose events')
console.log(`frame walk: one-shot=${oneShot} events, all-frames=${lineCount} events`)

// 2. Every log must expose its cwd through the header.
for (const s of sessions.slice(0, 10)) {
  const cwd = readSessionCwd(s.file)
  assert.ok(cwd === null || /^[A-Za-z]:[\\/]/.test(cwd), `bad cwd for ${s.id}: ${cwd}`)
}
const headCwd = readSessionCwd(biggest.file)
assert.ok(headCwd && headCwd.length > 3, 'expected a cwd in the largest log header')
console.log(`header cwd: ${headCwd}`)

// 3. Handoff assembly.
const { markdown, stats } = buildHandoff(biggest.file, { limitRounds: 30 })
for (const heading of ['## 1. 会话元信息', '## 2. 用户决策与指示', '## 3. 改动过的文件', '## 4. 踩过的坑与报错', '## 5. 未完成待办']) {
  assert.ok(markdown.includes(heading), `missing section: ${heading}`)
}
assert.strictEqual(stats.events, lineCount, `event count mismatch: ${stats.events} vs ${lineCount}`)
assert.ok(stats.users > 0, 'expected user messages')
assert.ok(stats.tools > 0, 'expected tool calls')
assert.ok(stats.decisions > 0, 'expected extracted decisions')
assert.ok(markdown.length < 200_000, 'handoff must stay small')
assert.ok(!markdown.includes('"toolCallId"'), 'handoff must not embed raw event JSON')
assert.ok(!markdown.includes('tool_result'), 'handoff must not embed raw result blocks')

// 4. Round limiting really limits.
const narrow = buildHandoff(biggest.file, { limitRounds: 3 })
assert.ok(narrow.stats.decisions <= stats.decisions, 'fewer rounds cannot yield more decisions')

// 5. engram reads and section rendering.
const nodes = await queryEngram({})
assert.ok(Array.isArray(nodes))
const section = renderEngramSection(nodes)
assert.ok(section.startsWith('## 7.'))
assert.ok(fs.existsSync(engramRoot()))

// 6. Session lookup by id, and by a bare uuid.
const found = findSessionFile(biggest.id)
assert.strictEqual(found, biggest.file)
assert.strictEqual(findSessionFile(biggest.id.replace(/^session-/, '')), biggest.file)
assert.strictEqual(findSessionFile('session-does-not-exist'), null)

console.log(JSON.stringify({
  ok: true,
  biggestLog: path.basename(path.dirname(biggest.file)),
  bytes: biggest.bytes,
  events: lineCount,
  decodedChars: decoded.length,
  handoffChars: markdown.length,
  ratio: Math.round(decoded.length / markdown.length),
  stats,
  engramNodes: nodes.length,
}, null, 2))
