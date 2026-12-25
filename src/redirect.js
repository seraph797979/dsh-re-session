/**
 * Automatic Code Mode redirect (context-mode PreToolUse policy port).
 *
 * Before a tool runs, refuse the classic context-blowing calls and tell the
 * model to use `re_session_execute` (or a bounded read):
 *   - full-file read without offset/limit on a file over the cap;
 *   - unbounded shell dumps (cat/head/tail/sed/Get-Content...) of a large file;
 *   - curl/wget whose body reaches output, inline HTTP, gradle/mvn/sbt builds;
 *   - web fetch of a page.
 *
 * `re_session_execute` itself and its arguments are never blocked. Images/PDFs
 * and ranged reads are left alone. Config: codeMode.redirect / redirectCapBytes.
 */
import fs from 'node:fs'
import path from 'node:path'
import { trace } from './trace.js'
import { largeContentActive } from './large-content.js'

const READ_TOOLS = new Set(['read', 'read_file', 'readfile', 'view'])
const WRITE_TOOLS = new Set(['write', 'write_file', 'create_file', 'edit', 'edit_file', 'multiedit', 'multi_edit', 'apply_patch', 'str_replace_editor', 'str_replace'])
const SHELL_TOOLS = new Set(['pwsh', 'powershell', 'bash', 'shell', 'exec', 'run_command', 'cmd'])
const WEB_TOOLS = new Set(['web_fetch', 'webfetch', 'fetch'])
const DUMP_COMMANDS = new Set(['cat', 'head', 'tail', 'sed', 'less', 'more', 'bat', 'jq'])
const BUILD_COMMANDS = new Set(['gradlew', 'gradle', 'mvnw', 'mvn', 'sbt'])
const MEDIA_EXT = /\.(png|jpe?g|gif|webp|bmp|svg|pdf|mp4|mov|avi|mp3|wav|zip|gz|7z)$/i
const IMAGE_EXT = /\.(png|jpe?g|gif|webp|bmp|svg)$/i
const PDF_EXT = /\.pdf$/i
const PATH_KEYS = ['file_path', 'filePath', 'path', 'target_file', 'notebook_path']
const RANGE_KEYS = ['offset', 'limit', 'view_range']

function message(error) {
  return error?.message ?? String(error)
}

function baseName(token) {
  const clean = String(token).replace(/^["']|["']$/g, '')
  const idx = Math.max(clean.lastIndexOf('/'), clean.lastIndexOf('\\'))
  const name = idx >= 0 ? clean.slice(idx + 1) : clean
  return name.toLowerCase().replace(/\.exe$/, '')
}

function splitSegments(command) {
  return String(command)
    .split(/&&|\|\||;|\r?\n/)
    .map(s => s.trim())
    .filter(Boolean)
}

function tokenize(segment) {
  const out = []
  const re = /"([^"]*)"|'([^']*)'|(\S+)/g
  let m
  while ((m = re.exec(segment)) !== null) out.push(m[1] ?? m[2] ?? m[3])
  return out
}

function fileSizeOf(file, cwd = process.cwd()) {
  try {
    const abs = path.isAbsolute(file) ? file : path.resolve(cwd, file)
    const stat = fs.statSync(abs)
    if (!stat.isFile()) return null
    return { abs, size: stat.size }
  } catch {
    return null
  }
}

function redirectReason(what, detail) {
  return `[re-session 自动重定向] ${what}${detail ? `（${detail}）` : ''}。` +
    '请改用 re_session_execute（Code Mode）运行脚本只打印需要的汇总，或改用 offset/limit 分段读取文件；不要把这个大结果直接读进上下文。'
}

function mediaReadReason() {
  return '文件过大，DSH 不能直接读完，本轮已停止……请用户先预处理。'
}

function largeWriteReason(detail) {
  return `[re-session 大内容保护] 写入参数过大（${detail}），未分段。` +
    '请把长文件拆成多段：先写首段，再用 re_session_execute 以追加方式写入后续分片；不要一次把全文塞进一个 write/edit 调用。'
}

function checkMediaRead(args, cfg, cwd = process.cwd()) {
  for (const key of PATH_KEYS) {
    const file = args[key]
    if (typeof file !== 'string' || file.trim() === '') continue
    if (!IMAGE_EXT.test(file) && !PDF_EXT.test(file)) continue
    const found = fileSizeOf(file, cwd)
    if (found === null) continue
    if (IMAGE_EXT.test(file) && found.size > cfg.maxImageBytes) {
      return { reason: mediaReadReason('图片超过限额', `${path.basename(found.abs)} ${found.size} B > ${cfg.maxImageBytes} B`), rule: 'media-image-limit', file: found.abs, bytes: found.size }
    }
    if (PDF_EXT.test(file) && found.size > cfg.maxPdfBytes) {
      return { reason: mediaReadReason('PDF 超过限额', `${path.basename(found.abs)} ${found.size} B > ${cfg.maxPdfBytes} B`), rule: 'media-pdf-limit', file: found.abs, bytes: found.size }
    }
  }
  return null
}

