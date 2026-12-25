/**
 * Persistent settings for the two panel features:
 *   rules      — prompt rules injected into the system prompt while checked
 *   loopGuard  — bounded detection of pure-thinking and tool-call churn
 *
 * Stored in `$DSH_HOME/re-session-controls.json`. Missing file seeds defaults;
 * an unreadable or invalid file is reported, never silently replaced.
 */
import fs from 'node:fs'
import path from 'node:path'
import { dshHome } from './extract.js'
import { LARGE_CONTENT_DEFAULTS, normalizeLargeContent } from './large-content.js'

export const DEFAULT_RULES = [
  {
    id: 'debug-evidence',
    title: '查 bug 先取证：加日志 → 编译 → 复现',
    text: '排查任何 bug，先给可疑路径加可见日志（含关键变量值和分支），编译，复现，读日志。日志没有说明原因就继续加日志、再编译复现；禁止没有新证据就连续猜着改代码。',
    enabled: true,
    builtin: true,
  },
  {
    id: 'no-guess',
    title: '无证据不下结论',
    text: '没有看到日志、堆栈、数据或复现结果之前，不许断言「根因是 X」。不确定就明确说「待验证」，并列出下一步怎么取证。结论必须附具体证据（日志行、文件:行、错误码或复现步骤）。',
    enabled: true,
    builtin: true,
  },
  {
    id: 'visible-failure',
    title: '失败必须可见',
    text: '禁止静默降级：主路径失败不得悄悄切到弱实现或默认值继续跑；不得用 catch 吞掉错误、假装成功。失败必须给出清晰错误信息、原因和触发位置，并写进日志。',
    enabled: true,
    builtin: true,
  },
  {
    id: 'design-confirm',
    title: '先设计后开发',
    text: '理解需求和架构并完成设计后，必须先向用户说明设计、等待用户确认，确认之后才允许写实现代码。需求中的示例只是辅助理解，不得据此窄化适用范围；同类、同逻辑、同层级的场景都要覆盖。',
    enabled: true,
    builtin: true,
  },
]

export const DEFAULT_LOOP_GUARD = {
  enabled: false,
  thinkingOnlyMs: 45000,
  maxThinkingChars: 80000,
  repeatThreshold: 3,
  targetRepeatThreshold: 20,
  maxToolCallsPerTurn: 60,
  maxTurnMinutes: 15,
}

export const DEFAULT_STEP_GUARD = Object.freeze({ enabled: false, maxSteps: 30 })

export function normalizeStepGuard(input) {
  const value = input !== null && typeof input === 'object' ? input : {}
  const n = Number(value.maxSteps)
  return {
    enabled: value.enabled === true,
    maxSteps: Number.isInteger(n) && n > 0 ? Math.max(2, n) : DEFAULT_STEP_GUARD.maxSteps,
  }
}

export const DEFAULT_OUTPUT_ARCHIVE = {
  enabled: true,
  thresholdBytes: 8192,
  maxStoreBytes: 33554432,
  maxDbBytes: 0,
  retentionDays: 0,
}

export const DEFAULT_CODE_MODE = {
  enabled: true,
  redirect: true,
  redirectCapBytes: 16384,
  timeoutMs: 120000,
  maxReturnBytes: 16384,
}

export const DEFAULT_PROTECT = {
  enabled: false,
  denyPaths: [],
  denyCommands: [],
  askCommands: [],
}

export const DEFAULT_IMAGE_FOLD = {
  enabled: false,
  keepRecentImages: 4,
  keepRecentRounds: 3,
}

export const DEFAULT_TRACE = {
  enabled: false,
}

function clone(value) {
  return JSON.parse(JSON.stringify(value))
}

function message(error) {
  return error?.message ?? String(error)
}

function normalizeRule(rule, index) {
  if (rule === null || typeof rule !== 'object' || Array.isArray(rule)) {
    throw new Error(`rule #${index + 1} must be an object`)
  }
  const id = String(rule.id ?? '').trim()
  if (id === '') throw new Error(`rule #${index + 1} has no id`)
  const title = String(rule.title ?? '').trim()
  if (title === '') throw new Error(`rule "${id}" has no title`)
  if (typeof rule.text !== 'string') throw new Error(`rule "${id}" text must be a string`)
  return {
    id,
    title,
    text: rule.text,
    enabled: rule.enabled !== false,
    builtin: rule.builtin === true,
  }
}

export function normalizeRules(input) {
  if (!Array.isArray(input)) throw new Error('rules must be an array')
  const seen = new Set()
  const out = input.map((rule, index) => {
    const normalized = normalizeRule(rule, index)
    if (seen.has(normalized.id)) throw new Error(`duplicate rule id "${normalized.id}"`)
    seen.add(normalized.id)
    return normalized
  })
  return out
}

function positiveInt(value, fallback, name, allowZero = false) {
  if (value === undefined || value === null || value === '') return fallback
  const number = Number(value)
  if (!Number.isFinite(number) || !Number.isInteger(number)) {
    throw new Error(`${name} must be an integer`)
  }
  if (number < 0 || (number === 0 && !allowZero)) {
    throw new Error(`${name} must be greater than 0`)
  }
  return number
}

