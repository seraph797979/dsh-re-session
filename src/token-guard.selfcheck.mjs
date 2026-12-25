// Self-check for tokenGuard hard pause and fuse user-choice wiring.
import assert from 'node:assert'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const { installGuard } = await import(pathToFileURL(path.join(here, 'guard-plugin.js')).href)

function harness(tokens) {
  const handlers = new Map()
  const requests = []
  let asked = 0
  const ctx = {
    logger: { info() {}, warn() {}, error() {} },
    get(name) {
      if (name === 'tokenMeter') return { measure: () => ({ totalTokens: tokens }) }
      if (name === 'userQuestions') {
        return {
          async ask() {
            asked += 1
            return { answers: [{ id: 'choice', selected: [] }] }
          },
        }
      }
      return undefined
    },
    on(name, handler) {
      if (!handlers.has(name)) handlers.set(name, [])
      handlers.get(name).push(handler)
      return () => {}
    },
    provide() {},
  }
  const finalSummary = {
    request(agent, options) { requests.push(options); return true },
    active() { return false },
    status() { return { errors: [] } },
  }
  const guard = installGuard(ctx, {
    enabled: true, soft: 150000, hard: 180000, fuse: 200000, monitorSubRequests: false,
  }, { enabled: false }, { finalSummary })
  const session = { id: 's-token', snapshotEvents: () => [], surface: { nodes: [] }, append() { return { seq: 1 } } }
  const agent = { session }
  const preStep = () => handlers.get('agent/pre-step')[0]({
    agent, turn: 1, step: 1, signal: new AbortController().signal,
  }, () => 'next')
  return { guard, preStep, requests, asked: () => asked }
}

// soft does nothing
{
  const h = harness(155000)
  assert.strictEqual(await h.preStep(), 'next')
  assert.strictEqual(h.requests.length, 0)
}

// hard arms the final-summary step but allows this request through
{
  const h = harness(185000)
  assert.strictEqual(await h.preStep(), 'next')
  assert.strictEqual(h.requests.length, 1)
  assert.strictEqual(h.requests[0].sourceKind, 're-session-token-guard')
  assert.ok(h.requests[0].notice.includes('硬阈值'))
}

// fuse asks the user; an empty/cancelled answer stops the turn without sending
{
  const h = harness(205000)
  const result = await h.preStep()
  assert.deepStrictEqual(result, { kind: 'reject' })
  assert.strictEqual(h.asked(), 1)
  assert.strictEqual(h.requests.length, 0)
}

console.log('token-guard selfcheck: ok')
