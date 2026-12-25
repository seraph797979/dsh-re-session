// Run: node src/output-archive.selfcheck.mjs
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { installOutputArchive } from './output-archive.js'

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 're-session-output-'))
const logs = []
const logger = { error: (m) => logs.push(['error', m]), info: () => {}, warn: () => {} }
const settings = { outputArchive: { enabled: true, thresholdBytes: 1024, maxStoreBytes: 1024 * 1024, maxDbBytes: 0, retentionDays: 0 } }
const controls = { read: () => settings }
const handlers = new Map()
const ctx = {
  logger,
  on(event, fn) { handlers.set(event, fn) },
  inject() { /* tools are exercised through the controller here */ },
}
const controller = installOutputArchive(ctx, controls, logger, { dbPath: path.join(dir, 'a.db') })
assert.equal(controller.status().installed, true)
const post = handlers.get('tools/post-execute')
assert.equal(typeof post, 'function')

const accept = (text) => ({ kind: 'accept', content: [{ type: 'text', text }] })
const nextOf = (result) => async () => ({ kind: 'accept', content: result.content })

// small output: kept as-is, still indexed
let d = await post({ name: 'read', agent: { session: { id: 's1' } } }, { isError: false, content: [{ type: 'text', text: 'needle small' }] }, nextOf({ content: [{ type: 'text', text: 'needle small' }] }))
assert.equal(d.kind, 'accept')
assert.equal(d.content[0].text, 'needle small')
assert.equal(controller.search({ query: 'needle' }).matches.length, 1)

// large output: replaced by pointer
const big = 'x'.repeat(2000)
d = await post({ name: 'shell', agent: { session: { id: 's1' } } }, { isError: false, content: [{ type: 'text', text: big }] }, nextOf({ content: [{ type: 'text', text: big }] }))
assert.equal(d.kind, 'accept')
assert.match(d.content[0].text, /\[re-session 输出归档\]/)
const id = d.content[0].text.match(/id=(rs-[0-9a-f-]+)/)?.[1]
assert.ok(id, 'pointer must carry archive id')
const got = controller.get({ id, limit: 16384 })
assert.equal(got.ok, true)
assert.equal(got.text, big)
assert.equal(got.replaceCount, undefined)

// error result untouched
d = await post({ name: 'shell', agent: { session: { id: 's1' } } }, { isError: true, content: [{ type: 'text', text: big }] }, nextOf({ content: [{ type: 'text', text: big }] }))
assert.equal(d.content[0].text, big)

// non-text untouched
d = await post({ name: 'read', agent: { session: { id: 's1' } } }, { isError: false, content: [{ type: 'image', data: 'x' }] }, nextOf({ content: [{ type: 'image', data: 'x' }] }))
assert.equal(d.content[0].type, 'image')

// skipped tool untouched
d = await post({ name: 'todo_write', agent: { session: { id: 's1' } } }, { isError: false, content: [{ type: 'text', text: big }] }, nextOf({ content: [{ type: 'text', text: big }] }))
assert.equal(d.content[0].text, big)

// disabled: untouched
settings.outputArchive.enabled = false
d = await post({ name: 'shell', agent: { session: { id: 's1' } } }, { isError: false, content: [{ type: 'text', text: big }] }, nextOf({ content: [{ type: 'text', text: big }] }))
assert.equal(d.content[0].text, big)
settings.outputArchive.enabled = true

// write failure: original kept and error recorded (use a DB path under a plain file)
const blocker = path.join(dir, 'not-a-dir')
fs.writeFileSync(blocker, 'x')
const badCtx = { logger, on(event, fn) { handlers.set('bad', fn) }, inject() {} }
const bad = installOutputArchive(badCtx, controls, logger, { dbPath: path.join(blocker, 'a.db') })
const badPost = handlers.get('bad')
d = await badPost({ name: 'shell', agent: { session: { id: 's1' } } }, { isError: false, content: [{ type: 'text', text: big }] }, nextOf({ content: [{ type: 'text', text: big }] }))
assert.equal(d.content[0].text, big)
assert.ok(bad.status().errors.some(e => e.includes('output archive DB unavailable')), JSON.stringify(bad.status().errors))

assert.equal(controller.remove({ id }).ok, true)
assert.equal(controller.search({ query: 'needle' }).matches.length, 1)
console.log('output-archive.selfcheck PASS')
try { fs.rmSync(dir, { recursive: true, force: true }) } catch { /* temp cleanup */ }