export function normalizeLoopGuard(input) {
  const value = input !== null && typeof input === 'object' ? input : {}
  return {
    enabled: value.enabled === true,
    thinkingOnlyMs: positiveInt(value.thinkingOnlyMs, DEFAULT_LOOP_GUARD.thinkingOnlyMs, 'thinkingOnlyMs'),
    maxThinkingChars: positiveInt(value.maxThinkingChars, DEFAULT_LOOP_GUARD.maxThinkingChars, 'maxThinkingChars'),
    repeatThreshold: positiveInt(value.repeatThreshold, DEFAULT_LOOP_GUARD.repeatThreshold, 'repeatThreshold'),
    targetRepeatThreshold: positiveInt(value.targetRepeatThreshold, DEFAULT_LOOP_GUARD.targetRepeatThreshold, 'targetRepeatThreshold'),
    maxToolCallsPerTurn: positiveInt(value.maxToolCallsPerTurn, DEFAULT_LOOP_GUARD.maxToolCallsPerTurn, 'maxToolCallsPerTurn'),
    maxTurnMinutes: positiveInt(value.maxTurnMinutes, DEFAULT_LOOP_GUARD.maxTurnMinutes, 'maxTurnMinutes'),
  }
}

function clampInt(value, fallback, name, min, max, allowZero = false) {
  const number = positiveInt(value, fallback, name, allowZero)
  if (number < min) throw new Error(`${name} must be at least ${min}`)
  if (number > max) throw new Error(`${name} must be at most ${max}`)
  return number
}

export function normalizeOutputArchive(input) {
  const value = input !== null && typeof input === 'object' ? input : {}
  return {
    enabled: value.enabled !== false,
    thresholdBytes: clampInt(value.thresholdBytes, DEFAULT_OUTPUT_ARCHIVE.thresholdBytes, 'thresholdBytes', 1024, 1048576),
    maxStoreBytes: clampInt(value.maxStoreBytes, DEFAULT_OUTPUT_ARCHIVE.maxStoreBytes, 'maxStoreBytes', 1024, 1073741824),
    maxDbBytes: clampInt(value.maxDbBytes, DEFAULT_OUTPUT_ARCHIVE.maxDbBytes, 'maxDbBytes', 0, 10737418240, true),
    retentionDays: clampInt(value.retentionDays, DEFAULT_OUTPUT_ARCHIVE.retentionDays, 'retentionDays', 0, 3650, true),
  }
}

export function normalizeCodeMode(input) {
  const value = input !== null && typeof input === 'object' ? input : {}
  return {
    enabled: value.enabled !== false,
    redirect: value.redirect !== false,
    redirectCapBytes: clampInt(value.redirectCapBytes, DEFAULT_CODE_MODE.redirectCapBytes, 'redirectCapBytes', 1024, 1048576),
    timeoutMs: clampInt(value.timeoutMs, DEFAULT_CODE_MODE.timeoutMs, 'timeoutMs', 1000, 600000),
    maxReturnBytes: clampInt(value.maxReturnBytes, DEFAULT_CODE_MODE.maxReturnBytes, 'maxReturnBytes', 1024, 16384),
  }
}

function normalizeStringList(input, name) {
  if (input === undefined || input === null) return []
  if (!Array.isArray(input)) throw new Error(`${name} must be an array of strings`)
  const out = []
  for (const item of input) {
    if (typeof item !== 'string') throw new Error(`${name} must contain only strings`)
    const trimmed = item.trim()
    if (trimmed !== '' && !out.includes(trimmed)) out.push(trimmed)
  }
  return out
}

export function normalizeProtect(input) {
  const value = input !== null && typeof input === 'object' ? input : {}
  return {
    enabled: value.enabled === true,
    denyPaths: normalizeStringList(value.denyPaths, 'denyPaths'),
    denyCommands: normalizeStringList(value.denyCommands, 'denyCommands'),
    askCommands: normalizeStringList(value.askCommands, 'askCommands'),
  }
}

export function normalizeImageFold(input) {
  const value = input !== null && typeof input === 'object' ? input : {}
  return {
    enabled: value.enabled === true,
    keepRecentImages: clampInt(value.keepRecentImages, DEFAULT_IMAGE_FOLD.keepRecentImages, 'keepRecentImages', 0, 200, true),
    keepRecentRounds: clampInt(value.keepRecentRounds, DEFAULT_IMAGE_FOLD.keepRecentRounds, 'keepRecentRounds', 0, 100, true),
  }
}

export function normalizeTrace(input) {
  const value = input !== null && typeof input === 'object' ? input : {}
  return { enabled: value.enabled === true }
}