function checkLargeWrite(args, cap, toolName) {
  let largest = { key: '', bytes: 0 }
  for (const [key, value] of Object.entries(args ?? {})) {
    if (typeof value !== 'string') continue
    const bytes = Buffer.byteLength(value, 'utf8')
    if (bytes > largest.bytes) largest = { key, bytes }
  }
  if (largest.bytes > cap) {
    return { reason: largeWriteReason(`${toolName}.${largest.key} ${largest.bytes} B > ${cap} B`), rule: 'large-write', bytes: largest.bytes }
  }
  return null
}

function checkRead(args, cap, cwd = process.cwd()) {
  for (const key of RANGE_KEYS) {
    if (args[key] !== undefined && args[key] !== null && args[key] !== '') return null
  }
  for (const key of PATH_KEYS) {
    const file = args[key]
    if (typeof file !== 'string' || file.trim() === '') continue
    if (MEDIA_EXT.test(file)) continue
    const found = fileSizeOf(file, cwd)
    if (found !== null && found.size > cap) {
      return { reason: redirectReason('整文件读取超过阈值', `${path.basename(found.abs)} ${found.size} B > ${cap} B`), rule: 'read-full-file', file: found.abs, bytes: found.size }
    }
  }
  return null
}

function boundedShellDump(name, args) {
  if (name === 'head' || name === 'tail') {
    if (args.some(a => /^-\d+$/.test(a) || a === '-n' || a === '--lines' || a === '-c' || a === '--bytes')) return true
  }
  if (name === 'sed') {
    const quiet = args.includes('-n')
    const scriptIdx = args.findIndex(a => a === '-e' || a === '--expression')
    const script = scriptIdx >= 0 ? args[scriptIdx + 1] : args.find(a => !a.startsWith('-'))
    if (quiet && typeof script === 'string' && /^(\d+,)?\d+p$/.test(script)) return true
  }
  return false
}

function shellFileOperands(name, args) {
  const files = []
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i]
    if (a === '-e' || a === '--expression') { i += 1; continue }
    if (a.startsWith('-')) {
      if (a === '-n' || a === '--lines' || a === '-c' || a === '--bytes') i += 1
      continue
    }
    if (name === 'sed' && i === args.findIndex(x => !x.startsWith('-'))) continue // sed script operand
    if (name === 'jq' && i === args.findIndex(x => !x.startsWith('-'))) continue // jq filter operand
    files.push(a)
  }
  return files
}

