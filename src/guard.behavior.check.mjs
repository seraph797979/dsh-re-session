/**
 * Self-check for the guard's interception behaviour.
 *
 * Drives the real `installGuard` listener with a fake context, meter and
 * session, so the block path is proven without spending a model turn.
 * Assertions only; run with the bundled node.
 */
import assert from 'node:assert'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const pluginRoot = path.resolve(here, '..')
const load = (rel) => import(pathToFileURL(path.join(pluginRoot, rel)).href)

const { installGuard } = await load('src/guard-plugin.js')

/** Build a context whose meter reports `tokens`. */
function makeCtx(tokens, { meterPresent = true } = {}) {
  const handlers = new Map()
  const services = new Map()
  const logs = []
  if (meterPresent) {
    services.set('tokenMeter', { measure: () => ({ totalTokens: tokens }) })
  }
  const ctx = {
    logger: {
      info: (m) => logs.push({ level: 'info', m }),
      warn: (m) => logs.push({ level: 'warn', m }),
      error: (m) => logs.push({ level: 'error', m }),
    },
    on(name, fn) { handlers.set(name, fn) },
    get(name) { return services.get(name) },
    provide(name, value) { services.set(name, value) },
  }
  return { ctx, handlers, services, logs }
}

const session = { id: 'session-probe' }
const payload = (step = 0) => ({ agent: { session }, step })
const proceed = () => Promise.resolve({ kind: 'enter', messages: [] })

// 1. Below the soft threshold: the step is allowed through untouched.
{
  const { ctx, handlers, logs } = makeCtx(5000)
  installGuard(ctx, { soft: 20000, hard: 30000, fuse: 40000 }, { enabled: false })
  const listener = handlers.get('agent/pre-step')
  const result = await listener(payload(), proceed)
  assert.deepStrictEqual(result, { kind: 'enter', messages: [] }, 'green step passes through')
  assert.strictEqual(logs.filter(l => l.level === 'error').length, 0)
}

// 2. Soft zone: a note is logged, and the step still passes.
{
  const { ctx, handlers, logs } = makeCtx(25000)
  installGuard(ctx, { soft: 20000, hard: 30000, fuse: 40000 }, { enabled: false })
  const listener = handlers.get('agent/pre-step')
  await listener(payload(), proceed)
  assert.ok(logs.some(l => l.level === 'info' && l.m.includes('25000')), 'soft zone is reported')
  assert.strictEqual(logs.filter(l => l.level === 'error').length, 0, 'soft zone does not block')
}

// 3. Hard zone: the step is refused with a typed error, and the log says why.
{
  const { ctx, handlers, logs, services } = makeCtx(31000)
  installGuard(ctx, { soft: 20000, hard: 30000, fuse: 40000 }, { enabled: false })
  const listener = handlers.get('agent/pre-step')
  await assert.rejects(
    () => listener(payload(), proceed),
    (error) => {
      assert.strictEqual(error.code, 'TOKEN_GUARD_BLOCKED')
      assert.ok(error.message.includes('session-probe'))
      assert.ok(error.message.includes('31000'))
      return true
    },
  )
  assert.ok(logs.some(l => l.level === 'error' && l.m.includes('BLOCKED')), 'a block is logged, never silent')
  const snap = services.get('handoffGuard').snapshot()
  assert.ok(snap.lastBlock !== null, 'the block is remembered for the Widget')
  assert.strictEqual(snap.lastBlock.tokens, 31000)
}

// 4. Fuse zone is also a block, and reports the fuse limit.
{
  const { ctx, handlers, services } = makeCtx(45000)
  installGuard(ctx, { soft: 20000, hard: 30000, fuse: 40000 }, { enabled: false })
  const listener = handlers.get('agent/pre-step')
  await assert.rejects(() => listener(payload(), proceed), /45000/)
  assert.strictEqual(services.get('handoffGuard').snapshot().lastBlock.limit, 40000)
}

// 5. Disabled guard lets even an enormous request through.
{
  const { ctx, handlers, logs } = makeCtx(999999)
  installGuard(ctx, { enabled: false }, { enabled: false })
  const listener = handlers.get('agent/pre-step')
  await listener(payload(), proceed)
  assert.strictEqual(logs.filter(l => l.level === 'error').length, 0, 'disabled guard never blocks')
}

// 6. A missing meter is LOUD and unguarded — never a silent pass.
{
  const { ctx, handlers, logs } = makeCtx(999999, { meterPresent: false })
  installGuard(ctx, { soft: 20000, hard: 30000, fuse: 40000 }, { enabled: false })
  const listener = handlers.get('agent/pre-step')
  await listener(payload(), proceed)
  const warned = logs.filter(l => l.level === 'warn')
  assert.strictEqual(warned.length, 1, 'missing meter produces exactly one warning')
  assert.ok(warned[0].m.includes('UNGUARDED'), 'the warning says the request is unguarded')
  assert.ok(warned[0].m.includes('tokenMeter'), 'the warning names what is missing')
}

// 7. monitorSubRequests=false skips nested steps but still guards the first.
{
  const { ctx, handlers } = makeCtx(31000)
  installGuard(ctx, { soft: 20000, hard: 30000, fuse: 40000, monitorSubRequests: false }, { enabled: false })
  const listener = handlers.get('agent/pre-step')
  await listener(payload(3), proceed) // nested step: skipped
  await assert.rejects(() => listener(payload(0), proceed), /31000/, 'top-level step still blocks')
}

// 8. Compaction engine lives in the agent preset realm, not the Host realm.
{
  const { ctx, handlers, services } = makeCtx(31000)
  let called = null
  const blockedAgent = { session }
  const engine = { compactNow: async (agent, signal) => { called = { agent, signal }; return { range: { start: 1, end: 2 } } } }
  services.set('agentPresets', {
    serviceFor(agent, name) { return agent === blockedAgent && name === 'compaction' ? engine : undefined },
  })
  installGuard(ctx, { soft: 20000, hard: 30000, fuse: 40000 }, { enabled: false })
  const listener = handlers.get('agent/pre-step')
  await assert.rejects(() => listener({ agent: blockedAgent, step: 0 }, proceed), /31000/)
  const result = await services.get('handoffGuard').summarizeBlocked()
  assert.strictEqual(result.ok, true, 'preset-scoped compaction engine is used')
  assert.strictEqual(called.agent, blockedAgent)
  assert.ok(called.signal instanceof AbortSignal)
  assert.strictEqual(services.get('handoffGuard').snapshot().lastBlock, null, 'block cleared after compaction')
}

console.log(JSON.stringify({ ok: true, checks: 8 }, null, 2))
