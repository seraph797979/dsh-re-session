// Run: node src/recall.selfcheck.mjs
import assert from 'node:assert/strict'
import { installRecall, renderBlock, rowsFromEvents } from './recall.js'

const events = [
  { seq: 1, type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text: '请修复登录 bug 并跑测试' }] } },
  { seq: 2, type: 'tool/call', data: { name: 'edit', arguments: JSON.stringify({ file_path: 'src/auth.js' }) } },
  { seq: 3, type: 'tool/result', data: { isError: true, toolName: 'shell', content: [{ type: 'text', text: 'Error: test failed' }] } },
  { seq: 4, type: 'compaction/summary', data: {} },
]
const { rows, turns } = rowsFromEvents(events, 's1')
assert.equal(turns, 1)
assert.deepEqual(rows.map(r => r.kind), ['prompt', 'edit', 'toolerr'])

const block = renderBlock({
  sessionId: 's1', rows, currentTurn: 2,
  archiveLines: ['archive rs-1 shell 2000 B (已替换原文)'],
})
assert.ok(block.startsWith('[re-session 状态块]'))
assert.ok(block.includes('now: 请修复登录 bug'))
assert.ok(block.includes('edited src/auth.js'))
assert.ok(block.includes('error #3 shell: Error: test failed'))
assert.ok(block.includes('rs-1'))
assert.ok(Buffer.byteLength(block, 'utf8') <= 2400, `block too large: ${Buffer.byteLength(block, 'utf8')}`)

// hook: after compaction, inject once; duplicate check
const handlers = new Map()
const ctx = { on(e, fn) { handlers.set(e, fn) }, logger: { info() {}, error() {}, warn() {} } }
const controls = { read: () => ({}) }
const archive = { list: () => ({ ok: true, items: [{ id: 'rs-1', toolName: 'shell', byteSize: 2000, replaced: true }] }) }
const controller = installRecall(ctx, controls, archive, ctx.logger, { noHooks: false })
assert.equal(controller.status().installed, true)

const injected = []
let currentEvents = [...events]
const agent = {
  session: { id: 's1', snapshotEvents: () => currentEvents },
  inject: (msg) => {
    injected.push(msg)
    currentEvents = [...currentEvents, { seq: 5 + injected.length, type: 'user/message', data: { source: msg.source, content: msg.content } }]
  },
}
const pre = handlers.get('agent/pre-step')
await pre({ agent, step: 0 }, async () => ({ kind: 'enter' }))
assert.equal(injected.length, 1)
assert.ok(injected[0].content[0].text.includes('[re-session 状态块]'))
assert.ok(injected[0].content[0].text.includes('rs-1'))
await pre({ agent, step: 0 }, async () => ({ kind: 'enter' }))
assert.equal(injected.length, 1, 'must not inject twice for the same compaction')

// new compaction -> inject again
currentEvents = [...currentEvents, { seq: 99, type: 'compaction/end', data: {} }]
await pre({ agent, step: 0 }, async () => ({ kind: 'enter' }))
assert.equal(injected.length, 2)

console.log('recall.selfcheck PASS')