function checkShell(command, cap, cwd = process.cwd()) {
  if (typeof command !== 'string' || command.trim() === '') return null
  // Inline shell snippets inside a piped/bounded command are left to post-execute.
  for (const segment of splitSegments(command)) {
    const tokens = tokenize(segment)
    if (tokens.length === 0) continue
    const first = baseName(tokens[0])
    const lower = segment.toLowerCase()

    if ((first === 'curl' || first === 'wget') &&
        !tokens.some(t => t === '-o' || t === '-O' || t === '--output' || t === '--output-document' || t.startsWith('>'))) {
      return { reason: redirectReason('curl/wget 输出正文', segment.slice(0, 120)), rule: 'curl-wget' }
    }
    if (BUILD_COMMANDS.has(first)) {
      return { reason: redirectReason('构建命令输出过大', first), rule: 'build-command' }
    }
    if (/\b(?:requests\.(?:get|post|put)|http\.get|http\.request)\(/.test(lower)) {
      return { reason: redirectReason('内联 HTTP 请求', segment.slice(0, 120)), rule: 'inline-http' }
    }
    if (segment.includes('|')) continue
    if (DUMP_COMMANDS.has(first)) {
      if (boundedShellDump(first, tokens.slice(1))) continue
      for (const file of shellFileOperands(first, tokens.slice(1))) {
        const found = fileSizeOf(file, cwd)
        if (found !== null && found.size > cap) {
          return { reason: redirectReason('整文件 shell 输出超过阈值', `${first} ${path.basename(found.abs)} ${found.size} B > ${cap} B`), rule: 'shell-dump', file: found.abs, bytes: found.size }
        }
      }
    }
    if (/\b(Get-Content|gc|type)\b/i.test(segment) && !/-TotalCount|-Head|-Tail|-ReadCount/i.test(lower)) {
      const m = segment.match(/(?:-Path\s+)?["']?([A-Za-z]:[\\/][^"'\s]+|[^\s"']+\.[A-Za-z0-9]+)["']?/i)
      if (m) {
        const found = fileSizeOf(m[1], cwd)
        if (found !== null && found.size > cap) {
          return { reason: redirectReason('PowerShell 整文件读取超过阈值', `${path.basename(found.abs)} ${found.size} B > ${cap} B`), rule: 'powershell-dump', file: found.abs, bytes: found.size }
        }
      }
    }
  }
  return null
}

export function installRedirect(ctx, controls, logger = ctx.logger ?? console, options = {}) {
  const status = { installed: false, denied: 0, errors: [] }
  function recordError(text) {
    status.errors = [...status.errors.slice(-9), text]
    logger.error(text)
  }

  async function onPreExecute(exec, next) {
    try {
      const cfg = controls.read().codeMode
      const lc = controls.read().largeContent
      const name = String(exec?.name ?? '')
      const exempt = name === 're_session_execute' || name === 're_session_archive'
      const codeModeReady = cfg.enabled && cfg.redirect !== false && !exempt
      const largeContent = largeContentActive(controls, options.tokenGuard) && !exempt
      if (!codeModeReady && !largeContent) {
        trace(logger, 'preExecute.redirect', { tool: name, enabled: cfg.enabled, redirect: cfg.redirect !== false, largeContent, outcome: 'skip' })
        return next()
      }
      const args = exec?.arguments ?? {}
      const cap = Number(cfg.redirectCapBytes) || 16384
      const cwd = exec?.agent?.session?.header?.cwd ?? exec?.agent?.cwd ?? exec?.cwd ?? process.cwd()
      let hit = null
      const lowerName = name.toLowerCase()
      if (READ_TOOLS.has(lowerName)) {
        if (largeContent) hit = checkMediaRead(args, lc, cwd)
        if (hit === null && codeModeReady) hit = checkRead(args, cap, cwd)
      } else if (codeModeReady && SHELL_TOOLS.has(lowerName)) {
        hit = checkShell(args.command ?? args.cmd ?? args.script ?? args.code ?? '', cap, cwd)
      } else if (codeModeReady && WEB_TOOLS.has(lowerName)) {
        hit = { reason: redirectReason('网页抓取内容可能很大', String(args.url ?? args.uri ?? '')), rule: 'web-fetch' }
      } else if (largeContent && WRITE_TOOLS.has(lowerName)) {
        hit = checkLargeWrite(args, lc.maxWriteBytes, name)
      }
      if (hit === null) {
        trace(logger, 'preExecute.redirect', { tool: name, enabled: true, redirect: codeModeReady, largeContent, outcome: 'allow' })
        return next()
      }
      status.denied += 1
      trace(logger, 'preExecute.redirect', { tool: name, enabled: true, redirect: codeModeReady, largeContent, outcome: 'deny', rule: hit.rule, file: hit.file ?? null, bytes: hit.bytes ?? null })
      logger.info(`dsh-re-session redirect: ${name} blocked (${hit.rule}); bytes=${hit.bytes ?? 'n/a'}`)
      return { kind: 'deny', reason: hit.reason }
    } catch (error) {
      recordError(`dsh-re-session: redirect pre-execute failed: ${message(error)}`)
      return next()
    }
  }

  // Media denials must end the current turn: otherwise the model would receive
  // the tool error and keep going instead of handing control back to the user.
  async function onPreStep(payload, next) {
    try {
      const session = payload?.agent?.session
      const messages = typeof session?.deriveMessages === 'function' ? session.deriveMessages() : undefined
      // Only inspect the trailing tool-result batch. An assistant message that
      // merely quotes the error text must never stop the next user turn; a
      // successful tool result whose payload happens to contain it must not
      // stop the turn either.
      let stopped = false
      if (Array.isArray(messages)) {
        for (let i = messages.length - 1; i >= 0; i -= 1) {
          const message = messages[i]
          if (message?.role !== 'tool') break
          if (message.isError !== true) continue
          const blocks = Array.isArray(message.content) ? message.content : []
          if (blocks.some(block => block?.type === 'text' && typeof block.text === 'string'
            && block.text.includes('本轮已停止') && block.text.includes('请用户先预处理'))) {
            stopped = true
            break
          }
        }
      }
      if (stopped) {
        logger.info(`dsh-re-session: stopping turn after oversized media denial in session ${session.id}`)
        trace(logger, 'prestep.mediaStop', { session: session.id, outcome: 'reject' })
        return { kind: 'reject' }
      }
    } catch (error) {
      recordError(`dsh-re-session: media stop pre-step failed: ${message(error)}`)
    }
    return next()
  }

  try {
    ctx.on('tools/pre-execute', onPreExecute)
    ctx.on('agent/pre-step', onPreStep)
    status.installed = true
  } catch (error) {
    recordError(`dsh-re-session: redirect hook is NOT installed: ${message(error)}`)
  }

  return {
    status: () => ({ installed: status.installed, denied: status.denied, errors: [...status.errors] }),
    checkRead,
    checkShell,
  }
}
