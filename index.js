/**
 * Host half of the Engram Handoff Widget.
 *
 * Registers one `handoffWidget` Remote namespace that the browser half calls
 * as `ctx.remote.handoffWidget.<method>(...)`. All filesystem work happens
 * here; the browser only sends ids and limits and receives plain data.
 *
 * Methods are declared in `typert.host.js`, which mirrors what
 * `@deepseek-ai/dsh-typert-generator` emits (the generator is not shipped in
 * the installed distribution, so this file is written by hand in that format).
 */
import path from 'node:path'
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import { TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import {
  listSessions, buildHandoff, findSessionFile, queryEngram, renderEngramSection,
  engramRoot, readSessionHead, dshHome, readSessionEvents,
} from './src/extract.js'
import { listNodes, updateNode, deleteNode, addNode } from './src/browse.js'
import { installGuard } from './src/guard-plugin.js'
import { installPromptRules } from './src/prompt-rules.js'
import { installLoopGuard } from './src/loop-guard.js'
import { installStepGuard } from './src/step-guard.js'
import { createFinalSummary } from './src/final-summary.js'
import { createControlsStore } from './src/controls-store.js'
import { normalizeArchiveConfig, runArchive, archiveInProgress, FALLBACK_OPTIONS, errorMessage } from './src/archive.js'
import { installOutputArchive } from './src/output-archive.js'
import { installRecall } from './src/recall.js'
import { installCodeMode } from './src/code-mode.js'
import { installRedirect } from './src/redirect.js'
import { installProtect } from './src/protect.js'
import { installImageFold } from './src/image-fold.js'
import { runDoctor } from './src/doctor.js'
import { buildArchiveHandoffSection } from './src/handoff-archive.js'
import { trace, setTraceEnabled } from './src/trace.js'

/** Render every handoff into the DSH home, creating it on first use. */
function handoffDir() {
  const dir = path.join(dshHome(), 'handoffs')
  fs.mkdirSync(dir, { recursive: true })
  return dir
}

/** Engram store files available for retrieval. */
function storeNames() {
  try {
    return fs.readdirSync(engramRoot()).filter(n => n.endsWith('.db'))
  } catch { return [] }
}

export default class HandoffWidget extends TypertRemoteService {
  constructor(ctx, config) {
    super(ctx, 'handoffWidget')
    this.hostContext = ctx
    // The guard registers as part of this plugin: it needs the same Host
    // context, and the Widget reads its state through `ctx.handoffGuard`.
    // Limits and archive settings come from this row's own config, so a
    // profile edit is the only place they are set.
    this.archiveConfig = config?.archive ?? {}
    this.archiveProgress = new Map()
    this.controls = createControlsStore({ stepGuard: config?.stepGuard })
    setTraceEnabled(this.controls.read().trace?.enabled === true)
    const logger = ctx.logger ?? console
    this.outputArchiveController = installOutputArchive(ctx, this.controls, logger)
    this.recallController = installRecall(ctx, this.controls, this.outputArchiveController, logger)
    this.codeModeController = installCodeMode(ctx, this.controls, logger)
    this.redirectController = installRedirect(ctx, this.controls, logger, { tokenGuard: config?.tokenGuard })
    this.protectController = installProtect(ctx, this.controls, logger)
    this.imageFoldController = installImageFold(ctx, this.controls, logger, { tokenGuard: config?.tokenGuard })
    this.rulesController = installPromptRules(ctx, this.controls, logger)
    this.finalSummaryController = createFinalSummary(ctx, logger)
    this.loopGuardController = installLoopGuard(ctx, this.controls, logger, this.finalSummaryController)
    this.stepGuardController = installStepGuard(ctx, this.controls, logger, this.finalSummaryController)
    installGuard(ctx, config?.tokenGuard, this.archiveConfig, {
      finalSummary: this.finalSummaryController,
      generateHandoff: (request) => this.generate(request),
      readHandoff: (filePath) => this.read(filePath),
    })
    trace(logger, 'plugin.install', {
      outputArchive: this.outputArchiveController.status(),
      recall: this.recallController.status(),
      codeMode: this.codeModeController.status(),
      redirect: this.redirectController.status(),
      protect: this.protectController.status(),
      imageFold: this.imageFoldController.status(),
      rules: this.rulesController.status(),
      loopGuard: this.loopGuardController.status(),
      stepGuard: this.stepGuardController.status(),
    })
  }

  /** Persist the plugin row config through DSH's profile editor. */
  async persistProfileConfig(limits, archive) {
    const entry = this.hostContext?.fiber?.entry
    const editor = this.ctx.get?.('configEditor')
    if (entry === undefined || typeof editor?.edit !== 'function') {
      return { ok: false, error: 'configEditor is not available; settings were applied for this process only' }
    }
    try {
      await editor.edit(entry, (current) => ({
        ...(current ?? {}),
        tokenGuard: { ...(current?.tokenGuard ?? {}), ...limits },
        archive: { ...(current?.archive ?? {}), ...archive },
      }))
      return { ok: true }
    } catch (error) {
      return { ok: false, error: `profile persist failed: ${error?.message ?? String(error)}` }
    }
  }

  /**
   * Manually archive/trim one live session, or preview the trim plan.
   * Auto mode runs the same code from `agent/pre-step`.
   * @param request - sessionId, optional archive overrides and dryRun.
   */
  progressFor(sessionId) {
    const progress = this.archiveProgress?.get(sessionId)
    const runningSince = archiveInProgress(sessionId)
    if (runningSince !== undefined
      && (progress === undefined || progress.finished === true)) {
      // An archive is running (auto or manual) but no live record is attached
      // to this view: synthesise one so the panel reports the real state.
      return {
        phase: 'running', done: progress?.done ?? 0, total: progress?.total ?? 0,
        message: progress?.message ?? '后台归档进行中…',
        startedAt: runningSince, updatedAt: Date.now(), finished: false,
      }
    }
    return progress === undefined ? null : { ...progress }
  }

  async archive(request) {
    const input = request ?? {}
    const sessionId = typeof input.sessionId === 'string' ? input.sessionId : ''
    if (!sessionId) return { ok: false, archived: false, error: 'sessionId is required' }
    const session = this.ctx.get?.('sessions')?.get(sessionId)
    if (session === undefined) {
      return { ok: false, archived: false, error: `session ${sessionId} is not live; open it in DSH before archiving` }
    }
    const overrides = {}
    for (const key of ['enabled', 'keepRecentRounds', 'summaryBatchRounds', 'summaryMaxInputTokens', 'summaryMaxOutputTokens', 'summaryRetries', 'summaryMode', 'summaryProvider', 'summaryModel', 'scope', 'writeHandoffFile']) {
      if (input[key] !== undefined) overrides[key] = input[key]
    }
    const activeArchive = this.ctx.handoffGuard?.archiveConfig?.() ?? this.archiveConfig
    if (input.dryRun === true) {
      try {
        return await runArchive(this.ctx, session, {
          agent: this.ctx.get?.('agents')?.get(sessionId),
          config: normalizeArchiveConfig({ ...activeArchive, ...overrides }),
          dryRun: true,
        })
      } catch (error) {
        return {
          ok: false,
          archived: false,
          code: error?.code ?? 'ARCHIVE_FAILED',
          error: errorMessage(error),
          options: error?.options ?? [...FALLBACK_OPTIONS],
          detail: error?.detail,
        }
      }
    }
    // Do not replace the progress record when another archive (manual or auto)
    // already owns this session: the existing run is still in flight, and
    // overwriting its record would make the UI show a finished/error state.
    const runningSince = archiveInProgress(sessionId)
    if (runningSince !== undefined) {
      const error = `archive already in progress for session ${sessionId} (started ${new Date(runningSince).toISOString()}); wait for it to finish`
      const logger = this.ctx.logger ?? this.hostContext?.logger ?? console
      logger.error(`dsh-re-session: manual archive rejected in session ${sessionId}: ${error}`)
      return { ok: false, archived: false, code: 'ARCHIVE_IN_PROGRESS', error }
    }
    const progress = { phase: 'starting', done: 0, total: 0, message: '开始归档…', startedAt: Date.now(), updatedAt: Date.now(), finished: false }
    this.archiveProgress.set(sessionId, progress)
    try {
      return await runArchive(this.ctx, session, {
        agent: this.ctx.get?.('agents')?.get(sessionId),
        config: normalizeArchiveConfig({ ...activeArchive, ...overrides }),
        dryRun: false,
        onProgress: (next) => {
          Object.assign(progress, next, { updatedAt: Date.now() })
        },
      })
    } catch (error) {
      const message = errorMessage(error)
      const logger = this.ctx.logger ?? this.hostContext?.logger ?? console
      logger.error(`dsh-re-session: manual archive failed in session ${sessionId}: ${message}`)
      Object.assign(progress, { phase: 'error', message, updatedAt: Date.now(), finished: true })
      return {
        ok: false,
        archived: false,
        code: error?.code ?? 'ARCHIVE_FAILED',
        error: message,
        options: error?.options ?? [...FALLBACK_OPTIONS],
        detail: error?.detail,
      }
    } finally {
      progress.finished = true
      progress.updatedAt = Date.now()
    }
  }

  /**
   * List session logs across this machine's workspaces, newest first.
   * @param limit - maximum sessions returned.
   */
  async listSessions(limit) {
    const n = Number.isFinite(limit) && limit > 0 ? Math.min(limit, 500) : 200
    // The native sidebar hides archived sessions; the source-session dropdown
    // offers the same set, so the archive set is read from DSH's workspace
    // registry. A missing registry is reported rather than quietly offering
    // archived sessions.
    const registry = this.ctx.get?.('workspaceRegistry')
    if (registry === undefined || !Array.isArray(registry.archivedSessionIds)) {
      throw new Error('workspaceRegistry is not loaded; cannot tell which sessions are archived in DSH')
    }
    const archived = new Set(registry.archivedSessionIds)
    const all = listSessions(undefined, 5000).filter(s => !archived.has(s.id))
    return all.slice(0, n).map(s => {
      // One bounded head read yields both the authoritative cwd and the
      // sidebar title, so the dropdown labels match what the user sees.
      const head = readSessionHead(s.file)
      return {
        id: s.id,
        workspace: head.cwd ?? s.workspace,
        title: head.title,
        bytes: s.bytes,
        mtime: s.mtime,
      }
    })
  }

  /**
   * Build a handoff document and write it to disk.
   * @param request - session id plus extraction limits.
   */
  async generate(request) {
    const input = request ?? {}
    trace(this.ctx.logger ?? console, 'handoff.generate', { sessionId: input.sessionId ?? null, includeEngram: input.includeEngram !== false, includeArchive: input.includeArchive !== false })
    if (typeof input.sessionId !== 'string' || input.sessionId.length === 0) {
      return { ok: false, error: 'sessionId is required' }
    }
    const file = findSessionFile(input.sessionId)
    if (file === null) return { ok: false, error: `session log not found: ${input.sessionId}` }

    let built
    try {
      built = buildHandoff(file, {
        limitRounds: input.limitRounds,
        maxDecisions: input.maxDecisions,
        maxFiles: input.maxFiles,
        maxErrors: input.maxErrors,
      })
    } catch (error) {
      return { ok: false, error: `extraction failed: ${error?.message ?? String(error)}` }
    }

    let engramSection = ''
    let engramNodes = 0
    if (input.includeEngram !== false) {
      try {
        const sessionId = path.basename(path.dirname(file))
        const nodes = await queryEngram({ sessionId: input.useSessionFilter === false ? undefined : sessionId })
        engramNodes = nodes.length
        engramSection = renderEngramSection(nodes)
      } catch (error) {
        // Never silently drop the section: report why it is missing.
        engramNodes = -1
        engramSection = `## 7. engram 沉淀条目\n\n_读取失败: ${error?.message ?? String(error)}_\n\n`
      }
    }

    let archiveSection = ''
    let archiveCount = 0
    if (input.includeArchive !== false) {
      try {
        const sessionId = path.basename(path.dirname(file))
        const events = readSessionEvents(file)
        const listed = this.outputArchiveController?.list?.({ sessionId, limit: 20 })
        archiveCount = listed?.ok ? (listed.items?.length ?? 0) : 0
        archiveSection = buildArchiveHandoffSection({ sessionId, events, archive: this.outputArchiveController, logger: this.ctx.logger ?? console })
      } catch (error) {
        const message = error?.message ?? String(error)
        archiveSection = `## 8. 工具输出归档（本会话）\n\n_读取失败: ${message}_\n\n## 9. 状态与决策日志\n\n_读取失败: ${message}_\n\n`
      }
    }

    const markdown = built.markdown + engramSection + archiveSection
    const stem = path.basename(path.dirname(file)).replace(/^session-/, '')
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
    const out = path.join(handoffDir(), `handoff-${stem}-${stamp}.md`)
    fs.writeFileSync(out, markdown, 'utf8')
    trace(this.ctx.logger ?? console, 'handoff.generate.result', { sessionId: input.sessionId, path: out, chars: markdown.length, engramNodes, archiveCount })

    return {
      ok: true,
      path: out,
      chars: markdown.length,
      sourceFile: file,
      stats: { ...built.stats, engramNodes, archiveCount, chars: markdown.length },
    }
  }

  /**
   * Read back a generated handoff for preview.
   * @param filePath - absolute path returned by `generate`.
   */
  async read(filePath) {
    if (typeof filePath !== 'string') return { ok: false, error: 'path is required' }
    const resolved = path.resolve(filePath)
    // Confine reads to the handoff output directory.
    const root = path.resolve(handoffDir())
    if (resolved !== root && !resolved.startsWith(root + path.sep)) {
      return { ok: false, error: 'refusing to read outside the handoff directory' }
    }
    try {
      return { ok: true, path: resolved, markdown: fs.readFileSync(resolved, 'utf8') }
    } catch (error) {
      return { ok: false, error: `read failed: ${error?.message ?? String(error)}` }
    }
  }

  /** Report where handoffs are written and which engram stores exist. */
  async info() {
    return {
      ok: true,
      dir: handoffDir(),
      storeDir: engramRoot(),
      stores: storeNames(),
    }
  }

  /**
   * Suggested AGENTS.md practices shown to the user as copy-only guidance.
   * Reads docs/AGENT-LIMITS.md beside this package; never writes AGENTS.md.
   */
  async agentLimits() {
    const file = path.join(path.dirname(fileURLToPath(import.meta.url)), 'docs', 'AGENT-LIMITS.md')
    try {
      return { ok: true, markdown: fs.readFileSync(file, 'utf8') }
    } catch (error) {
      return { ok: false, error: `cannot read ${file}: ${error instanceof Error ? error.message : JSON.stringify(error)}` }
    }
  }

  /**
   * Browse engram entries, newest first.
   * @param request - paging plus an optional substring filter.
   */
  async listMemory(request) {
    const input = request ?? {}
    try {
      const page = await listNodes({
        limit: input.limit,
        offset: input.offset,
        query: input.query,
        dbFile: input.dbFile,
      })
      return page
    } catch (error) {
      return { total: 0, limit: 0, offset: 0, nodes: [], error: `browse failed: ${error?.message ?? String(error)}` }
    }
  }

  /**
   * Update, delete or add one engram entry.
   * @param request - the mutating action plus its target.
   */
  async writeMemory(request) {
    const input = request ?? {}
    const action = input.action
    if (action === 'update') {
      return updateNode({
        id: input.id,
        content: input.content,
        kind: input.kind,
        scope: input.scope,
        room: input.room,
        importance: input.importance,
        dbFile: input.dbFile,
      })
    }
    if (action === 'delete') {
      return deleteNode({ id: input.id, dbFile: input.dbFile })
    }
    if (action === 'add') {
      return addNode({
        content: input.content,
        kind: input.kind,
        scope: input.scope,
        room: input.room,
        importance: input.importance,
        sessionId: input.sessionId,
        dbFile: input.dbFile,
      })
    }
    return { ok: false, error: `unknown action: ${String(action)}` }
  }

  /**
   * Read or change the outbound token guard.
   *
   * The guard itself lives in `src/guard-plugin.js`. When it is not loaded the
   * answer says so instead of reporting limits that nothing enforces.
   * @param request - read, configure or clear.
   */
  async tokenGuard(request) {
    const input = request ?? {}
    const guard = this.ctx.handoffGuard
    if (guard === undefined) {
      return {
        ok: false,
        error: 'the outbound token guard is not loaded — enable the engram-handoff-guard row in this profile',
      }
    }
    if (input.action === 'configure') {
      const limits = guard.setLimits(input.limits ?? {})
      const archive = input.archive !== undefined ? guard.setArchiveConfig(input.archive) : guard.archiveConfig()
      const persisted = await this.persistProfileConfig(limits, archive)
      if (!persisted.ok) {
        return { ok: false, error: persisted.error, limits, archive, ...guard.snapshot() }
      }
      return { ok: true, limits, archive, ...guard.snapshot() }
    }
    if (input.action === 'summarize') {
      const answer = await guard.summarizeBlocked()
      return { ...answer, limits: guard.limits(), archive: guard.archiveConfig(), progress: this.progressFor(typeof input.sessionId === 'string' ? input.sessionId : ''), ...guard.snapshot() }
    }
    if (input.action === 'archiveProgress') {
      return {
        ok: true,
        limits: guard.limits(),
        archive: guard.archiveConfig(),
        progress: this.progressFor(typeof input.sessionId === 'string' ? input.sessionId : ''),
        ...guard.snapshot(),
      }
    }
    if (input.action === 'clear') {
      guard.clearBlock(input.requestId)
      return { ok: true, limits: guard.limits(), archive: guard.archiveConfig(), ...guard.snapshot() }
    }
    return { ok: true, limits: guard.limits(), archive: guard.archiveConfig(), ...guard.snapshot() }
  }

  /**
   * Read or save the checked system-prompt rules.
   * @param request - `{ action: 'read' }` or `{ action: 'save', rules }`.
   */
  async rules(request) {
    const input = request ?? {}
    try {
      if (input.action === 'save') {
        const rules = this.controls.saveRules(input.rules)
        return {
          ok: true,
          rules,
          status: this.rulesController.status(),
          error: this.controls.status().error || undefined,
        }
      }
      return {
        ok: true,
        rules: this.controls.read().rules,
        status: this.rulesController.status(),
        error: this.controls.status().error || undefined,
      }
    } catch (error) {
      return {
        ok: false,
        error: error?.message ?? String(error),
        rules: this.controls.read().rules,
        status: this.rulesController.status(),
      }
    }
  }

  /**
   * Read or save the guard switches and thresholds (loop guard + per-turn step guard).
   * @param request - `{ action: 'read' }` or `{ action: 'configure', settings, stepGuard }`.
   */
  async loopGuard(request) {
    const input = request ?? {}
    try {
      if (input.action === 'configure') {
        const settings = this.controls.saveLoopGuard(input.settings)
        const stepGuard = input.stepGuard === undefined
          ? this.controls.read().stepGuard
          : this.controls.saveStepGuard(input.stepGuard)
        const largeContent = input.largeContent === undefined
          ? this.controls.read().largeContent
          : this.controls.saveLargeContent({ ...this.controls.read().largeContent, ...input.largeContent })
        return {
          ok: true,
          settings,
          stepGuard,
          largeContent,
          status: this.loopGuardController.status(),
          stepStatus: this.stepGuardController.status(),
          error: this.controls.status().error || undefined,
        }
      }
      return {
        ok: true,
        settings: this.controls.read().loopGuard,
        stepGuard: this.controls.read().stepGuard,
        largeContent: this.controls.read().largeContent,
        status: this.loopGuardController.status(),
        stepStatus: this.stepGuardController.status(),
        error: this.controls.status().error || undefined,
      }
    } catch (error) {
      return {
        ok: false,
        error: error?.message ?? String(error),
        settings: this.controls.read().loopGuard,
        stepGuard: this.controls.read().stepGuard,
        largeContent: this.controls.read().largeContent,
        status: this.loopGuardController.status(),
        stepStatus: this.stepGuardController.status(),
      }
    }
  }

  /**
   * Archive / session-search / settings / doctor operations for the new
   * "归档" tab and the agent tools. One Remote method keeps the hand-written
   * typert manifest small.
   * @param request - `{ action, id?, query?, sessionId?, offset?, limit?, force?, settings? }`.
   */
  async reSession(request) {
    const input = request ?? {}
    const arch = this.outputArchiveController
    trace(this.ctx.logger ?? console, 'remote.reSession', { action: input.action ?? null, id: input.id ?? null, query: input.query ?? null })
    try {
      const action = input.action
      if (action === 'list') return arch.list({ sessionId: input.sessionId, limit: input.limit, offset: input.offset })
      if (action === 'get') return arch.get({ id: input.id, offset: input.offset, limit: input.limit })
      if (action === 'search') return arch.search({ query: input.query, limit: input.limit, sessionId: input.sessionId })
      if (action === 'stats') return arch.stats()
      if (action === 'remove') return arch.remove({ id: input.id })
      if (action === 'prune') return arch.prune({
        maxDbBytes: this.controls.read().outputArchive.maxDbBytes,
        retentionDays: this.controls.read().outputArchive.retentionDays,
      })
      if (action === 'searchSessions') return arch.searchSessions({ query: input.query, limit: input.limit, sessionId: input.sessionId })
      if (action === 'indexSessions') return arch.indexSessions({ force: input.force === true })
      if (action === 'doctor') {
        return {
          ok: true,
          doctor: runDoctor({
            outputArchive: this.outputArchiveController,
            recall: this.recallController,
            codeMode: this.codeModeController,
            redirect: this.redirectController,
            protect: this.protectController,
            imageFold: this.imageFoldController,
            rules: this.rulesController,
            controls: this.controls,
            logger: this.ctx.logger ?? console,
          }),
        }
      }
      if (action === 'readSettings') {
        const settings = this.controls.read()
        return {
          ok: true,
          settings: {
            outputArchive: settings.outputArchive,
            codeMode: settings.codeMode,
            protect: settings.protect,
            imageFold: settings.imageFold,
            trace: settings.trace,
          },
          status: {
            archive: this.outputArchiveController.status(),
            recall: this.recallController.status(),
            codeMode: this.codeModeController.status(),
            redirect: this.redirectController.status(),
            protect: this.protectController.status(),
            imageFold: this.imageFoldController.status(),
            rules: this.rulesController.status(),
            loopGuard: this.loopGuardController.status(),
            sessionIndex: this.outputArchiveController.sessionIndexStats(),
            controlsError: this.controls.status().error || undefined,
          },
        }
      }
      if (action === 'configure') {
        const s = input.settings ?? {}
        const current = this.controls.read()
        let outputArchive = current.outputArchive
        if (s.outputArchive !== undefined) outputArchive = this.controls.saveOutputArchive({ ...current.outputArchive, ...s.outputArchive })
        if (s.codeMode !== undefined) this.controls.saveCodeMode({ ...current.codeMode, ...s.codeMode })
        if (s.protect !== undefined) this.controls.saveProtect({ ...current.protect, ...s.protect })
        if (s.imageFold !== undefined) this.controls.saveImageFold({ ...current.imageFold, ...s.imageFold })
        if (s.largeContent !== undefined) this.controls.saveLargeContent({ ...current.largeContent, ...s.largeContent })
        if (s.trace !== undefined) setTraceEnabled(this.controls.saveTrace({ ...current.trace, ...s.trace }).enabled === true)
        if (s.outputArchive !== undefined && (outputArchive.maxDbBytes > 0 || outputArchive.retentionDays > 0)) {
          this.outputArchiveController.prune({ maxDbBytes: outputArchive.maxDbBytes, retentionDays: outputArchive.retentionDays })
        }
        return { ok: true, settings: this.controls.read() }
      }
      return { ok: false, error: `unknown action: ${String(action)}` }
    } catch (error) {
      return { ok: false, error: error?.message ?? String(error) }
    }
  }
}
