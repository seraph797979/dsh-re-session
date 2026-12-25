// Self-check for loop guard soft pause. Assertions only, no framework.
import assert from 'node:assert'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const load = (rel) => import(pathToFileURL(path.join(here, rel)).href)
const { installLoopGuard, detectDegenerate } = await load('loop-guard.js')

const handlers = new Map()
const requests = []
let cancelled = 0
const logger = { info() {}, warn() {}, error() {} }
const ctx = {
  logger,
  on(name, handler) {
    if (!handlers.has(name)) handlers.set(name, [])
    handlers.get(name).push(handler)
    return () => {}
  },
}
const finalSummary = {
  request(agent, options) { requests.push(options); return true },
  active() { return false },
  status() { return { errors: [] } },
}
const store = {
  read: () => ({ loopGuard: { enabled: true, thinkingOnlyMs: 45000, maxThinkingChars: 80000, repeatThreshold: 1, targetRepeatThreshold: 20, maxToolCallsPerTurn: 60, maxTurnMinutes: 15 } }),
  status: () => ({ error: null }),
}
const guard = installLoopGuard(ctx, store, logger, finalSummary)
const agent = {
  session: { id: 's-loop' },
  cancel() { cancelled += 1 },
}
const emit = (name, payload) => {
  const handler = handlers.get(name)?.[0]
  return handler?.(payload, () => 'next')
}
emit('agent/pre-step', { agent, turn: 1, messages: [] })
const exec = { agent, name: 'read', arguments: { file_path: 'same-file.txt' } }
assert.strictEqual(emit('tools/pre-execute', exec), 'next')
const second = emit('tools/pre-execute', exec)
assert.strictEqual(second.kind, 'deny')
assert.strictEqual(requests.length, 1, 'loop trip armed the final summary')
assert.strictEqual(requests[0].sourceKind, 're-session-loop-guard')
assert.ok(requests[0].notice.includes('loop guard'))
assert.ok(requests[0].instruction.includes('工具已禁用'))
assert.strictEqual(cancelled, 0, 'soft pause must not hard-cancel the loop')
assert.strictEqual(guard.status().lastTrip.kind, 'repeated-call')

// Code-shaped reasoning (periods in assert/JS lines, fenced blocks) must not
// be mistaken for a sparse thinking loop.
const codeReasoning = [
  'Need to verify the behavior.',
  '```js',
  'assert.equal(preExecute(redirected, allow), \'next\')',
  'postExecute(redirected, { isError: false, content: [] }, allow)',
  'assert.equal(preExecute(redirected, allow), \'next\')',
  'postExecute(redirected, { isError: false, content: [] }, allow)',
  'const deniedAfterRedirect = preExecute(redirected, allow)',
  'assert.equal(deniedAfterRedirect.kind, \'deny\')',
  'assert.match(deniedAfterRedirect.reason, /相同参数累计调用 3 次/)',
  '```',
  'Now run the selfcheck and inspect the output.',
].join('\n')
assert.equal(detectDegenerate(codeReasoning), null)

// Genuine repeated prose still trips.
const repeatedProse = '这里卡住了。'.repeat(24)
assert.ok(detectDegenerate(repeatedProse) !== null)

console.log('loop-guard selfcheck: ok')
