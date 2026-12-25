/**
 * Doctor: report whether each dsh-re-session capability is actually installed
 * and usable. Each check prints PASS/FAIL with a concrete detail; a failing
 * check never pretends success.
 */
import { trace } from './trace.js'

export function runDoctor(deps = {}) {
  const checks = []
  const add = (name, pass, detail, fix) => checks.push({ name, pass: !!pass, detail: String(detail ?? ''), ...(fix ? { fix } : {}) })

  const archive = deps.outputArchive?.status?.()
  if (archive) {
    add('output-archive hook', archive.installed === true, archive.installed ? 'tools/post-execute installed' : 'not installed')
    if (archive.errors?.length > 0) add('output-archive errors', false, archive.errors.join(' | '))
  }
  const stats = deps.outputArchive?.stats?.()
  if (stats) {
    if (stats.ok) add('archive DB', true, `${stats.path} · ${stats.count} outputs, ${stats.totalBytes} bytes, schema ${stats.schemaVersion}`)
    else add('archive DB', false, stats.error ?? 'stats failed')
  }

  const recall = deps.recall?.status?.()
  if (recall) {
    add('state block hook', recall.installed === true, recall.installed ? `agent/pre-step installed; injected ${recall.injected} time(s)` : 'not installed')
    if (recall.errors?.length > 0) add('state block errors', false, recall.errors.join(' | '))
  }

  const codeMode = deps.codeMode?.status?.()
  if (codeMode) {
    add('code-mode tool', codeMode.installed === true, codeMode.installed ? 're_session_execute registered' : 'not registered')
    if (codeMode.errors?.length > 0) add('code-mode errors', false, codeMode.errors.join(' | '))
  }

  const redirect = deps.redirect?.status?.()
  if (redirect) {
    add('auto redirect hook', redirect.installed === true, redirect.installed ? `tools/pre-execute installed; denied ${redirect.denied}` : 'not installed')
    if (redirect.errors?.length > 0) add('redirect errors', false, redirect.errors.join(' | '))
  }

  const protect = deps.protect?.status?.()
  if (protect) {
    add('protect hook', protect.installed === true, protect.installed ? `tools/pre-execute installed; denials ${protect.denials}, asks ${protect.asks}` : 'not installed')
    if (protect.errors?.length > 0) add('protect errors', false, protect.errors.join(' | '))
  }

  const rules = deps.rules?.status?.()
  if (rules) {
    add('prompt rules', rules.installed === true, rules.installed ? `${rules.activeCount} active rule(s)` : 'not installed')
    if (rules.errors?.length > 0) add('prompt rules errors', false, rules.errors.join(' | '))
  }

  const controlsError = deps.controls?.status?.()?.error
  if (controlsError) add('controls file', false, controlsError, 'fix or remove the unreadable controls file')

  add('engram store', true, 'untouched (read-only; not checked here)')
  const result = { ok: checks.every(c => c.pass), checks }
  trace(deps.logger ?? console, 'doctor.run', { ok: result.ok, checks: checks.length, failed: checks.filter(c => !c.pass).map(c => c.name) })
  return result
}
