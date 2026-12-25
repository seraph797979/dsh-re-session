// Run: node src/features.selfcheck.mjs
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createControlsStore, normalizeOutputArchive, normalizeProtect } from './controls-store.js'
import { installProtect } from './protect.js'
import { foldImagesInMessages } from './image-fold.js'
import { installPromptRules, MAX_PROMPT_RULES_CHARS } from './prompt-rules.js'
import { runDoctor } from './doctor.js'
import { buildArchiveHandoffSection } from './handoff-archive.js'
import { openArchiveDb } from './archive-db.js'
import { installOutputArchive } from './output-archive.js'

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 're-session-features-'))
const logger = { info() {}, warn() {}, error() {} }
try {
  // controls store: defaults + new sections + validation
  const store = createControlsStore({ file: path.join(dir, 'controls.json') })
  const first = store.read()
  assert.equal(first.outputArchive.thresholdBytes, 8192)
  assert.equal(first.codeMode.enabled, true)
  assert.equal(first.protect.enabled, false)
  store.saveOutputArchive({ ...first.outputArchive, thresholdBytes: 4096 })
  store.saveProtect({ enabled: true, denyPaths: ['*.env'], denyCommands: ['rm -rf'], askCommands: ['git push'] })
  store.saveImageFold({ enabled: true, keepRecentImages: 1, keepRecentRounds: 0 })
  const saved = store.read()
  assert.equal(saved.outputArchive.thresholdBytes, 4096)
  assert.equal(saved.protect.enabled, true)
  assert.ok(store.status().error === '')
  assert.throws(() => normalizeOutputArchive({ thresholdBytes: 10 }), /at least 1024/)
  assert.throws(() => normalizeProtect({ denyPaths: [1] }), /strings/)

  // protect: deny/ask/allow
  const handlers = new Map()
  const pctx = { on: (e, fn) => handlers.set(e, fn), logger }
  const pctl = installProtect(pctx, store, logger)
  assert.equal(pctl.status().installed, true)
  const pre = handlers.get('tools/pre-execute')
  let asked = false
  const next = async () => { asked = true; return { kind: 'allow' } }
  let d = await pre({ name: 'read', arguments: { file_path: 'C:/proj/.env' }, agent: {} }, next)
  assert.equal(d.kind, 'deny')
  assert.match(d.reason, /Protect/)
  d = await pre({ name: 'shell', arguments: { command: 'rm -rf /tmp/x' }, agent: {} }, next)
  assert.equal(d.kind, 'deny')
  d = await pre({ name: 'shell', arguments: { command: 'git push origin main' }, agent: {} }, next)
  assert.equal(d.kind, 'ask')
  d = await pre({ name: 'read', arguments: { file_path: 'C:/proj/readme.md' }, agent: {} }, next)
  assert.equal(d.kind, 'allow')
  assert.equal(asked, true)

  // image fold: older images become text, recent kept
  const msgs = [
    { role: 'user', content: [{ type: 'text', text: 'old' }, { type: 'image', data: 'a' }] },
    { role: 'assistant', content: [{ type: 'text', text: 'ok' }] },
    { role: 'user', content: [{ type: 'text', text: 'new' }, { type: 'image', data: 'b' }, { type: 'image', data: 'c' }] },
  ]
  const folded = foldImagesInMessages(msgs, { keepRecentImages: 1, keepRecentRounds: 0 })
  assert.equal(folded.folded, 2)
  assert.equal(folded.messages[0].content[1].type, 'text')
  const imgsInLast = folded.messages[2].content.filter(b => b.type === 'image')
  assert.equal(imgsInLast.length, 1)
  const allKeep = foldImagesInMessages(msgs, { keepRecentImages: 3, keepRecentRounds: 1 })
  assert.equal(allKeep.folded, 0)

  // prompt rules cap
  const longRules = Array.from({ length: 5 }, (_, i) => ({ id: `r${i}`, title: `规则 ${i}`, text: '长'.repeat(2000), enabled: true }))
  let section
  const rctx = {
    logger,
    inject: (deps, cb) => cb({ systemPrompt: { section(def) { section = def } } }),
  }
  const rstore = { read: () => ({ rules: longRules }), status: () => ({ error: '' }) }
  installPromptRules(rctx, rstore, logger)
  assert.equal(typeof section.text, 'function')
  const text = section.text()
  assert.ok(text.includes('字符上限'), 'must mark truncation')
  assert.ok(text.length <= MAX_PROMPT_RULES_CHARS + 10)

  // doctor
  const doc = runDoctor({ controls: store })
  assert.equal(doc.ok, true)
  assert.ok(doc.checks.length >= 1)

  // handoff archive section with real temp archive
  const adb = openArchiveDb({ path: path.join(dir, 'archive.db') })
  adb.insertOutput({ sessionId: 's1', toolName: 'shell', content: 'x'.repeat(2000), replaced: true })
  adb.close()
  const octx = { logger, on: () => {}, inject: () => {} }
  const octl = installOutputArchive(octx, store, logger, { dbPath: path.join(dir, 'archive.db') })
  const sectionText = buildArchiveHandoffSection({
    sessionId: 's1',
    events: [
      { seq: 1, type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text: '修 bug' }] } },
    ],
    archive: octl,
  })
  assert.ok(sectionText.includes('## 8. 工具输出归档'))
  assert.ok(sectionText.includes('rs-'))
  assert.ok(sectionText.includes('## 9. 状态与决策日志'))
  assert.ok(sectionText.includes('[re-session 状态块]'))
  const errSection = buildArchiveHandoffSection({ sessionId: 's1', events: [], archive: null })
  assert.ok(errSection.includes('_读取失败'))

  console.log('features.selfcheck PASS')
} finally {
  try { fs.rmSync(dir, { recursive: true, force: true }) } catch { /* temp cleanup */ }
}
