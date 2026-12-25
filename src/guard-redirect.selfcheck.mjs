// Run: node src/guard-redirect.selfcheck.mjs
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { measureGuardTokens } from './guard.js'
import { installRedirect } from './redirect.js'

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 're-session-redirect-'))
try {
  // ---- token guard: images excluded from the count ----
  const meter = {
    estimateMessage(m) {
      const text = (m.content ?? []).filter(b => b.type === 'text').map(b => b.text).join('')
      return Math.ceil(text.length / 4)
    },
    measure() { return { totalTokens: 9999 } },
  }
  const withImages = {
    deriveMessages: () => [
      { id: 'm1', role: 'user', content: [{ type: 'text', text: 'x'.repeat(400) }, { type: 'image', data: 'huge-image-placeholder' }] },
    ],
  }
  const r1 = measureGuardTokens(withImages, meter)
  assert.equal(r1.mode, 'text-only')
  assert.equal(r1.imagesExcluded, 1)
  assert.equal(r1.tokens, 100)
  const noImages = { deriveMessages: () => [{ id: 'm1', role: 'user', content: [{ type: 'text', text: 'hi' }] }] }
  const r2 = measureGuardTokens(noImages, meter)
  assert.equal(r2.mode, 'meter')
  assert.equal(r2.tokens, 9999)
  const mediaOnly = { deriveMessages: () => [{ id: 'm1', role: 'user', content: [{ type: 'file', name: 'x.pdf' }, { type: 'audio', data: 'x' }, { type: 'text', text: 'abcd' }] }] }
  const rMedia = measureGuardTokens(mediaOnly, meter)
  assert.equal(rMedia.mode, 'text-only')
  assert.equal(rMedia.tokens, 1)
  assert.equal(rMedia.mediaExcluded, 2)
  const noDerive = { snapshotEvents: () => [] }
  const r3 = measureGuardTokens(noDerive, meter)
  assert.equal(r3.mode, 'meter')
  assert.equal(r3.tokens, 9999)

  // ---- automatic Code Mode redirect ----
  const bigFile = path.join(dir, 'big.txt')
  const smallFile = path.join(dir, 'small.txt')
  fs.writeFileSync(bigFile, 'x'.repeat(20000))
  fs.writeFileSync(smallFile, 'small')
  const controls = { read: () => ({ codeMode: { enabled: true, redirect: true, redirectCapBytes: 16384 } }) }
  const handlers = new Map()
  const logger = { info() {}, error() {}, warn() {} }
  const ctx = { logger, on: (e, fn) => handlers.set(e, fn) }
  const ctl = installRedirect(ctx, controls, logger)
  assert.equal(ctl.status().installed, true)
  const pre = handlers.get('tools/pre-execute')
  const next = async () => ({ kind: 'allow' })

  let d = await pre({ name: 'read', arguments: { file_path: bigFile } }, next)
  assert.equal(d.kind, 'deny')
  assert.match(d.reason, /re_session_execute/)
  d = await pre({ name: 'read', arguments: { file_path: bigFile, offset: 0, limit: 100 } }, next)
  assert.equal(d.kind, 'allow')
  d = await pre({ name: 'read', arguments: { file_path: smallFile } }, next)
  assert.equal(d.kind, 'allow')
  d = await pre({ name: 'read', arguments: { file_path: path.join(dir, 'missing.txt') } }, next)
  assert.equal(d.kind, 'allow')

  d = await pre({ name: 'pwsh', arguments: { command: `cat "${bigFile}"` } }, next)
  assert.equal(d.kind, 'deny')
  d = await pre({ name: 'pwsh', arguments: { command: `cat "${bigFile}" | head -n 5` } }, next)
  assert.equal(d.kind, 'allow')
  d = await pre({ name: 'pwsh', arguments: { command: `head -n 5 "${bigFile}"` } }, next)
  assert.equal(d.kind, 'allow')
  d = await pre({ name: 'pwsh', arguments: { command: `Get-Content "${bigFile}"` } }, next)
  assert.equal(d.kind, 'deny')
  d = await pre({ name: 'pwsh', arguments: { command: `Get-Content -TotalCount 5 "${bigFile}"` } }, next)
  assert.equal(d.kind, 'allow')
  d = await pre({ name: 'pwsh', arguments: { command: 'curl https://example.com' } }, next)
  assert.equal(d.kind, 'deny')
  d = await pre({ name: 'pwsh', arguments: { command: 'curl -o out.txt https://example.com' } }, next)
  assert.equal(d.kind, 'allow')
  d = await pre({ name: 'pwsh', arguments: { command: 'gradle build' } }, next)
  assert.equal(d.kind, 'deny')
  d = await pre({ name: 're_session_execute', arguments: { language: 'shell', code: `cat "${bigFile}"` } }, next)
  assert.equal(d.kind, 'allow')
  d = await pre({ name: 'web_fetch', arguments: { url: 'https://example.com' } }, next)
  assert.equal(d.kind, 'deny')

  // large-content master switch: media + oversized writes, independent of soft/fuse
  const bigImage = path.join(dir, 'big.png')
  fs.writeFileSync(bigImage, Buffer.alloc(200))
  controls.read = () => ({ codeMode: { enabled: false, redirect: false, redirectCapBytes: 16384 }, largeContent: { enabled: true, maxImageBytes: 100, maxPdfBytes: 100, maxWriteBytes: 100 } })
  const handlers2 = new Map()
  const ctx2 = { logger, on: (e, fn) => handlers2.set(e, fn) }
  installRedirect(ctx2, controls, logger, { tokenGuard: { enabled: true } })
  const pre2 = handlers2.get('tools/pre-execute')
  d = await pre2({ name: 'read', arguments: { file_path: bigImage } }, next)
  assert.equal(d.kind, 'deny')
  assert.equal(d.reason, '文件过大，DSH 不能直接读完，本轮已停止……请用户先预处理。')
  const stop = await handlers2.get('agent/pre-step')({
    agent: { session: { id: 'media-stop-test', deriveMessages: () => [{ role: 'tool', isError: true, content: [{ type: 'text', text: d.reason }] }] } },
  }, next)
  assert.equal(stop.kind, 'reject')
  const notStopped = await handlers2.get('agent/pre-step')({
    agent: { session: { id: 'media-stop-test', deriveMessages: () => [{ role: 'tool', isError: true, content: [{ type: 'text', text: 'File not found' }] }] } },
  }, next)
  assert.equal(notStopped.kind, 'allow')
  // Regression: an assistant message quoting the error text must not block the next turn.
  const quoted = await handlers2.get('agent/pre-step')({
    agent: { session: { id: 'media-stop-test', deriveMessages: () => [{ role: 'assistant', content: [{ type: 'text', text: `已改：${d.reason}` }] }] } },
  }, next)
  assert.equal(quoted.kind, 'allow')
  // A successful tool result carrying the same text must not block either.
  const successText = await handlers2.get('agent/pre-step')({
    agent: { session: { id: 'media-stop-test', deriveMessages: () => [{ role: 'tool', isError: false, content: [{ type: 'text', text: d.reason }] }] } },
  }, next)
  assert.equal(successText.kind, 'allow')
  d = await pre2({ name: 'write', arguments: { file_path: path.join(dir, 'out.txt'), content: 'x'.repeat(200) } }, next)
  assert.equal(d.kind, 'deny')
  assert.match(d.reason, /写入参数过大/)
  d = await pre2({ name: 'read', arguments: { file_path: smallFile } }, next)
  assert.equal(d.kind, 'allow')
  controls.read = () => ({ codeMode: { enabled: false, redirect: false, redirectCapBytes: 16384 }, largeContent: { enabled: false, maxImageBytes: 100, maxPdfBytes: 100, maxWriteBytes: 100 } })
  d = await pre2({ name: 'write', arguments: { file_path: path.join(dir, 'out.txt'), content: 'x'.repeat(200) } }, next)
  assert.equal(d.kind, 'allow')
  controls.read = () => ({ codeMode: { enabled: false, redirect: false, redirectCapBytes: 16384 }, largeContent: { enabled: true, maxImageBytes: 100, maxPdfBytes: 100, maxWriteBytes: 100 } })
  const handlers3 = new Map()
  installRedirect({ logger, on: (e, fn) => handlers3.set(e, fn) }, controls, logger, { tokenGuard: { enabled: false } })
  d = await handlers3.get('tools/pre-execute')({ name: 'write', arguments: { file_path: path.join(dir, 'out.txt'), content: 'x'.repeat(200) } }, next)
  assert.equal(d.kind, 'allow')

  // disabled switch
  controls.read = () => ({ codeMode: { enabled: true, redirect: false, redirectCapBytes: 16384 } })
  d = await pre({ name: 'read', arguments: { file_path: bigFile } }, next)
  assert.equal(d.kind, 'allow')

  console.log('guard-redirect.selfcheck PASS')
} finally {
  try { fs.rmSync(dir, { recursive: true, force: true }) } catch { /* temp cleanup */ }
}
