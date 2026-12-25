import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createControlsStore } from './controls-store.js'
import { installPromptRules } from './prompt-rules.js'
import { installLoopGuard, targetKey, callKey } from './loop-guard.js'

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 're-session-controls-'))
const file = path.join(dir, 'controls.json')
const store = createControlsStore({ file })
const logs = []
const logger = { error: (...args) => logs.push(args.join(' ')) }

// 1. defaults seeded, all rules enabled
const initial = store.read()
assert.equal(initial.rules.length, 4)
assert.ok(initial.rules.every((rule) => rule.enabled === true))
assert.equal(initial.loopGuard.enabled, false)
assert.deepEqual(initial.stepGuard, { enabled: false, maxSteps: 30 })
assert.equal(initial.loopGuard.repeatThreshold, 3)
assert.equal(initial.loopGuard.targetRepeatThreshold, 20)
assert.equal(initial.loopGuard.maxToolCallsPerTurn, 60)
assert.equal(initial.loopGuard.maxTurnMinutes, 15)
assert.ok(fs.existsSync(file))

// 2. corrupt file is reported, not silently replaced
const corruptFile = path.join(dir, 'corrupt.json')
fs.writeFileSync(corruptFile, '{ not json', 'utf8')
const corrupt = createControlsStore({ file: corruptFile })
assert.equal(corrupt.read().rules.length, 4)
assert.match(corrupt.status().error, /unreadable or invalid/)
const corruptRules = installPromptRules({
  logger,
  get: () => ({ section: () => {} }),
}, corrupt, logger)
assert.match(corruptRules.status().errors.join(' '), /controls file error/)

// 3. rules injection is dynamic and interpolate:false is set
let section
let promptCtxCalls = 0
const promptCtx = {
  logger,
  get(name) {
    if (name !== 'systemPrompt') return undefined
    return {
      section(input) {
        promptCtxCalls += 1
        section = input
      },
    }
  },
}
const rulesController = installPromptRules(promptCtx, store, logger)
assert.equal(promptCtxCalls, 1)
assert.equal(section.name, 're-session:rules')
assert.equal(section.interpolate, false)
assert.match(section.text(), /查 bug 先取证/)
assert.match(section.text(), /无证据不下结论/)
assert.equal(rulesController.status().activeCount, 4)

