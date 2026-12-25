/**
 * Code Mode: run a short script locally and bring back only what it prints.
 * Reuses context-mode's process runner / runtime lookup / kill tree
 * (vendored under src/vendor/context-mode/sandbox).
 *
 * The script runs as the current user with file/network access; same trust
 * level as a shell tool. Output larger than the archive threshold is folded by
 * tools/post-execute exactly like any other tool result.
 */
import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { dshHome } from './extract.js'
import { runProcess } from './vendor/context-mode/sandbox/spawn.js'
import { buildChildEnv } from './vendor/context-mode/sandbox/env.js'
import { findRuntime, noRuntimeError } from './vendor/context-mode/sandbox/runtimes.js'
import { trace } from './trace.js'

const LANGUAGES = new Set(['shell', 'powershell', 'javascript', 'typescript', 'python'])
const EXT = { shell: '.sh', powershell: '.ps1', javascript: '.mjs', typescript: '.ts', python: '.py' }
const MAX_COLLECT_BYTES = 4 * 1024 * 1024

function message(error) {
  return error?.message ?? String(error)
}

function tmpDir() {
  const dir = path.join(dshHome(), 're-session', 'tmp')
  fs.mkdirSync(dir, { recursive: true })
  return dir
}

function argvFor(language, runtime, scriptPath) {
  if (language === 'javascript' || language === 'typescript') return [runtime, scriptPath]
  if (language === 'python') return [runtime, scriptPath]
  if (language === 'powershell') return [runtime, '-NoProfile', '-File', scriptPath]
  // shell: Git Bash on Windows accepts forward slashes.
  return [runtime, process.platform === 'win32' ? scriptPath.replace(/\\/g, '/') : scriptPath]
}

export async function runCode(args, config = {}, logger = null) {
  const language = String(args?.language ?? '')
  trace(logger ?? console, 'tool.re_session_execute', { language, timeoutMs: Number(args?.timeoutMs) || config.timeoutMs || 120000, cwd: args?.cwd ?? null })
  if (!LANGUAGES.has(language)) throw new Error(`unsupported language: ${language || '(empty)'}; use one of ${[...LANGUAGES].join(', ')}`)
  const code = typeof args?.code === 'string' ? args.code : ''
  if (code.trim() === '') throw new Error('code is required')
  const timeoutMs = Math.min(Math.max(Number(args?.timeoutMs) || config.timeoutMs || 120000, 1000), 600000)
  const cwd = typeof args?.cwd === 'string' && args.cwd.trim() !== '' ? path.resolve(args.cwd) : process.cwd()
  if (!fs.existsSync(cwd)) throw new Error(`cwd does not exist: ${cwd}`)
  const env = buildChildEnv(process.env)
  const runtime = findRuntime(language, env)
  if (runtime === null) {
    const err = noRuntimeError(language)
    throw err instanceof Error ? err : new Error(String(err))
  }

  const dir = tmpDir()
  const scriptPath = path.join(dir, `run-${randomUUID()}${EXT[language]}`)
  fs.writeFileSync(scriptPath, code, 'utf8')
  const controller = new AbortController()
  try {
    const result = await runProcess(argvFor(language, runtime, scriptPath), {
      cwd,
      env,
      timeoutMs,
      maxBytes: MAX_COLLECT_BYTES,
      signal: controller.signal,
    })
    const stdout = result.stdout.toString('utf8')
    const stderr = result.stderr.toString('utf8')
    const killed = result.killed
    trace(logger ?? console, 'tool.re_session_execute.result', {
      language, exitCode: result.exitCode, killed, stdoutBytes: Buffer.byteLength(stdout, 'utf8'), stderrBytes: Buffer.byteLength(stderr, 'utf8'),
    })
    const parts = []
    parts.push(`exit ${result.exitCode ?? 'null'}${killed ? ` · killed=${killed}` : ''}`)
    if (stdout !== '') parts.push(stdout)
    if (stderr !== '') parts.push(`[stderr]\n${stderr}`)
    if (stdout === '' && stderr === '') parts.push('(no output)')
    if (killed === 'timeout') parts.push(`error: timed out after ${timeoutMs} ms; process tree killed`)
    if (killed === 'output') parts.push(`error: output exceeded ${MAX_COLLECT_BYTES} bytes; process tree killed and output discarded`)
    if (result.exitCode !== 0 && killed === null) parts.push(`error: process exited with code ${result.exitCode}`)
    return parts.join('\n')
  } finally {
    try { fs.rmSync(scriptPath, { force: true }) } catch { /* temp cleanup is best-effort */ }
  }
}

export function installCodeMode(ctx, controls, logger = ctx.logger ?? console, options = {}) {
  const status = { installed: false, errors: [] }
  function recordError(text) {
    status.errors = [...status.errors.slice(-9), text]
    logger.error(text)
  }

  async function toolExecute(args, exec) {
    try {
      const cfg = controls.read().codeMode
      if (!cfg.enabled) {
        trace(logger, 'tool.re_session_execute.result', { enabled: false, outcome: 'disabled' })
        return 'Error: Code Mode is disabled in dsh-re-session settings'
      }
      void exec
      return await runCode(args, cfg, logger)
    } catch (error) {
      trace(logger, 'tool.re_session_execute.result', { outcome: 'error', error: message(error) })
      return `Error: ${message(error)}`
    }
  }

  async function attachTools(scope) {
    try {
      const tools = scope?.tools ?? scope?.get?.('tools')
      if (!tools || typeof tools.register !== 'function') throw new Error('tools.register is unavailable')
      const mod = await import('@deepseek-ai/dsh-tools')
      const defineTool = mod.defineTool
      if (typeof defineTool !== 'function') throw new Error('defineTool is unavailable in @deepseek-ai/dsh-tools')
      const tool = defineTool({
        name: 're_session_execute',
        description: 'Run a short script or command locally and get only what it prints (Code Mode). Use it to inspect large files/logs/JSON without reading them into context. The code runs as your user with file and network access. Supported languages: shell, powershell, javascript, typescript, python.',
        parameters: {
          language: { type: 'string', required: true, description: 'shell | powershell | javascript | typescript | python' },
          code: { type: 'string', required: true, description: 'script or shell command to run' },
          intent: { type: 'string', description: 'what you want to learn from the output (optional)' },
          timeoutMs: { type: 'number', description: 'timeout in ms; default 120000, max 600000' },
          cwd: { type: 'string', description: 'working directory (optional; defaults to the DSH process cwd)' },
        },
        output: {
          schema: { type: 'string' },
          render: (_args, value) => [{ type: 'text', text: String(value) }],
        },
        execute: toolExecute,
      })
      tools.register(tool)
      status.installed = true
      trace(logger, 'tool.re_session_execute.registration', { ok: true })
    } catch (error) {
      recordError(`dsh-re-session: re_session_execute tool is NOT registered: ${message(error)}`)
      trace(logger, 'tool.re_session_execute.registration', { ok: false, error: message(error) })
    }
  }

  if (options.noHooks !== true) {
    if (typeof ctx.inject === 'function') {
      ctx.inject(['tools'], attachTools)
    } else {
      try { void attachTools(ctx) } catch (error) {
        recordError(`dsh-re-session: re_session_execute tool is NOT registered: ${message(error)}`)
      }
    }
  }

  return {
    status: () => ({ installed: status.installed, errors: [...status.errors] }),
    run: (args) => runCode(args, controls.read().codeMode),
  }
}
