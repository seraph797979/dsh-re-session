/**
 * Protect: a configurable tool-call firewall (deny / ask) modelled on
 * context-mode's PreToolUse policy idea. Default off; enabled explicitly.
 * Rules are simple substring/wildcard matches on path-like and command-like
 * tool arguments. Every denial/ask is logged with its reason.
 */
import path from 'node:path'
import { trace } from './trace.js'

const PATH_KEYS = new Set(['file_path', 'filePath', 'path', 'target_file', 'notebook_path', 'cwd', 'dir', 'workdir', 'directory'])
const CMD_KEYS = new Set(['command', 'cmd', 'code', 'script'])

function message(error) {
  return error?.message ?? String(error)
}

function wildcardToRegExp(pattern) {
  const escaped = pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')
  return new RegExp(`^${escaped}$`, 'i')
}

function pathMatches(pattern, value) {
  const p = pattern.replace(/\\/g, '/')
  const v = String(value).replace(/\\/g, '/')
  if (p.includes('*') || p.includes('?')) {
    const re = wildcardToRegExp(p)
    if (re.test(v)) return true
    if (!p.startsWith('/') && !/^[a-z]:\//i.test(p)) {
      const base = v.split('/').pop() ?? ''
      if (re.test(base)) return true
    }
    return false
  }
  if (v === p || v.includes(p)) return true
  if (!p.includes('/') && (v.split('/').pop() ?? '') === p) return true
  return false
}

function collect(args, keys, out = []) {
  if (args === null || typeof args !== 'object') return out
  if (Array.isArray(args)) {
    for (const item of args) collect(item, keys, out)
    return out
  }
  for (const [key, value] of Object.entries(args)) {
    if (keys.has(key) && typeof value === 'string') out.push(value)
    else if (value !== null && typeof value === 'object') collect(value, keys, out)
  }
  return out
}

export function installProtect(ctx, controls, logger = ctx.logger ?? console) {
  const status = { installed: false, denials: 0, asks: 0, errors: [] }
  function recordError(text) {
    status.errors = [...status.errors.slice(-9), text]
    logger.error(text)
  }

  async function onPreExecute(exec, next) {
    try {
      const cfg = controls.read().protect
      if (!cfg.enabled) {
        trace(logger, 'preExecute.protect', { tool: exec?.name ?? null, enabled: false, outcome: 'skip' })
        return next()
      }
      const args = exec?.arguments ?? {}
      const paths = collect(args, PATH_KEYS)
      const commands = collect(args, CMD_KEYS)
      for (const pattern of cfg.denyPaths) {
        const hit = paths.find(v => pathMatches(pattern, v))
        if (hit !== undefined) {
          status.denials += 1
          const reason = `[re-session Protect] 已拒绝 ${exec.name}：路径 "${hit}" 命中禁止规则 "${pattern}"。`
          logger.warn(reason)
          trace(logger, 'preExecute.protect', { tool: exec?.name ?? null, enabled: true, outcome: 'deny-path', pattern })
          return { kind: 'deny', reason }
        }
      }
      for (const pattern of cfg.denyCommands) {
        const hit = commands.find(v => v.toLowerCase().includes(pattern.toLowerCase()))
        if (hit !== undefined) {
          status.denials += 1
          const reason = `[re-session Protect] 已拒绝 ${exec.name}：命令命中禁止规则 "${pattern}"。`
          logger.warn(reason)
          trace(logger, 'preExecute.protect', { tool: exec?.name ?? null, enabled: true, outcome: 'deny-command', pattern })
          return { kind: 'deny', reason }
        }
      }
      for (const pattern of cfg.askCommands) {
        const hit = commands.find(v => v.toLowerCase().includes(pattern.toLowerCase()))
        if (hit !== undefined) {
          status.asks += 1
          const reason = `[re-session Protect] ${exec.name} 的命令命中询问规则 "${pattern}"，需要用户确认。`
          logger.info(reason)
          trace(logger, 'preExecute.protect', { tool: exec?.name ?? null, enabled: true, outcome: 'ask', pattern })
          return { kind: 'ask', reason, displayReason: reason }
        }
      }
      trace(logger, 'preExecute.protect', { tool: exec?.name ?? null, enabled: true, outcome: 'allow' })
      return next()
    } catch (error) {
      recordError(`dsh-re-session: Protect pre-execute failed: ${message(error)}`)
      return next()
    }
  }

  try {
    ctx.on('tools/pre-execute', onPreExecute)
    status.installed = true
  } catch (error) {
    recordError(`dsh-re-session: Protect hook is NOT installed: ${message(error)}`)
  }

  return {
    status: () => ({ installed: status.installed, denials: status.denials, asks: status.asks, errors: [...status.errors] }),
    pathMatches,
  }
}