const toggled = store.read().rules.map((rule, index) => (
  index === 0 ? { ...rule, enabled: false } : rule
))
store.saveRules(toggled)
assert.doesNotMatch(section.text(), /## 查 bug 先取证/)
assert.equal(rulesController.status().activeCount, 3)

// 4. loop guard: enabled, identical call limit, same-target variants, user reset
const handlers = new Map()
const loopCtx = {
  logger,
  on(event, handler) { handlers.set(event, handler) },
}
const loopController = installLoopGuard(loopCtx, store, logger)
assert.equal(loopController.status().listeners, 5)
store.saveLoopGuard({
  ...store.read().loopGuard,
  enabled: true,
  repeatThreshold: 3,
  targetRepeatThreshold: 20,
  maxToolCallsPerTurn: 100,
})
const cancelled = []
const agent = { session: { id: 'session-selfcheck' }, cancel: (detail) => cancelled.push(detail) }
const preStep = handlers.get('agent/pre-step')
const preExecute = handlers.get('tools/pre-execute')
const postExecute = handlers.get('tools/post-execute')
preStep({ agent, turn: 1, messages: [{ source: { kind: 'user' } }] }, () => 'next')
const allow = () => 'next'
for (let i = 0; i < 3; i += 1) {
  assert.equal(preExecute({ agent, name: 'read', arguments: { file_path: 'a.txt' } }, allow), 'next')
}
const denied = preExecute({ agent, name: 'read', arguments: { file_path: 'a.txt' } }, allow)
assert.equal(denied.kind, 'deny')
assert.match(denied.reason, /相同参数累计调用 4 次/)
assert.equal(cancelled.length, 1)
assert.equal(cancelled[0].kind, 'hook')
assert.match(cancelled[0].reason, /相同参数/)

// user message clears repetition memory and the tripped marker
preStep({ agent, turn: 1, messages: [{ source: { kind: 'user' } }] }, allow)
assert.equal(preExecute({ agent, name: 'read', arguments: { file_path: 'a.txt' } }, allow), 'next')

// same file, different arguments (offset/limit chunks) are not identical
// calls, but the separate target limit still applies and trips on its own.
store.saveLoopGuard({
  ...store.read().loopGuard,
  repeatThreshold: 100,
  targetRepeatThreshold: 3,
})
const agent2 = { session: { id: 'session-selfcheck-2' }, cancel: (detail) => cancelled.push(detail) }
preStep({ agent: agent2, turn: 1, messages: [{ source: { kind: 'user' } }] }, allow)
for (let i = 0; i < 3; i += 1) {
  preExecute({ agent: agent2, name: 'read', arguments: { file_path: 'b.txt', offset: i } }, allow)
}
const deniedTarget = preExecute({ agent: agent2, name: 'read', arguments: { file_path: 'b.txt', offset: 3 } }, allow)
assert.equal(deniedTarget.kind, 'deny')
assert.match(deniedTarget.reason, /同一目标累计访问 4 次/)
assert.match(deniedTarget.reason, /上限 3 次/)

// mutation tool resets repetition memory
const agent3 = { session: { id: 'session-selfcheck-3' }, cancel: (detail) => cancelled.push(detail) }
preStep({ agent: agent3, turn: 1, messages: [{ source: { kind: 'user' } }] }, allow)
for (let i = 0; i < 3; i += 1) {
  preExecute({ agent: agent3, name: 'read', arguments: { file_path: 'c.txt' } }, allow)
}
postExecute({ agent: agent3, name: 'edit', arguments: {} }, {}, allow)
assert.equal(preExecute({ agent: agent3, name: 'read', arguments: { file_path: 'c.txt' } }, allow), 'next')

// turn tool budget stops the next call after the limit
const agent4 = { session: { id: 'session-selfcheck-4' }, cancel: (detail) => cancelled.push(detail) }
store.saveLoopGuard({
  ...store.read().loopGuard,
  enabled: true,
  repeatThreshold: 10,
  maxToolCallsPerTurn: 2,
})
preStep({ agent: agent4, turn: 1, messages: [{ source: { kind: 'user' } }] }, allow)
assert.equal(preExecute({ agent: agent4, name: 'read', arguments: { file_path: 'd1.txt' } }, allow), 'next')
assert.equal(preExecute({ agent: agent4, name: 'read', arguments: { file_path: 'd2.txt' } }, allow), 'next')
const overBudget = preExecute({ agent: agent4, name: 'read', arguments: { file_path: 'd3.txt' } }, allow)
assert.equal(overBudget.kind, 'deny')
assert.match(overBudget.reason, /工具调用次数已达上限 2 次/)

// auto-redirected calls are rolled back and must not count toward repetition
store.saveLoopGuard({
  ...store.read().loopGuard,
  enabled: true,
  repeatThreshold: 2,
  targetRepeatThreshold: 10,
  maxToolCallsPerTurn: 100,
})
const agent6 = { session: { id: 'session-selfcheck-6' }, cancel: (detail) => cancelled.push(detail) }
preStep({ agent: agent6, turn: 1, messages: [{ source: { kind: 'user' } }] }, allow)
const redirected = { agent: agent6, name: 'read', arguments: { file_path: 'redirected.txt' } }
assert.equal(preExecute(redirected, allow), 'next')
postExecute(redirected, {
  isError: true,
  error: { message: '[re-session 自动重定向] 整文件读取超过阈值' },
  content: [{ type: 'text', text: 'Error: [re-session 自动重定向] 整文件读取超过阈值' }],
}, allow)
assert.equal(preExecute(redirected, allow), 'next')
postExecute(redirected, { isError: false, content: [] }, allow)
assert.equal(preExecute(redirected, allow), 'next')
postExecute(redirected, { isError: false, content: [] }, allow)
const deniedAfterRedirect = preExecute(redirected, allow)
assert.equal(deniedAfterRedirect.kind, 'deny')
assert.match(deniedAfterRedirect.reason, /相同参数累计调用 3 次/)

// pure-thinking volume trips cancel, no auto-continue
const onStream = handlers.get('agent/assistant-stream')
const thinkingAgent = { session: { id: 'session-thinking' }, cancel: (detail) => cancelled.push(detail) }
store.saveLoopGuard({
  ...store.read().loopGuard,
  enabled: true,
  maxThinkingChars: 100,
  maxToolCallsPerTurn: 100,
})
const before = cancelled.length
onStream({ agent: thinkingAgent, frame: { type: 'start', attemptId: 'a1' } })
onStream({ agent: thinkingAgent, frame: { type: 'chunk', chunk: { type: 'reasoning-delta', text: 'x'.repeat(150) } } })
assert.equal(cancelled.length, before + 1)
assert.match(cancelled.at(-1).reason, /单次思考内容已达 150 字符/)
assert.equal(cancelled.at(-1).kind, 'hook')

// disabled switch disables both detectors
store.saveLoopGuard({ ...store.read().loopGuard, enabled: false })
const agent5 = { session: { id: 'session-selfcheck-5' }, cancel: (detail) => cancelled.push(detail) }
preStep({ agent: agent5, turn: 1, messages: [{ source: { kind: 'user' } }] }, allow)
const afterDisable = cancelled.length
for (let i = 0; i < 10; i += 1) {
  assert.equal(preExecute({ agent: agent5, name: 'read', arguments: { file_path: 'same.txt' } }, allow), 'next')
}
assert.equal(cancelled.length, afterDisable)

assert.equal(typeof targetKey, 'function')
assert.equal(typeof callKey, 'function')
assert.equal(targetKey('read', { file_path: './a\\b.txt' }), targetKey('read', { file_path: 'a/b.txt' }))
assert.equal(callKey('read', { b: 2, a: 1 }), callKey('read', { a: 1, b: 2 }))

console.log(JSON.stringify({ ok: true, checks: 30, dir }))
