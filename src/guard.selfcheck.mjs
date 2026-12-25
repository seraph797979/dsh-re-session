// Self-check for the guard's pure logic and the memory-library queries.
// No frameworks: assertions only. Run with the bundled node.
import assert from 'node:assert'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const pluginRoot = path.resolve(here, '..')
/** Import a plugin module by path on any platform. */
const load = (rel) => import(pathToFileURL(path.join(pluginRoot, rel)).href)

const { normalizeLimits, classify, DEFAULT_LIMITS, TokenGuardBlockedError } = await load('src/guard.js')
const { GuardLedger } = await load('src/ledger.js')
const browse = await load('src/browse.js')

// 1. Limits normalize to a sane ordering regardless of input.
assert.deepStrictEqual(normalizeLimits({}).soft, DEFAULT_LIMITS.soft)
assert.deepStrictEqual(normalizeLimits({ soft: 'nonsense' }).soft, DEFAULT_LIMITS.soft)
const inverted = normalizeLimits({ soft: 50000, hard: 10000, fuse: 20000 })
assert.ok(inverted.soft <= inverted.hard, 'soft must not exceed hard')
assert.ok(inverted.hard <= inverted.fuse, 'hard must not exceed fuse')
assert.strictEqual(normalizeLimits({ enabled: false }).enabled, false)
assert.strictEqual(normalizeLimits({ monitorSubRequests: false }).monitorSubRequests, false)

// 2. Zones, including the exact boundaries.
const limits = normalizeLimits({ soft: 20000, hard: 30000, fuse: 40000 })
assert.strictEqual(classify(0, limits), 'green')
assert.strictEqual(classify(19999, limits), 'green')
assert.strictEqual(classify(20000, limits), 'soft')
assert.strictEqual(classify(29999, limits), 'soft')
assert.strictEqual(classify(30000, limits), 'hard')
assert.strictEqual(classify(39999, limits), 'hard')
assert.strictEqual(classify(40000, limits), 'fuse')
assert.strictEqual(classify(999999, limits), 'fuse')

// 3. The blocked error names the session, the size and the threshold.
const error = new TokenGuardBlockedError({ sessionId: 's1', tokens: 31000, limit: 30000, zone: 'hard' })
assert.ok(error instanceof Error)
assert.strictEqual(error.code, 'TOKEN_GUARD_BLOCKED')
assert.ok(error.message.includes('s1'))
assert.ok(error.message.includes('31000'))
assert.ok(error.message.includes('30000'))

// 4. Ledger records, dedupes by session, and keeps the newest first.
const ledger = new GuardLedger()
ledger.record('a', 100, 'green')
ledger.record('b', 25000, 'soft')
ledger.record('a', 200, 'green')
let snap = ledger.snapshot()
assert.strictEqual(snap.sessions.length, 2, 'one row per session')
assert.strictEqual(snap.sessions[0].sessionId, 'a', 'newest first')
assert.strictEqual(snap.sessions[0].tokens, 200, 'latest measurement wins')
assert.strictEqual(snap.alerts.length, 1, 'only non-green is an alert')
assert.strictEqual(snap.alerts[0].sessionId, 'b')

// 5. Block/clear round trip, and a mismatched clear is refused.
const blocked = ledger.block({ requestId: 'r1', sessionId: 'a', tokens: 31000, limit: 30000, zone: 'hard' })
assert.strictEqual(blocked.requestId, 'r1')
assert.strictEqual(ledger.snapshot().lastBlock.requestId, 'r1')
assert.strictEqual(ledger.clearBlock('other'), false, 'a wrong id must not clear the block')
assert.strictEqual(ledger.clearBlock('r1'), true)
assert.strictEqual(ledger.snapshot().lastBlock, null)

// 6. Power-loss style bound: the session map does not grow without limit.
for (let i = 0; i < 80; i++) ledger.record('s' + i, 10, 'green')
assert.ok(ledger.snapshot().sessions.length <= 50, 'session map is bounded')

// 7. Memory library reads the real store, and writes reject unknown ids.
const page = await browse.listNodes({ limit: 5 })
assert.ok(typeof page.total === 'number')
assert.ok(Array.isArray(page.nodes))
assert.ok(page.nodes.length <= 5)
for (const node of page.nodes) {
  assert.ok(typeof node.id === 'string' && node.id.length > 0)
  assert.ok(typeof node.content === 'string')
}

const missing = await browse.updateNode({ id: 'no-such-node-id', content: 'x' })
assert.strictEqual(missing.ok, false)
assert.ok(missing.error.includes('not found'))
const missingDelete = await browse.deleteNode({ id: 'no-such-node-id' })
assert.strictEqual(missingDelete.ok, false)
const emptyAdd = await browse.addNode({ content: '   ' })
assert.strictEqual(emptyAdd.ok, false, 'blank content must be refused')

console.log(JSON.stringify({
  ok: true,
  checks: 7,
  storeTotal: page.total,
  sampleNode: page.nodes[0]?.id ?? null,
}, null, 2))