function defaultsDocument(stepGuardSeed) {
  return {
    version: 1,
    rules: clone(DEFAULT_RULES),
    loopGuard: { ...DEFAULT_LOOP_GUARD },
    stepGuard: normalizeStepGuard(stepGuardSeed),
    outputArchive: { ...DEFAULT_OUTPUT_ARCHIVE },
    codeMode: { ...DEFAULT_CODE_MODE },
    protect: { ...DEFAULT_PROTECT },
    imageFold: { ...DEFAULT_IMAGE_FOLD },
    largeContent: { ...LARGE_CONTENT_DEFAULTS },
    trace: { ...DEFAULT_TRACE },
  }
}

function normalizeDocument(input, stepGuardSeed) {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    throw new Error('controls file must contain a JSON object')
  }
  return {
    version: 1,
    rules: normalizeRules(input.rules),
    loopGuard: normalizeLoopGuard(input.loopGuard),
    stepGuard: normalizeStepGuard(input.stepGuard === undefined ? stepGuardSeed : input.stepGuard),
    outputArchive: normalizeOutputArchive(input.outputArchive),
    codeMode: normalizeCodeMode(input.codeMode),
    protect: normalizeProtect(input.protect),
    imageFold: normalizeImageFold(input.imageFold),
    largeContent: normalizeLargeContent(input.largeContent),
    trace: normalizeTrace(input.trace),
  }
}

export function createControlsStore(options = {}) {
  const file = options.file ?? path.join(dshHome(), 're-session-controls.json')
  const stepGuardSeed = options.stepGuard
  let current = null
  let loaded = false
  let lastError = ''

  function ensureLoaded() {
    if (loaded) return
    loaded = true
    if (!fs.existsSync(file)) {
      const seeded = defaultsDocument(stepGuardSeed)
      try {
        write(seeded)
        current = seeded
        lastError = ''
      } catch (error) {
        current = seeded
        lastError = `cannot write default controls to ${file}: ${message(error)}`
      }
      return
    }
    try {
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8'))
      current = normalizeDocument(parsed, stepGuardSeed)
      lastError = ''
    } catch (error) {
      current = defaultsDocument(stepGuardSeed)
      lastError = `controls file is unreadable or invalid (${file}): ${message(error)}`
    }
  }

  function write(document) {
    const text = JSON.stringify(document, null, 2) + '\n'
    fs.mkdirSync(path.dirname(file), { recursive: true })
    const temp = `${file}.${process.pid}.${Date.now()}.tmp`
    fs.writeFileSync(temp, text, 'utf8')
    try {
      fs.renameSync(temp, file)
    } catch (error) {
      // Some Windows filesystems refuse rename-over-existing. A direct write
      // keeps the save working; the caller still sees any failure.
      try {
        fs.writeFileSync(file, text, 'utf8')
      } finally {
        try { fs.unlinkSync(temp) } catch { /* best effort */ }
      }
    }
  }

  return {
    file,
    read() {
      ensureLoaded()
      return clone(current)
    },
    status() {
      ensureLoaded()
      return { file, error: lastError }
    },
    saveRules(input) {
      ensureLoaded()
      const rules = normalizeRules(input)
      const next = { ...clone(current), rules }
      write(next)
      current = next
      lastError = ''
      return clone(current.rules)
    },
    saveLoopGuard(input) {
      ensureLoaded()
      const loopGuard = normalizeLoopGuard(input)
      const next = { ...clone(current), loopGuard }
      write(next)
      current = next
      lastError = ''
      return { ...current.loopGuard }
    },
    saveStepGuard(input) {
      ensureLoaded()
      const stepGuard = normalizeStepGuard(input)
      const next = { ...clone(current), stepGuard }
      write(next)
      current = next
      lastError = ''
      return { ...current.stepGuard }
    },
    saveOutputArchive(input) {
      ensureLoaded()
      const outputArchive = normalizeOutputArchive(input)
      const next = { ...clone(current), outputArchive }
      write(next)
      current = next
      lastError = ''
      return { ...current.outputArchive }
    },
    saveCodeMode(input) {
      ensureLoaded()
      const codeMode = normalizeCodeMode(input)
      const next = { ...clone(current), codeMode }
      write(next)
      current = next
      lastError = ''
      return { ...current.codeMode }
    },
    saveProtect(input) {
      ensureLoaded()
      const protect = normalizeProtect(input)
      const next = { ...clone(current), protect }
      write(next)
      current = next
      lastError = ''
      return clone(current.protect)
    },
    saveImageFold(input) {
      ensureLoaded()
      const imageFold = normalizeImageFold(input)
      const next = { ...clone(current), imageFold }
      write(next)
      current = next
      lastError = ''
      return { ...current.imageFold }
    },
    saveLargeContent(input) {
      ensureLoaded()
      const largeContent = normalizeLargeContent(input)
      const next = { ...clone(current), largeContent }
      write(next)
      current = next
      lastError = ''
      return { ...current.largeContent }
    },
    saveTrace(input) {
      ensureLoaded()
      const trace = normalizeTrace(input)
      const next = { ...clone(current), trace }
      write(next)
      current = next
      lastError = ''
      return { ...current.trace }
    },
  }
}
