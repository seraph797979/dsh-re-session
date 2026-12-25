// Self-check for the per-turn step guard. Assertions only, no framework.
import assert from 'node:assert'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const pluginRoot = path.resolve(here, '..')
const load = (rel) => import(pathToFileURL(path.join(pluginRoot, rel)).href)

const { installStepGuard, normalizeStepGuard, pauseNotice, pauseInstruction } = await load('src/step-guard.js')
const { createFinalSummary } = await load('src/final-summary.js')
const { createControlsStore } = await load('src/controls-store.js')

function harness(config) {
  const handlers = new Map()
  const sections = []
  const appended = []
  const logger = { info() {}, warn() {}, error() {} }
  const ctx = {
    logger,
    get(name) {
      if (name === 'systemPrompt') return { section(spec) { sections.push(spec) } }
      return undefined
    },
    on(name, handler) {
      if (!handlers.has(name)) handlers.set(name, [])
      handlers.get(name).push(handler)
      return () => {}
    },
  }
  const finalSummary = createFinalSummary(ctx, logger)
  const guard = installStepGuard(ctx, config, logger, finalSummary)
  const injections = []
  let restrictionDisposed = 0
  const inbox = {
    nextStep: [],
    remove(id) {
      const i = this.nextStep.findIndex((m) => m.id === id)
      if (i < 0) return false
      this.nextStep.splice(i, 1)
      return true
    },
  }
  const agent = {
    session: {
      id: 's1',
      append(type, data) { appended.push({ type, data }); return { seq: appended.length } },
    },
    inbox,
    ctx: {
      tools: {
        restrict(filter) {
          assert.deepStrictEqual(filter, { allow: [] })
          return () => { restrictionDisposed += 1 }
        },
      },
    },
    inject(message) {
      injections.push(message)
      inbox.nextStep.push(message)
    },
  }
  const emit = (name, a, b) => { for (const h of handlers.get(name) ?? []) h(a, b) }
  const preStep = (turn, step) => emit('agent/pre-step', { agent, turn, step }, () => {})
  const sessionEvent = (event) => emit('session/event', agent.session, event)
  const turnEnd = () => sessionEvent({ type: 'turn/end', data: { turn: 1 } })
  return { guard, sections, injections, inbox, agent, appended, preStep, sessionEvent, turnEnd, restrictionDisposed: () => restrictionDisposed }
}

// 1. Normalization and generated text.
assert.deepStrictEqual(normalizeStepGuard({}), { enabled: false, maxSteps: 30 })
assert.deepStrictEqual(normalizeStepGuard({ enabled: true, maxSteps: 1 }), { enabled: true, maxSteps: 2 })
assert.ok(pauseNotice(30).includes('dsh-re-session'))
assert.ok(pauseNotice(30).includes('30 步'))
assert.ok(pauseInstruction(30).startsWith('[re-session 步数保护]'))
assert.ok(pauseInstruction(30).includes(pauseNotice(30)))

// 2. Arm at step 29, final summary at step 30, then restore tools at turn end.
{
  const h = harness({ enabled: true, maxSteps: 30 })
  h.preStep(1, 1)
  h.preStep(1, 28)
  assert.strictEqual(h.injections.length, 0, 'nothing injected before the penultimate step')
  h.preStep(1, 29)
  assert.strictEqual(h.injections.length, 1, 'final instruction injected for step 30')
  assert.strictEqual(h.injections[0].source.kind, 're-session-step-guard')
  assert.strictEqual(h.inbox.nextStep.length, 1)
  h.inbox.nextStep.length = 0
  h.preStep(1, 30)
  assert.strictEqual(h.injections.length, 1, 'no second injection')
  assert.strictEqual(h.restrictionDisposed(), 0, 'tools stay hidden during the summary step')
  h.turnEnd()
  assert.strictEqual(h.restrictionDisposed(), 1, 'restriction disposed at turn end')
  assert.strictEqual(h.guard.status().lastArm.step, 29)
  assert.ok(h.sections.length === 1)
  assert.ok(h.sections[0].text().includes('每轮最多 30 次'))
  assert.strictEqual(h.guard.status().errors.length, 0)
}

// 3. A reasoning-only final answer still produces a visible message.
{
  const h = harness({ enabled: true, maxSteps: 30 })
  h.preStep(1, 29)
  h.inbox.nextStep.length = 0
  h.preStep(1, 30)
  h.sessionEvent({
    type: 'assistant/message',
    data: {
      turn: 1,
      step: 30,
      message: { role: 'assistant', content: [{ type: 'reasoning', text: '暂停说明和总结' }] },
    },
  })
  const notice = h.appended.find((e) => e.type === 'user/message')
  assert.ok(notice, 'fallback visible message appended')
  assert.ok(notice.data.content[0].text.includes('暂停后续执行'))
  assert.ok(notice.data.content[0].text.includes('暂停说明和总结'))
  h.turnEnd()
  assert.strictEqual(h.restrictionDisposed(), 1)
}

// 4. A turn that ends before step 30 removes the queued instruction.
{
  const h = harness({ enabled: true, maxSteps: 30 })
  h.preStep(2, 29)
  assert.strictEqual(h.inbox.nextStep.length, 1)
  h.turnEnd()
  assert.strictEqual(h.inbox.nextStep.length, 0, 'unused injected message removed')
  assert.strictEqual(h.restrictionDisposed(), 1, 'restriction disposed when the turn stops early')
}

// 5. Disabled guard never arms or injects.
{
  const h = harness({ enabled: false, maxSteps: 30 })
  h.preStep(1, 29)
  h.preStep(1, 30)
  assert.strictEqual(h.injections.length, 0)
  assert.strictEqual(h.sections[0].text(), '')
}

// 6. Store-backed settings are live and seed from the profile config.
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 're-session-step-guard-'))
  const store = createControlsStore({
    file: path.join(dir, 'controls.json'),
    stepGuard: { enabled: true, maxSteps: 20 },
  })
  const h = harness(store)
  assert.strictEqual(h.sections[0].text().includes('每轮最多 20 次'), true)
  h.preStep(1, 19)
  assert.strictEqual(h.injections.length, 1)

  store.saveStepGuard({ enabled: false, maxSteps: 20 })
  assert.strictEqual(h.sections[0].text(), '')
  const h2 = harness(store)
  h2.preStep(1, 19)
  assert.strictEqual(h2.injections.length, 0, 'disabling in the store stops arming without restart')

  const existing = path.join(dir, 'existing.json')
  fs.writeFileSync(existing, JSON.stringify({ rules: [], loopGuard: {} }))
  const seeded = createControlsStore({ file: existing, stepGuard: { enabled: true, maxSteps: 40 } })
  assert.deepEqual(seeded.read().stepGuard, { enabled: true, maxSteps: 40 })
}

console.log('step-guard selfcheck: ok')
