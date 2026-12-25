/**
 * Browser half of the Engram Handoff Widget.
 *
 * Three tabs, matching the requirement doc:
 *   Tab 1  Handoff  — pick a session, extract a compact document, preview it.
 *   Tab 2  Settings — outbound token guard limits, live measurements, last block.
 *   Tab 3  Memory   — browse the engram store, retag, edit, delete, add.
 *
 * Two seat registrations cooperate:
 *  - `sidebar.footer.action` draws the entry button. The sidebar column clips
 *    its content, so the button only toggles shared state.
 *  - `shell.overlay` draws the panel itself, in the layout's overlay layer, so
 *    the panel is not clipped by the sidebar column.
 *
 * Every action travels to the Host through the `handoffWidget` Remote; the
 * browser never touches the filesystem or the database.
 */
window.__ModuleLoader__.load({
  id: 'dsh-re-session',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    const T = {
      title: '重铸Session',
      open: '打开重铸Session 面板',
      close: '关闭',
      tabHandoff: 'Handoff',
      tabSettings: '设置',
      tabMemory: '记忆库',
      tabAgentLimits: '建议',
      tabRules: '规则注入',
      tabLoopGuard: '空转守卫',
      tabArchive: '归档',
      rulesHint: '勾选即注入系统提示词；勾选/取消立即生效，文本改动点「保存规则」生效。',
      rulesAdd: '新增规则',
      rulesSave: '保存规则',
      rulesReload: '刷新',
      rulesDelete: '删除',
      rulesSaved: '已保存，下一轮生效。',
      rulesInjected: '当前已注入',
      rulesNotInstalled: ' · 注入器未就绪',
      rulesEmpty: '没有规则。',
      loopGuardHint: '开关默认关闭。命中阈值时硬性拒绝该次工具调用/停止当前活动，并在会话里给出原因，等待用户继续。',
      loopGuardEnable: '启用空转守卫',
      loopGuardSave: '保存设置',
      loopGuardReload: '刷新',
      loopGuardSaved: '已保存。',
      loopGuardThinkingSec: '纯思考超时（秒）',
      loopGuardMaxChars: '单次思考字符上限',
      loopGuardRepeat: '相同调用（相同参数）上限（次）',
      loopGuardTargetRepeat: '同一目标累计上限（次）',
      loopGuardMaxCalls: '每轮工具调用上限',
      loopGuardMaxMinutes: '每轮时长上限（分钟）',
      loopGuardStatus: '守卫状态',
      loopGuardLastTrip: '最近触发',
      loopGuardNone: '尚无触发记录。',
      stepGuardEnable: '启用每轮步数保护',
      stepGuardMaxSteps: '每轮最大步数（含最后的总结步）',
      stepGuardStatus: '步数保护状态',
      largeContentEnable: '启用大内容保护（默认开启；token 守卫启用时自动生效；关闭后不拦截大图片/PDF/长写入）',
      limitsTitle: '建议加入 AGENTS.md 的实践',
      limitsNote: '以下是建议，不是强制约束。本插件只展示，不会修改你的 AGENTS.md；合适的话请自行复制到 AGENTS.md。',
      limitsError: '读取建议失败',
      limitsLoading: '加载中…',
      session: '源会话',
      sessionPlaceholder: '选择会话…',
      limitRounds: '只取最近 N 轮',
      maxDecisions: '决策上限',
      maxFiles: '文件上限',
      includeEngram: '附带 engram 库',
      useSessionFilter: '仅本会话条目',
      generate: '生成 Handoff',
      generating: '正在抽取…',
      archive: '归档并截断',
      archiving: '正在归档…',
      archiveKeep: '保留轮次',
      archiveDone: '归档完成',
      archiveNone: '未超过保留轮次，无需归档。',
      archiveFallbackLocal: '本地摘录后截断',
      archiveFallbackTruncate: '直接截断（不摘要）',
      archiveFallbackHandoff: '生成 Handoff（新会话）',
      archiveSection: '归档设置（自动压缩）',
      archiveEnabled: '超轮次自动归档',
      archiveKeepRounds: '保留最近轮次',
      archiveBatchRounds: '每批轮次数',
      archiveMaxInput: '单批输入 token 上限',
      archiveMaxOutput: '摘要输出 token 上限',
      archiveRetries: '摘要失败重试次数',
      archiveMode: '摘要方式',
      archiveModeLlm: 'LLM 摘要',
      archiveModeLocal: '本地摘录（不调模型）',
      archiveModel: '摘要模型（LLM 时生效）',
      archiveModelDefault: '跟随默认模型',
      archiveModelsError: '读取模型列表失败',
      preview: '预览',
      copy: '复制全文',
      copied: '已复制',
      noSession: '请先选择一个会话。',
      emptyPreview: '生成后在此预览。',
      note: '由机械规则从会话日志与 engram 库抽取，不含原始对话全文；细节可按路径回查。',
      errorPrefix: '出错',
      chars: '字符',
      events: '事件',
      users: '用户消息',
      tools: '工具调用',
      files: '文件',
      errors: '报错',
      decisions: '决策',
      pending: '待办',
      engramNodes: 'engram 条目',
      // Tab 2
      guardTitle: '出站 Token 守卫',
      guardEnabled: '启用单请求 Token 检查',
      guardSub: '同时监控工具循环内的子请求',
      guardSoft: '软告警阈值（黄区）',
      guardHard: '硬阻断阈值（红区）',
      guardFuse: '熔断阈值（逃生线）',
      guardSave: '保存阈值',
      guardSaved: '已保存',
      guardRead: '刷新',
      guardUnavailable: '守卫未加载',
      guardSessions: '最近测量',
      guardAlerts: '告警记录',
      guardBlock: '待处理阻断',
      guardNoBlock: '当前没有待处理的阻断。',
      guardClear: '清除',
      guardSummarize: '压缩该会话历史',
      guardSummarizing: '正在压缩…',
      guardSummDone: '压缩完成，可以重新发送。',
      guardHint: '压缩需要该会话当前没有正在运行的任务；若按钮无效，先等这一轮结束。',
      guardTokens: 'input tokens',
      guardHonesty: '本插件不修改出站报文。超限时阻断该轮，并提供两条真实可用的出路：压缩历史，或用 handoff 开新会话。',
      // Tab 3
      memSearch: '搜索内容',
      memRefresh: '刷新',
      memAdd: '新增条目',
      memNewContent: '内容',
      memNewKind: '类型',
      memSave: '保存',
      memCancel: '取消',
      memEdit: '编辑',
      memDelete: '删除',
      memConfirmDelete: '确认删除？此操作不可撤销。',
      memEmpty: '没有匹配的条目。',
      memTotal: '共',
      memKind: 'kind',
      memImportance: '权重',
      memSource: '来源会话',
      memStore: '库',
      memPrev: '上一页',
      memNext: '下一页',
    }

    // Shared open-state across the two slot seats.
    const openState = { value: false, listeners: new Set() }
    function setOpen(next) {
      openState.value = next
      for (const fn of openState.listeners) fn(next)
    }
    function useOpen() {
      const [open, set] = React.useState(openState.value)
      React.useEffect(() => {
        openState.listeners.add(set)
        return () => openState.listeners.delete(set)
      }, [])
      return open
    }

    const rowStyle = { display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }
    const buttonStyle = {
      padding: '5px 11px', cursor: 'pointer', fontSize: '12px',
      border: '1px solid var(--dsw-alias-border-l2, #ccc)',
      borderRadius: '6px',
      background: 'var(--dsw-alias-bg-overlay, #f5f5f5)',
      color: 'var(--dsw-alias-label-primary, #1a1a1a)',
    }
    const inputStyle = {
      padding: '4px 7px', fontSize: '12px',
      border: '1px solid var(--dsw-alias-border-l2, #ccc)',
      borderRadius: '5px', background: 'var(--dsw-alias-bg-layer-2, #fff)', color: 'var(--dsw-alias-label-primary, #1a1a1a)',
    }
    const scrimStyle = {
      position: 'fixed', inset: 0, zIndex: 2000,
      background: 'rgba(0,0,0,0.45)',
      display: 'flex', alignItems: 'center', justifyContent: 'center',
      padding: '24px',
    }
    const panelStyle = {
      width: 'min(1100px, 100%)', height: 'min(88vh, 900px)',
      display: 'flex', flexDirection: 'column',
      background: 'var(--dsw-alias-bg-layer-2, #fff)',
      color: 'var(--dsw-alias-label-primary, #1a1a1a)',
      border: '1px solid var(--dsw-alias-border-l2, #d0d0d0)',
      borderRadius: '12px',
      boxShadow: '0 24px 64px rgba(0,0,0,0.28)',
      overflow: 'hidden',
    }
    const preStyle = {
      flex: 1, overflow: 'auto', margin: 0, padding: '12px',
      fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
      fontSize: '12px', lineHeight: 1.55, whiteSpace: 'pre-wrap', wordBreak: 'break-word',
      background: 'var(--dsw-alias-bg-overlay, #f7f7f7)',
      border: '1px solid var(--dsw-alias-border-l2, #ddd)',
      borderRadius: '8px',
    }
    const tabStyle = (active) => ({
      ...buttonStyle,
      borderBottomLeftRadius: 0, borderBottomRightRadius: 0,
      borderBottom: active ? '2px solid var(--dsw-static-deepseek-500, #3b82f6)' : '1px solid transparent',
      background: active ? 'var(--dsw-alias-bg-overlay, #f0f0f0)' : 'transparent',
      fontWeight: active ? 600 : 400,
    })
    const hintStyle = { fontSize: '12px', opacity: 0.72, lineHeight: 1.5 }

    function bytes(n) {
      if (n > 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`
      if (n > 1024) return `${(n / 1024).toFixed(0)} KB`
      return `${n} B`
    }

    // The left sidebar names a session by its title; the dropdown must match.
    // The short id stays so two sessions sharing a title (or a blank one) stay
    // distinguishable. No title ⟶ fall back to the old id · size · workspace.
    function sessionLabel(s) {
      const shortId = s.id.replace(/^session-/, '').slice(0, 8)
      const title = typeof s.title === 'string' ? s.title.trim() : ''
      if (title) return `${title} (${shortId})`
      return `${shortId} · ${bytes(s.bytes)} · ${s.workspace}`
    }

    // Remote namespace methods return `{ ok, value }` / `{ ok:false, error }`;
    // Host methods themselves also use ok/value payloads, so unwrap only the
    // gateway's outer envelope.
    function unwrapRemote(result) {
      if (result && typeof result === 'object' && result.ok === false && !('value' in result)) {
        const err = result.error
        throw new Error(err?.message ?? (typeof err === 'string' ? err : JSON.stringify(err)))
      }
      if (result && typeof result === 'object' && result.ok === true && 'value' in result) return result.value
      return result
    }

    // Custom Remote namespaces are not auto-mounted by dsh-api-remotes; the
    // client half must declare the same endpoints the Host exposes.
    const HANDOFF_REMOTE_DESCRIPTORS = [
      ['listSessions', ['limit']],
      ['generate', ['request']],
      ['read', ['filePath']],
      ['info', []],
      ['agentLimits', []],
      ['listMemory', ['request']],
      ['writeMemory', ['request']],
      ['tokenGuard', ['request']],
      ['archive', ['request']],
      ['rules', ['request']],
      ['loopGuard', ['request']],
      ['reSession', ['request']],
    ].map(([method, params]) => ({
      id: `dsh-re-session#handoffWidget/${method}`,
      service: 'handoffWidget',
      namespace: 'handoffWidget',
      method,
      invocation: { kind: 'direct' },
      parameters: params.map((name) => {
        const codec = {
          mode: 'strict',
          typeSymbol: `dsh-re-session#handoffWidget/${method}:${name}`,
          create: () => ({}),
        }
        return { name, wire: name, source: 'json', codec, strictCodec: codec }
      }),
      result: { mode: 'strict', typeSymbol: `dsh-re-session#handoffWidget/${method}:result`, create: (value) => value },
    }))

    function when(ms) {
      if (!Number.isFinite(ms)) return ''
      try { return new Date(ms).toLocaleString() } catch { return String(ms) }
    }

    function FooterButton() {
      const open = useOpen()
      return h('button', {
        type: 'button',
        style: { ...buttonStyle, width: '100%', textAlign: 'left' },
        title: T.open,
        'aria-expanded': open,
        onClick: () => setOpen(!open),
      }, '⚡ ' + T.title)
    }

    function TabHandoff({ remote }) {
      const [sessions, setSessions] = React.useState([])
      const [sessionId, setSessionId] = React.useState('')
      const [limitRounds, setLimitRounds] = React.useState(30)
      const [maxDecisions, setMaxDecisions] = React.useState(60)
      const [maxFiles, setMaxFiles] = React.useState(100)
      const [includeEngram, setIncludeEngram] = React.useState(true)
      const [useSessionFilter, setUseSessionFilter] = React.useState(true)
      const [busy, setBusy] = React.useState(false)
      const [error, setError] = React.useState('')
      const [result, setResult] = React.useState(null)
      const [markdown, setMarkdown] = React.useState('')
      const [copied, setCopied] = React.useState(false)
      const [archiveBusy, setArchiveBusy] = React.useState(false)
      const [archiveMsg, setArchiveMsg] = React.useState('')
      const [archiveProgress, setArchiveProgress] = React.useState(null)
      const [archiveChoices, setArchiveChoices] = React.useState([])

      React.useEffect(() => {
        if (!remote) return
        let alive = true
        remote.listSessions(300).then((raw) => {
          const list = unwrapRemote(raw)
          if (alive) setSessions(Array.isArray(list) ? list : [])
        }).catch((e) => {
          if (alive) setError(`${T.errorPrefix}: ${e?.message ?? String(e)}`)
        })
        return () => { alive = false }
      }, [remote])

      // Refresh the selected session's live progress whenever it is picked
      // (or when the Host restarted and the in-memory record is gone), and keep
      // polling only while a background archive for it is still running.
      React.useEffect(() => {
        if (!remote || !sessionId) return undefined
        let alive = true
        let timer
        let stopped = false
        setArchiveProgress(null)
        const stop = () => { stopped = true; if (timer !== undefined) { clearInterval(timer); timer = undefined } }
        const poll = async () => {
          if (stopped) return
          try {
            const p = unwrapRemote(await remote.tokenGuard({ action: 'archiveProgress', sessionId }))
            if (!alive) return
            if (p?.progress) {
              setArchiveProgress(p.progress)
              if (p.progress.finished) stop()
            } else {
              setArchiveProgress((prev) => (prev && !prev.finished ? prev : null))
              stop()
            }
          } catch { /* progress is optional; the archive call owns the outcome */ }
        }
        void poll().then(() => {
          if (alive && !stopped && timer === undefined) timer = setInterval(() => { void poll() }, 1500)
        })
        return () => { alive = false; stop() }
      }, [remote, sessionId])

      const run = async () => {
        if (!sessionId) { setError(T.noSession); return }
        setBusy(true); setError(''); setMarkdown(''); setResult(null); setCopied(false)
        try {
          const answer = unwrapRemote(await remote.generate({
            sessionId,
            limitRounds: Number(limitRounds) || 0,
            maxDecisions: Number(maxDecisions) || 0,
            maxFiles: Number(maxFiles) || 0,
            includeEngram,
            useSessionFilter,
          }))
          setResult(answer)
          if (answer?.ok) {
            const back = unwrapRemote(await remote.read(answer.path))
            if (back?.ok) setMarkdown(back.markdown)
            else setError(`${T.errorPrefix}: ${back?.error ?? 'read failed'}`)
          } else {
            setError(`${T.errorPrefix}: ${answer?.error ?? 'generate failed'}`)
          }
        } catch (e) {
          setError(`${T.errorPrefix}: ${e?.message ?? String(e)}`)
        } finally {
          setBusy(false)
        }
      }

      const archive = async (summaryMode) => {
        if (!sessionId) { setError(T.noSession); return }
        const targetId = sessionId
        // Another archive for this session is already running (manual or auto):
        // do not clobber its progress with a fresh "starting" record.
        try {
          const live = unwrapRemote(await remote.tokenGuard({ action: 'archiveProgress', sessionId: targetId }))
          if (live?.progress && !live.progress.finished) {
            setArchiveProgress(live.progress)
            setError(`${T.errorPrefix}: archive already in progress for this session; wait for it to finish`)
            return
          }
        } catch { /* fall through; the archive call re-checks the lock */ }
        setArchiveBusy(true); setError(''); setArchiveMsg('')
        setArchiveProgress({ phase: 'starting', done: 0, total: 0, message: '开始归档…' })
        const timer = setInterval(async () => {
          try {
            const p = unwrapRemote(await remote.tokenGuard({ action: 'archiveProgress', sessionId: targetId }))
            if (p?.progress) setArchiveProgress(p.progress)
          } catch { /* polling is best-effort; the archive call owns the outcome */ }
        }, 1500)
        try {
          const answer = unwrapRemote(await remote.archive({
            sessionId: targetId,
            ...(summaryMode ? { summaryMode } : {}),
          }))
          if (answer?.ok) {
            setArchiveChoices([])
            setArchiveProgress((prev) => ({
              phase: 'done',
              done: answer.archivedTurns?.length ?? prev?.done ?? 0,
              total: answer.archived ? (answer.archivedTurns?.length ?? prev?.total ?? 0) : (prev?.total ?? 0),
              message: answer.archived ? '归档完成' : (answer.reason === 'within-round-threshold' ? T.archiveNone : '未归档'),
              startedAt: prev?.startedAt ?? Date.now(),
              updatedAt: Date.now(),
              finished: true,
            }))
            setArchiveMsg(answer.archived
              ? `${T.archiveDone}: ${answer.archivedTurns?.length ?? 0} → ${answer.handoffFile ?? 'engram'}`
              : (answer.reason === 'within-round-threshold' ? T.archiveNone : (answer.reason ?? '')))
          } else if (answer?.code === 'ARCHIVE_IN_PROGRESS') {
            // Another archive for this session is already running. Keep whatever
            // progress is shown (or read the live one) instead of replacing it
            // with a finished error: the run is still in flight.
            try {
              const p = unwrapRemote(await remote.tokenGuard({ action: 'archiveProgress', sessionId: targetId }))
              if (p?.progress) setArchiveProgress(p.progress)
            } catch { /* the error message below still reports the conflict */ }
            setArchiveMsg(answer?.error ?? '该会话已有归档进行中，请等待完成。')
            setError(`${T.errorPrefix}: ${answer?.error ?? 'archive already in progress'}`)
          } else {
            setArchiveProgress((prev) => ({
              phase: 'error', done: prev?.done ?? 0, total: prev?.total ?? 0,
              message: answer?.error ?? '归档失败', startedAt: prev?.startedAt ?? Date.now(),
              updatedAt: Date.now(), finished: true,
            }))
            setArchiveChoices(Array.isArray(answer?.options) ? answer.options : [])
            setError(`${T.errorPrefix}: ${answer?.code ? `[${answer.code}] ` : ''}${answer?.error ?? 'archive failed'}`)
          }
        } catch (e) {
          setArchiveProgress(null)
          setArchiveChoices([])
          setError(`${T.errorPrefix}: ${e?.message ?? String(e)}`)
        } finally {
          clearInterval(timer)
          setArchiveBusy(false)
        }
      }

      const copy = async () => {
        try {
          await navigator.clipboard.writeText(markdown)
          setCopied(true)
          setTimeout(() => setCopied(false), 1600)
        } catch (e) {
          setError(`${T.errorPrefix}: ${e?.message ?? String(e)}`)
        }
      }

      const num = (label, value, onChange, width) => h('label', { style: { ...rowStyle, gap: '5px' } },
        h('span', null, label),
        h('input', {
          type: 'number', min: 0, value, style: { ...inputStyle, width: width ?? '74px' },
          onChange: (e) => onChange(e.target.value),
        }))

      if (!remote) {
        return h('div', { style: { padding: '16px', ...hintStyle } },
          'Remote 命名空间 handoffWidget 未注册，插件 Host 侧没有激活。')
      }

      const stats = result?.stats ?? {}

      return h('div', { style: { flex: 1, display: 'flex', flexDirection: 'column', minHeight: 0 } },
        h('div', {
          style: {
            padding: '12px 16px', ...rowStyle,
            borderBottom: '1px solid var(--dsw-alias-border-l2, #eee)',
          },
        },
        h('label', { style: { ...rowStyle, gap: '5px' } },
          h('span', null, T.session),
          h('select', {
            value: sessionId, style: { ...inputStyle, maxWidth: '420px' },
            onChange: (e) => setSessionId(e.target.value),
          },
          h('option', { value: '' }, T.sessionPlaceholder),
          sessions.map((s) => h('option', { key: s.id, value: s.id },
            sessionLabel(s))))),
        num(T.limitRounds, limitRounds, setLimitRounds),
        num(T.maxDecisions, maxDecisions, setMaxDecisions),
        num(T.maxFiles, maxFiles, setMaxFiles),
        h('label', { style: { ...rowStyle, gap: '4px' } },
          h('input', {
            type: 'checkbox', checked: includeEngram,
            onChange: (e) => setIncludeEngram(e.target.checked),
          }),
          h('span', null, T.includeEngram)),
        h('label', { style: { ...rowStyle, gap: '4px', opacity: includeEngram ? 1 : 0.5 } },
          h('input', {
            type: 'checkbox', checked: useSessionFilter, disabled: !includeEngram,
            onChange: (e) => setUseSessionFilter(e.target.checked),
          }),
          h('span', null, T.useSessionFilter)),
        h('button', {
          type: 'button', style: buttonStyle, disabled: busy || !sessionId || !remote,
          onClick: () => void run(),
        }, busy ? T.generating : T.generate),
        h('button', {
          type: 'button', style: buttonStyle,
          disabled: archiveBusy || (archiveProgress && !archiveProgress.finished) || !sessionId || !remote,
          onClick: () => void archive(),
        }, (archiveBusy || (archiveProgress && !archiveProgress.finished)) ? T.archiving : T.archive),
        archiveMsg ? h('span', { style: { fontSize: '12px', opacity: 0.8 } }, archiveMsg) : null),

        archiveBusy || archiveProgress ? h('div', {
          style: {
            padding: '10px 16px', borderBottom: '1px solid var(--dsw-alias-border-l2, #eee)',
            fontSize: '12px', background: 'var(--dsw-alias-bg-layer-2, #fff8)',
          },
        },
        h('div', { style: { ...rowStyle, justifyContent: 'space-between' } },
          h('strong', null, '归档进度'),
          archiveProgress ? h('span', null,
            archiveProgress.total > 0
              ? `${archiveProgress.done}/${archiveProgress.total} 轮${archiveProgress.finished ? (archiveProgress.phase === 'error' ? ' · 失败' : archiveProgress.phase === 'done' ? ' · 已完成' : '') : ''}`
              : (archiveProgress.finished
                ? (archiveProgress.phase === 'done' ? '无需归档' : archiveProgress.phase === 'error' ? '失败' : archiveProgress.phase === 'cancelled' ? '已取消' : '已结束')
                : '处理中…'))
            : h('span', null, '处理中…')),
        h('div', {
          style: {
            marginTop: '6px', height: '6px', borderRadius: '3px',
            background: 'var(--dsw-alias-bg-layer-3, #eee)', overflow: 'hidden',
          },
        }, h('div', {
          style: {
            height: '100%', borderRadius: '3px',
            background: 'var(--dsw-alias-label-primary, #2563eb)',
            width: archiveProgress && archiveProgress.total > 0
              ? `${Math.min(100, Math.round((archiveProgress.done / archiveProgress.total) * 100))}%`
              : '100%',
            opacity: archiveProgress && archiveProgress.total > 0 ? 1 : 0.4,
          },
        })),
        h('div', { style: { marginTop: '6px', opacity: 0.8 } },
          archiveProgress?.message ?? '归档中…')) : null,

        error ? h('div', {
          style: { padding: '8px 16px', color: '#b91c1c', fontSize: '12px' },
        },
        h('div', null, error),
        archiveChoices.length ? h('div', { style: { ...rowStyle, marginTop: '6px' } },
          archiveChoices.includes('local-excerpt-then-truncate')
            ? h('button', { type: 'button', style: buttonStyle, disabled: archiveBusy || (archiveProgress && !archiveProgress.finished), onClick: () => void archive('local') }, T.archiveFallbackLocal)
            : null,
          archiveChoices.includes('truncate-without-summary')
            ? h('button', { type: 'button', style: buttonStyle, disabled: archiveBusy || (archiveProgress && !archiveProgress.finished), onClick: () => void archive('truncate') }, T.archiveFallbackTruncate)
            : null,
          archiveChoices.includes('new-session-handoff')
            ? h('button', { type: 'button', style: buttonStyle, disabled: busy, onClick: () => void run() }, T.archiveFallbackHandoff)
            : null) : null) : null,

        result?.ok ? h('div', {
          style: {
            padding: '6px 16px', fontSize: '12px', opacity: 0.82,
            display: 'flex', gap: '14px', flexWrap: 'wrap',
          },
        },
        h('span', null, `${T.events} ${stats.events}`),
        h('span', null, `${T.users} ${stats.users}`),
        h('span', null, `${T.tools} ${stats.tools}`),
        h('span', null, `${T.files} ${stats.files}`),
        h('span', null, `${T.errors} ${stats.errors}`),
        h('span', null, `${T.decisions} ${stats.decisions}`),
        h('span', null, `${T.pending} ${stats.pending}`),
        typeof stats.engramNodes === 'number' ? h('span', null, `${T.engramNodes} ${stats.engramNodes}`) : null,
        h('span', { style: { opacity: 0.7 } }, `${stats.chars} ${T.chars}`))
          : null,

        h('div', { style: { padding: '8px 16px 0', ...hintStyle } }, T.note),

        h('div', {
          style: { flex: 1, display: 'flex', flexDirection: 'column', padding: '8px 16px 16px', minHeight: 0 },
        },
        h('div', { style: { ...rowStyle, justifyContent: 'space-between', paddingBottom: '6px' } },
          h('strong', { style: { fontSize: '13px' } },
            result?.ok ? `${T.preview} · ${result.chars} ${T.chars}` : T.preview),
          h('button', {
            type: 'button', style: buttonStyle, disabled: !markdown,
            onClick: () => void copy(),
          }, copied ? T.copied : T.copy)),
        markdown
          ? h('pre', { style: preStyle }, markdown)
          : h('div', { style: { ...preStyle, opacity: 0.6 } }, T.emptyPreview)))
    }

    function TabSettings({ remote, sessionRemote }) {
      const [limits, setLimits] = React.useState(null)
      const [archive, setArchive] = React.useState(null)
      const [models, setModels] = React.useState([])
      const [modelsError, setModelsError] = React.useState('')
      const [snap, setSnap] = React.useState(null)
      const [error, setError] = React.useState('')
      const [saved, setSaved] = React.useState(false)
      const [summ, setSumm] = React.useState('')
      const [busy, setBusy] = React.useState(false)

      const read = React.useCallback(async () => {
        if (!remote) return
        try {
          const answer = unwrapRemote(await remote.tokenGuard({ action: 'read' }))
          if (answer?.ok) {
            setLimits(answer.limits)
            if (answer.archive) setArchive(answer.archive)
            setSnap({ sessions: answer.sessions ?? [], alerts: answer.alerts ?? [], lastBlock: answer.lastBlock ?? null })
            setError('')
          } else {
            setError(answer?.error ?? 'guard unavailable')
          }
        } catch (e) {
          setError(`${T.errorPrefix}: ${e?.message ?? String(e)}`)
        }
      }, [remote])

      React.useEffect(() => { void read() }, [read])

      React.useEffect(() => {
        if (!sessionRemote?.modelCatalog) return undefined
        let alive = true
        sessionRemote.modelCatalog().then((response) => {
          if (!alive) return
          if (!response?.ok) throw new Error(response?.error?.message ?? 'modelCatalog failed')
          const list = []
          for (const group of response.value?.groups ?? []) {
            for (const model of group.models ?? []) {
              list.push({ provider: group.id, providerName: group.name ?? group.id, model: model.id, name: model.name ?? model.id })
            }
          }
          setModels(list)
          setModelsError('')
        }).catch((error) => {
          if (alive) { setModels([]); setModelsError(error?.message ?? String(error)) }
        })
        return () => { alive = false }
      }, [sessionRemote])

      const save = async () => {
        if (!remote || !limits) return
        setBusy(true); setSaved(false)
        try {
          const answer = unwrapRemote(await remote.tokenGuard({ action: 'configure', limits, ...(archive ? { archive } : {}) }))
          if (answer?.ok) {
            setLimits(answer.limits)
            if (answer.archive) setArchive(answer.archive)
            setSaved(true)
            setTimeout(() => setSaved(false), 1600)
          } else setError(answer?.error ?? 'save failed')
        } catch (e) {
          setError(`${T.errorPrefix}: ${e?.message ?? String(e)}`)
        } finally { setBusy(false) }
      }

      const clear = async () => {
        if (!remote) return
        try {
          unwrapRemote(await remote.tokenGuard({ action: 'clear' }))
          await read()
        } catch (e) { setError(`${T.errorPrefix}: ${e?.message ?? String(e)}`) }
      }

      const summarize = async () => {
        if (!remote) return
        setBusy(true); setSumm('')
        try {
          const answer = unwrapRemote(await remote.tokenGuard({ action: 'summarize' }))
          if (answer?.ok) {
            setSumm(T.guardSummDone)
            await read()
          } else {
            setError(answer?.error ?? 'compaction failed')
          }
        } catch (e) {
          setError(`${T.errorPrefix}: ${e?.message ?? String(e)}`)
        } finally { setBusy(false) }
      }

      if (!remote) {
        return h('div', { style: { padding: '16px', ...hintStyle } },
          'Remote 命名空间 handoffWidget 未注册，插件 Host 侧没有激活。')
      }
      if (error && !limits) {
        return h('div', { style: { padding: '16px', color: '#b91c1c', fontSize: '12px' } },
          `${T.guardUnavailable}: ${error}`)
      }
      if (!limits) return h('div', { style: { padding: '16px', ...hintStyle } }, '…')

      const field = (label, key, step) => h('label', { style: { ...rowStyle, gap: '6px' } },
        h('span', { style: { minWidth: '168px' } }, label),
        h('input', {
          type: 'number', min: 0, step: step ?? 1000, value: limits[key],
          style: { ...inputStyle, width: '110px' },
          onChange: (e) => setLimits({ ...limits, [key]: Number(e.target.value) }),
        }))

      const archiveField = (label, key, step) => h('label', { style: { ...rowStyle, gap: '6px' } },
        h('span', { style: { minWidth: '168px' } }, label),
        h('input', {
          type: 'number', min: 0, step: step ?? 1, value: archive?.[key] ?? 0,
          style: { ...inputStyle, width: '110px' },
          onChange: (e) => setArchive({ ...archive, [key]: Number(e.target.value) }),
        }))

      const modelOptions = []
      if (archive) {
        for (const item of models) {
          modelOptions.push({ value: JSON.stringify([item.provider, item.model]), label: `${item.providerName} / ${item.name}` })
        }
        if (archive.summaryProvider && archive.summaryModel) {
          const current = JSON.stringify([archive.summaryProvider, archive.summaryModel])
          if (!modelOptions.some(option => option.value === current)) {
            modelOptions.unshift({ value: current, label: `${archive.summaryProvider} / ${archive.summaryModel}（当前）` })
          }
        }
      }
      const modelValue = archive?.summaryProvider && archive?.summaryModel
        ? JSON.stringify([archive.summaryProvider, archive.summaryModel])
        : ''

      return h('div', { style: { flex: 1, overflow: 'auto', padding: '14px 16px', display: 'flex', flexDirection: 'column', gap: '12px' } },
        h('div', { style: rowStyle },
          h('strong', { style: { fontSize: '14px' } }, T.guardTitle),
          h('button', { type: 'button', style: buttonStyle, onClick: () => void read() }, T.guardRead)),

        h('div', { style: hintStyle }, T.guardHonesty),

        h('label', { style: { ...rowStyle, gap: '6px' } },
          h('input', {
            type: 'checkbox', checked: limits.enabled,
            onChange: (e) => setLimits({ ...limits, enabled: e.target.checked }),
          }),
          h('span', null, T.guardEnabled)),
        h('label', { style: { ...rowStyle, gap: '6px' } },
          h('input', {
            type: 'checkbox', checked: limits.monitorSubRequests,
            onChange: (e) => setLimits({ ...limits, monitorSubRequests: e.target.checked }),
          }),
          h('span', null, T.guardSub)),

        field(T.guardSoft, 'soft'),
        field(T.guardHard, 'hard'),
        field(T.guardFuse, 'fuse'),

        archive ? h('div', {
          style: { borderTop: '1px solid var(--dsw-alias-border-l2, #e2e2e2)', paddingTop: '10px', display: 'flex', flexDirection: 'column', gap: '10px' },
        },
          h('strong', { style: { fontSize: '13px' } }, T.archiveSection),
          h('label', { style: { ...rowStyle, gap: '6px' } },
            h('input', {
              type: 'checkbox', checked: archive.enabled,
              onChange: (e) => setArchive({ ...archive, enabled: e.target.checked }),
            }),
            h('span', null, T.archiveEnabled)),
          archiveField(T.archiveKeepRounds, 'keepRecentRounds'),
          archiveField(T.archiveBatchRounds, 'summaryBatchRounds'),
          archiveField(T.archiveMaxInput, 'summaryMaxInputTokens', 500),
          archiveField(T.archiveMaxOutput, 'summaryMaxOutputTokens', 100),
          archiveField(T.archiveRetries, 'summaryRetries'),
          h('label', { style: { ...rowStyle, gap: '6px' } },
            h('span', { style: { minWidth: '168px' } }, T.archiveMode),
            h('select', {
              value: archive.summaryMode,
              style: { ...inputStyle, width: '260px' },
              onChange: (e) => setArchive({ ...archive, summaryMode: e.target.value }),
            },
            h('option', { value: 'llm' }, T.archiveModeLlm),
            h('option', { value: 'local' }, T.archiveModeLocal))),
          archive.summaryMode === 'llm' ? h('label', { style: { ...rowStyle, gap: '6px' } },
            h('span', { style: { minWidth: '168px' } }, T.archiveModel),
            h('select', {
              value: modelValue,
              style: { ...inputStyle, width: '420px' },
              onChange: (e) => {
                const value = e.target.value
                if (!value) { setArchive({ ...archive, summaryProvider: '', summaryModel: '' }); return }
                try {
                  const [provider, model] = JSON.parse(value)
                  setArchive({ ...archive, summaryProvider: provider, summaryModel: model })
                } catch { /* malformed option value */ }
              },
            },
            h('option', { value: '' }, T.archiveModelDefault),
            ...modelOptions.map(option => h('option', { key: option.value, value: option.value }, option.label))),
            modelsError ? h('span', { style: { fontSize: '12px', color: '#b91c1c' } }, `${T.archiveModelsError}: ${modelsError}`) : null) : null) : null,

        h('div', { style: rowStyle },
          h('button', { type: 'button', style: buttonStyle, disabled: busy, onClick: () => void save() },
            busy ? '…' : T.guardSave),
          saved ? h('span', { style: { color: '#15803d', fontSize: '12px' } }, T.guardSaved) : null,
          error && limits ? h('span', { style: { color: '#b91c1c', fontSize: '12px' } }, error) : null),

        snap?.lastBlock ? h('div', {
          style: {
            padding: '10px', borderRadius: '8px',
            border: '1px solid #f0a6a6', background: 'rgba(240,166,166,0.12)', fontSize: '12px',
          },
        },
        h('div', { style: { fontWeight: 600, marginBottom: '4px' } }, T.guardBlock),
        h('div', null, `session ${snap.lastBlock.sessionId} · ${snap.lastBlock.tokens} ${T.guardTokens} ≥ ${snap.lastBlock.limit} (${snap.lastBlock.zone})`),
        h('div', { style: { opacity: 0.75, marginTop: '4px' } }, when(snap.lastBlock.at)),
        h('div', { style: { ...rowStyle, marginTop: '6px' } },
          h('button', { type: 'button', style: buttonStyle, disabled: busy, onClick: () => void summarize() },
            busy ? T.guardSummarizing : T.guardSummarize),
          h('button', { type: 'button', style: buttonStyle, disabled: busy, onClick: () => void clear() }, T.guardClear)),
        summ ? h('div', { style: { color: '#15803d', marginTop: '4px' } }, summ) : null,
        h('div', { style: { ...hintStyle, marginTop: '4px' } }, T.guardHint))
          : h('div', { style: hintStyle }, T.guardNoBlock),

        h('div', null,
          h('strong', { style: { fontSize: '13px' } }, T.guardSessions),
          (snap?.sessions ?? []).length === 0
            ? h('div', { style: hintStyle }, '—')
            : h('div', { style: { display: 'flex', flexDirection: 'column', gap: '3px', marginTop: '5px' } },
              snap.sessions.slice(0, 12).map((s, i) => h('div', {
                key: i, style: { fontSize: '12px', display: 'flex', gap: '10px' },
              },
              h('span', { style: { opacity: 0.7 } }, when(s.at)),
              h('span', null, s.sessionId.slice(0, 12)),
              h('span', null, `${s.tokens} ${T.guardTokens}`),
              h('span', { style: { color: s.zone === 'green' ? '#15803d' : s.zone === 'soft' ? '#b45309' : '#b91c1c' } }, s.zone))))))
    }

    function TabMemory({ remote }) {
      const [page, setPage] = React.useState({ total: 0, nodes: [] })
      const [query, setQuery] = React.useState('')
      const [offset, setOffset] = React.useState(0)
      const [error, setError] = React.useState('')
      const [busy, setBusy] = React.useState(false)
      const [editing, setEditing] = React.useState(null)
      const [draft, setDraft] = React.useState({ content: '', kind: '', importance: 0.5 })
      const [adding, setAdding] = React.useState(false)
      const PAGE = 20

      const load = React.useCallback(async (nextOffset) => {
        if (!remote) return
        setBusy(true)
        try {
          const answer = unwrapRemote(await remote.listMemory({ limit: PAGE, offset: nextOffset, query }))
          setPage({ total: answer?.total ?? 0, nodes: answer?.nodes ?? [] })
          setOffset(nextOffset)
          setError('')
        } catch (e) {
          setError(`${T.errorPrefix}: ${e?.message ?? String(e)}`)
        } finally { setBusy(false) }
      }, [remote, query])

      React.useEffect(() => { void load(0) }, [load])

      const mutate = async (request) => {
        setBusy(true)
        try {
          const answer = unwrapRemote(await remote.writeMemory(request))
          if (!answer?.ok) setError(answer?.error ?? 'write failed')
          else { setError(''); setEditing(null); setAdding(false); await load(offset) }
          return answer
        } catch (e) {
          setError(`${T.errorPrefix}: ${e?.message ?? String(e)}`)
          return { ok: false }
        } finally { setBusy(false) }
      }

      if (!remote) {
        return h('div', { style: { padding: '16px', ...hintStyle } },
          'Remote 命名空间 handoffWidget 未注册，插件 Host 侧没有激活。')
      }

      return h('div', { style: { flex: 1, overflow: 'auto', padding: '14px 16px', display: 'flex', flexDirection: 'column', gap: '10px' } },
        h('div', { style: rowStyle },
          h('span', null, T.memSearch),
          h('input', {
            type: 'text', value: query, style: { ...inputStyle, width: '220px' },
            onChange: (e) => setQuery(e.target.value),
            onKeyDown: (e) => { if (e.key === 'Enter') void load(0) },
          }),
          h('button', { type: 'button', style: buttonStyle, disabled: busy, onClick: () => void load(0) }, T.memRefresh),
          h('button', { type: 'button', style: buttonStyle, onClick: () => { setAdding(!adding); setEditing(null) } }, T.memAdd),
          h('span', { style: hintStyle }, `${T.memTotal} ${page.total}`)),

        error ? h('div', { style: { color: '#b91c1c', fontSize: '12px' } }, error) : null,

        adding ? h('div', {
          style: { padding: '10px', border: '1px solid var(--dsw-alias-border-l2, #ddd)', borderRadius: '8px', display: 'flex', flexDirection: 'column', gap: '6px' },
        },
        h('textarea', {
          value: draft.content, rows: 3,
          style: { ...inputStyle, resize: 'vertical', fontFamily: 'inherit' },
          placeholder: T.memNewContent,
          onChange: (e) => setDraft({ ...draft, content: e.target.value }),
        }),
        h('div', { style: rowStyle },
          h('span', null, T.memNewKind),
          h('input', {
            type: 'text', value: draft.kind, style: { ...inputStyle, width: '110px' },
            onChange: (e) => setDraft({ ...draft, kind: e.target.value }),
          }),
          h('button', {
            type: 'button', style: buttonStyle, disabled: busy || !draft.content.trim(),
            onClick: () => void mutate({ action: 'add', content: draft.content, kind: draft.kind || undefined, importance: draft.importance }),
          }, T.memSave),
          h('button', { type: 'button', style: buttonStyle, onClick: () => setAdding(false) }, T.memCancel)))
          : null,

        page.nodes.length === 0
          ? h('div', { style: hintStyle }, T.memEmpty)
          : h('div', { style: { display: 'flex', flexDirection: 'column', gap: '8px' } },
            page.nodes.map((node) => h('div', {
              key: node.id,
              style: {
                border: '1px solid var(--dsw-alias-border-l2, #e2e2e2)',
                borderRadius: '8px', padding: '9px 11px',
                display: 'flex', flexDirection: 'column', gap: '5px',
              },
            },
            h('div', { style: { ...rowStyle, justifyContent: 'space-between' } },
              h('span', { style: { fontSize: '11px', opacity: 0.66 } },
                [node.kind, node.store, node.room, node.createdAt ? when(node.createdAt) : null]
                  .filter(Boolean).join(' · ')),
              h('span', { style: rowStyle },
                h('button', {
                  type: 'button', style: buttonStyle,
                  onClick: () => {
                    if (editing === node.id) { setEditing(null); return }
                    setEditing(node.id)
                    setDraft({ content: node.content, kind: node.kind ?? '', importance: node.importance ?? 0.5 })
                  },
                }, T.memEdit),
                h('button', {
                  type: 'button', style: { ...buttonStyle, color: '#b91c1c' },
                  onClick: () => { if (window.confirm(T.memConfirmDelete)) void mutate({ action: 'delete', id: node.id }) },
                }, T.memDelete))),

            editing === node.id
              ? h('div', { style: { display: 'flex', flexDirection: 'column', gap: '6px' } },
                h('textarea', {
                  value: draft.content, rows: 4,
                  style: { ...inputStyle, resize: 'vertical', fontFamily: 'inherit' },
                  onChange: (e) => setDraft({ ...draft, content: e.target.value }),
                }),
                h('div', { style: rowStyle },
                  h('span', null, T.memNewKind),
                  h('input', {
                    type: 'text', value: draft.kind, style: { ...inputStyle, width: '110px' },
                    onChange: (e) => setDraft({ ...draft, kind: e.target.value }),
                  }),
                  h('span', null, T.memImportance),
                  h('input', {
                    type: 'number', step: 0.1, min: 0, max: 1, value: draft.importance,
                    style: { ...inputStyle, width: '80px' },
                    onChange: (e) => setDraft({ ...draft, importance: Number(e.target.value) }),
                  }),
                  h('button', {
                    type: 'button', style: buttonStyle, disabled: busy || !draft.content.trim(),
                    onClick: () => void mutate({
                      action: 'update', id: node.id, content: draft.content,
                      kind: draft.kind || undefined, importance: draft.importance,
                    }),
                  }, T.memSave),
                  h('button', { type: 'button', style: buttonStyle, onClick: () => setEditing(null) }, T.memCancel)))
              : h('div', { style: { fontSize: '12px', whiteSpace: 'pre-wrap', lineHeight: 1.55 } }, node.content)))),

        h('div', { style: { ...rowStyle, justifyContent: 'space-between' } },
          h('button', {
            type: 'button', style: buttonStyle, disabled: busy || offset === 0,
            onClick: () => void load(Math.max(0, offset - PAGE)),
          }, T.memPrev),
          h('span', { style: hintStyle }, `${offset + 1}–${offset + page.nodes.length} / ${page.total}`),
          h('button', {
            type: 'button', style: buttonStyle, disabled: busy || offset + PAGE >= page.total,
            onClick: () => void load(offset + PAGE),
          }, T.memNext)))
    }

    function rulesAnswerErrorMessage(answer) {
      return answer?.error ?? '保存或读取规则失败'
    }

    function TabRules({ remote }) {
      const [state, setState] = React.useState({
        loading: true, rules: [], status: null, error: '', note: '',
      })
      const [busy, setBusy] = React.useState(false)

      async function load() {
        if (!remote) {
          setState({ loading: false, rules: [], status: null, error: 'Remote 命名空间 handoffWidget 未注册，插件 Host 侧没有激活。', note: '' })
          return
        }
        setBusy(true)
        try {
          const answer = unwrapRemote(await remote.rules({ action: 'read' }))
          if (!answer?.ok) throw new Error(rulesAnswerErrorMessage(answer))
          setState({
            loading: false,
            rules: Array.isArray(answer.rules) ? answer.rules : [],
            status: answer.status ?? null,
            error: answer.error ?? '',
            note: '',
          })
        } catch (error) {
          setState((prev) => ({ ...prev, loading: false, error: `${T.errorPrefix}: ${error?.message ?? String(error)}` }))
        } finally {
          setBusy(false)
        }
      }

      React.useEffect(() => { void load() }, [remote])

      async function persist(next, note = '') {
        setBusy(true)
        try {
          const answer = unwrapRemote(await remote.rules({ action: 'save', rules: next }))
          if (!answer?.ok) throw new Error(rulesAnswerErrorMessage(answer))
          setState({
            loading: false,
            rules: Array.isArray(answer.rules) ? answer.rules : next,
            status: answer.status ?? null,
            error: answer.error ?? '',
            note,
          })
        } catch (error) {
          setState((prev) => ({ ...prev, error: `${T.errorPrefix}: ${error?.message ?? String(error)}`, note: '' }))
        } finally {
          setBusy(false)
        }
      }

      function update(index, patch) {
        setState((prev) => ({
          ...prev,
          rules: prev.rules.map((rule, i) => (i === index ? { ...rule, ...patch } : rule)),
          note: '',
        }))
      }

      function toggle(index) {
        const next = state.rules.map((rule, i) => (i === index ? { ...rule, enabled: !rule.enabled } : rule))
        void persist(next, T.rulesSaved)
      }

      function addRule() {
        const next = [...state.rules, {
          id: `custom-${Date.now()}`,
          title: '自定义规则',
          text: '',
          enabled: true,
          builtin: false,
        }]
        void persist(next, T.rulesSaved)
      }

      function removeRule(index) {
        void persist(state.rules.filter((_, i) => i !== index), T.rulesSaved)
      }

      if (state.loading) return h('div', { style: { padding: '16px' } }, '正在读取规则…')
      const status = state.status
      return h('div', {
        style: { display: 'flex', flexDirection: 'column', gap: '10px', padding: '12px 16px', overflow: 'auto', flex: 1, minHeight: 0 },
      },
        h('div', { style: hintStyle }, T.rulesHint),
        state.error ? h('div', { style: { color: '#c62828', fontSize: '12px' } }, state.error) : null,
        state.note ? h('div', { style: hintStyle }, state.note) : null,
        status ? h('div', { style: hintStyle },
          `${T.rulesInjected} ${status.activeCount ?? 0} 条${status.installed ? '' : T.rulesNotInstalled}`
          + ((status.errors ?? []).length ? ` · ${status.errors.join('；')}` : '')) : null,
        state.rules.length === 0 ? h('div', { style: hintStyle }, T.rulesEmpty) : null,
        ...state.rules.map((rule, index) => h('div', {
          key: rule.id,
          style: {
            display: 'flex', flexDirection: 'column', gap: '6px', padding: '8px',
            border: '1px solid var(--dsw-alias-border-l2, #e2e2e2)', borderRadius: '6px',
          },
        },
          h('div', { style: rowStyle },
            h('input', {
              type: 'checkbox', checked: rule.enabled === true, disabled: busy,
              'aria-label': rule.title || rule.id,
              onChange: () => toggle(index),
            }),
            h('input', {
              type: 'text', value: rule.title ?? '', disabled: busy,
              style: { ...inputStyle, flex: 1, minWidth: '160px' },
              onChange: (event) => update(index, { title: event.target.value }),
            }),
            rule.builtin ? null : h('button', {
              type: 'button', style: buttonStyle, disabled: busy,
              onClick: () => removeRule(index),
            }, T.rulesDelete)),
          h('textarea', {
            value: rule.text ?? '', rows: 3, disabled: busy,
            style: { ...inputStyle, width: '100%', boxSizing: 'border-box', resize: 'vertical', fontFamily: 'inherit' },
            onChange: (event) => update(index, { text: event.target.value }),
          }))),
        h('div', { style: rowStyle },
          h('button', { type: 'button', style: buttonStyle, disabled: busy, onClick: addRule }, T.rulesAdd),
          h('button', { type: 'button', style: buttonStyle, disabled: busy, onClick: () => void persist(state.rules, T.rulesSaved) }, T.rulesSave),
          h('button', { type: 'button', style: buttonStyle, disabled: busy, onClick: () => void load() }, T.rulesReload)))
    }

    function loopGuardFormFromSettings(settings) {
      return {
        enabled: settings.enabled === true,
        thinkingOnlySec: Math.max(1, Math.round((settings.thinkingOnlyMs ?? 45000) / 1000)),
        maxThinkingChars: settings.maxThinkingChars ?? 80000,
        repeatThreshold: settings.repeatThreshold ?? 3,
        targetRepeatThreshold: settings.targetRepeatThreshold ?? 20,
        maxToolCallsPerTurn: settings.maxToolCallsPerTurn ?? 60,
        maxTurnMinutes: settings.maxTurnMinutes ?? 15,
      }
    }

    function loopGuardSettingsFromForm(form) {
      return {
        enabled: form.enabled === true,
        thinkingOnlyMs: Math.max(1, Number(form.thinkingOnlySec)) * 1000,
        maxThinkingChars: Number(form.maxThinkingChars),
        repeatThreshold: Number(form.repeatThreshold),
        targetRepeatThreshold: Number(form.targetRepeatThreshold),
        maxToolCallsPerTurn: Number(form.maxToolCallsPerTurn),
        maxTurnMinutes: Number(form.maxTurnMinutes),
      }
    }

    function stepGuardSettingsFromForm(form) {
      return {
        enabled: form.stepEnabled === true,
        maxSteps: Number(form.stepMaxSteps),
      }
    }

    function TabLoopGuard({ remote }) {
      const [state, setState] = React.useState({
        loading: true, form: null, status: null, stepStatus: null, error: '', note: '',
      })
      const [busy, setBusy] = React.useState(false)

      async function load() {
        if (!remote) {
          setState({ loading: false, form: null, status: null, error: 'Remote 命名空间 handoffWidget 未注册，插件 Host 侧没有激活。', note: '' })
          return
        }
        setBusy(true)
        try {
          const answer = unwrapRemote(await remote.loopGuard({ action: 'read' }))
          if (!answer?.ok) throw new Error(answer?.error ?? '读取空转守卫设置失败')
          setState({
            loading: false,
            form: {
              ...loopGuardFormFromSettings(answer.settings ?? {}),
              stepEnabled: answer.stepGuard?.enabled === true,
              stepMaxSteps: answer.stepGuard?.maxSteps ?? 30,
              largeEnabled: answer.largeContent?.enabled !== false,
            },
            status: answer.status ?? null,
            stepStatus: answer.stepStatus ?? null,
            error: answer.error ?? '',
            note: '',
          })
        } catch (error) {
          setState((prev) => ({ ...prev, loading: false, error: `${T.errorPrefix}: ${error?.message ?? String(error)}` }))
        } finally {
          setBusy(false)
        }
      }

      React.useEffect(() => { void load() }, [remote])

      function update(patch) {
        setState((prev) => ({ ...prev, form: { ...prev.form, ...patch }, note: '' }))
      }

      async function save() {
        if (!state.form) return
        setBusy(true)
        try {
          const answer = unwrapRemote(await remote.loopGuard({
            action: 'configure',
            settings: loopGuardSettingsFromForm(state.form),
            stepGuard: stepGuardSettingsFromForm(state.form),
            largeContent: { enabled: state.form.largeEnabled !== false },
          }))
          if (!answer?.ok) throw new Error(answer?.error ?? '保存守卫设置失败')
          setState({
            loading: false,
            form: {
              ...loopGuardFormFromSettings(answer.settings ?? state.form),
              stepEnabled: answer.stepGuard?.enabled === true,
              stepMaxSteps: answer.stepGuard?.maxSteps ?? 30,
              largeEnabled: answer.largeContent?.enabled !== false,
            },
            status: answer.status ?? null,
            stepStatus: answer.stepStatus ?? null,
            error: answer.error ?? '',
            note: T.loopGuardSaved,
          })
        } catch (error) {
          setState((prev) => ({ ...prev, error: `${T.errorPrefix}: ${error?.message ?? String(error)}`, note: '' }))
        } finally {
          setBusy(false)
        }
      }

      if (state.loading || !state.form) return h('div', { style: { padding: '16px' } }, state.error || '正在读取守卫设置…')
      const form = state.form
      const status = state.status
      const stepStatus = state.stepStatus
      const numberField = (key, label, min = 1) => h('label', {
        style: { display: 'flex', flexDirection: 'column', gap: '3px', fontSize: '12px', minWidth: '150px', flex: '1 1 150px' },
      },
        label,
        h('input', {
          type: 'number', min, step: 1, value: form[key] ?? '', disabled: busy,
          style: { ...inputStyle, width: '100%', boxSizing: 'border-box' },
          onChange: (event) => update({ [key]: event.target.value }),
        }))
      return h('div', {
        style: { display: 'flex', flexDirection: 'column', gap: '10px', padding: '12px 16px', overflow: 'auto', flex: 1, minHeight: 0 },
      },
        h('div', { style: hintStyle }, T.loopGuardHint),
        state.error ? h('div', { style: { color: '#c62828', fontSize: '12px' } }, state.error) : null,
        state.note ? h('div', { style: hintStyle }, state.note) : null,
        h('label', { style: { ...rowStyle, fontSize: '13px', fontWeight: 600 } },
          h('input', {
            type: 'checkbox', checked: form.enabled === true, disabled: busy,
            onChange: (event) => update({ enabled: event.target.checked }),
          }),
          T.loopGuardEnable),
        h('div', { style: rowStyle },
          numberField('thinkingOnlySec', T.loopGuardThinkingSec),
          numberField('maxThinkingChars', T.loopGuardMaxChars),
          numberField('repeatThreshold', T.loopGuardRepeat)),
        h('div', { style: rowStyle },
          numberField('targetRepeatThreshold', T.loopGuardTargetRepeat),
          numberField('maxToolCallsPerTurn', T.loopGuardMaxCalls),
          numberField('maxTurnMinutes', T.loopGuardMaxMinutes)),
        h('div', { style: rowStyle },
          h('button', { type: 'button', style: buttonStyle, disabled: busy, onClick: () => void save() }, T.loopGuardSave),
          h('button', { type: 'button', style: buttonStyle, disabled: busy, onClick: () => void load() }, T.loopGuardReload)),
        status ? h('div', { style: hintStyle },
          `${T.loopGuardStatus}: ${status.installed ? '已安装' : '未就绪'}`
          + ` · listeners=${status.listeners ?? 0}`
          + ((status.errors ?? []).length ? ` · ${status.errors.join('；')}` : '')
          + (status.lastTrip
            ? ` · ${T.loopGuardLastTrip}: ${status.lastTrip.reason ?? ''}`
            : ` · ${T.loopGuardNone}`)) : null,
        h('div', { style: { ...rowStyle, borderTop: '1px solid rgba(127,127,127,0.25)', paddingTop: '10px' } },
          h('label', { style: { fontSize: '13px', fontWeight: 600 } },
            h('input', {
              type: 'checkbox', checked: form.stepEnabled === true, disabled: busy,
              onChange: (event) => update({ stepEnabled: event.target.checked }),
            }),
            T.stepGuardEnable)),
        h('div', { style: rowStyle },
          numberField('stepMaxSteps', T.stepGuardMaxSteps, 2)),
        stepStatus ? h('div', { style: hintStyle },
          `${T.stepGuardStatus}: ${stepStatus.enabled ? '已启用' : '已关闭'}`
          + ` · maxSteps=${stepStatus.maxSteps ?? '?'}`
          + ((stepStatus.errors ?? []).length ? ` · ${stepStatus.errors.join('；')}` : '')
          + (stepStatus.lastArm
            ? ` · 最近触发 turn ${stepStatus.lastArm.turn} step ${stepStatus.lastArm.step}/${stepStatus.lastArm.maxSteps}`
            : '')) : null,
        h('label', { style: { ...rowStyle, fontSize: '13px', fontWeight: 600, borderTop: '1px solid rgba(127,127,127,0.25)', paddingTop: '10px' } },
          h('input', {
            type: 'checkbox', checked: form.largeEnabled !== false, disabled: busy,
            onChange: (event) => update({ largeEnabled: event.target.checked }),
          }),
          T.largeContentEnable))
    }

    function TabArchive({ remote }) {
      const [data, setData] = React.useState({
        loading: true, error: '', items: [], stats: null, settings: null, status: null,
        doctor: null, sessionIndex: null,
      })
      const [query, setQuery] = React.useState('')
      const [matches, setMatches] = React.useState(null)
      const [detail, setDetail] = React.useState(null)
      const [sessionQuery, setSessionQuery] = React.useState('')
      const [sessionMatches, setSessionMatches] = React.useState(null)
      const [notice, setNotice] = React.useState('')
      const [busy, setBusy] = React.useState(false)

      async function call(request) {
        if (!remote) throw new Error('Remote 命名空间 handoffWidget 未注册，插件 Host 侧没有激活。')
        const answer = unwrapRemote(await remote.reSession(request))
        if (answer && answer.ok === false) throw new Error(answer.error ?? '操作失败')
        return answer
      }

      const load = React.useCallback(async () => {
        setBusy(true)
        try {
          const [listRes, statsRes, settingsRes] = await Promise.all([
            call({ action: 'list', limit: 20 }),
            call({ action: 'stats' }),
            call({ action: 'readSettings' }),
          ])
          setData({
            loading: false, error: '',
            items: listRes?.items ?? [],
            stats: statsRes ?? null,
            settings: settingsRes?.settings ?? null,
            status: settingsRes?.status ?? null,
            doctor: data.doctor ?? null,
            sessionIndex: settingsRes?.status?.sessionIndex ?? null,
          })
        } catch (error) {
          setData(prev => ({ ...prev, loading: false, error: error?.message ?? String(error) }))
        } finally {
          setBusy(false)
        }
      }, [remote])

      React.useEffect(() => { load() }, [load])

      async function run(action, okText) {
        setBusy(true); setNotice('')
        try {
          const res = await call(action)
          if (okText) setNotice(okText)
          setBusy(false)
          await load()
          return res
        } catch (error) {
          setData(prev => ({ ...prev, error: error?.message ?? String(error) }))
          setBusy(false)
          return null
        }
      }

      async function search(e) {
        e?.preventDefault?.()
        setBusy(true); setNotice('')
        try {
          const res = await call({ action: 'search', query, limit: 10 })
          setMatches(res)
        } catch (error) { setData(prev => ({ ...prev, error: error?.message ?? String(error) })) }
        finally { setBusy(false) }
      }

      async function searchSessions(e) {
        e?.preventDefault?.()
        setBusy(true); setNotice('')
        try {
          await call({ action: 'indexSessions' })
          const res = await call({ action: 'searchSessions', query: sessionQuery, limit: 10 })
          setSessionMatches(res)
        } catch (error) { setData(prev => ({ ...prev, error: error?.message ?? String(error) })) }
        finally { setBusy(false) }
      }

      async function getItem(id, offset = 0) {
        setBusy(true); setNotice('')
        try {
          const res = await call({ action: 'get', id, offset, limit: 8192 })
          setDetail(res)
        } catch (error) { setData(prev => ({ ...prev, error: error?.message ?? String(error) })) }
        finally { setBusy(false) }
      }

      async function saveSettings() {
        if (!data.settings) return
        const outputArchive = data.settings.outputArchive
        await run({
          action: 'configure',
          settings: {
            outputArchive: { enabled: outputArchive.enabled, thresholdBytes: Number(outputArchive.thresholdBytes) || 8192 },
            trace: data.settings.trace ?? { enabled: false },
          },
        }, '归档设置已保存')
      }

      async function removeItem(id) {
        await run({ action: 'remove', id }, `已删除 ${id}`)
        if (detail?.id === id) setDetail(null)
      }

      const s = data.settings?.outputArchive
      const status = data.status?.archive

      return h('div', { style: { display: 'flex', flexDirection: 'column', gap: '10px', overflow: 'auto', flex: 1, minHeight: 0 } },
        h('div', { style: rowStyle },
          h('button', { type: 'button', style: buttonStyle, onClick: load, disabled: busy }, '刷新'),
          h('button', {
            type: 'button', style: buttonStyle, disabled: busy,
            onClick: async () => {
              setBusy(true); setNotice('')
              try { const res = await call({ action: 'doctor' }); setData(prev => ({ ...prev, doctor: res.doctor })) }
              catch (error) { setData(prev => ({ ...prev, error: error?.message ?? String(error) })) }
              finally { setBusy(false) }
            },
          }, '自检'),
          h('span', { style: hintStyle },
            `${status ? (status.installed ? '归档监听已安装' : '归档监听未安装') : '状态未知'}`
            + (status?.errors?.length ? ` · 错误: ${status.errors.join('；')}` : '')),
        ),
        data.error ? h('div', { style: { color: 'var(--dsw-alias-label-danger, #b42318)', fontSize: '12px' } }, `${T.errorPrefix}: ${data.error}`) : null,
        notice ? h('div', { style: { fontSize: '12px', opacity: 0.8 } }, notice) : null,
        data.stats ? h('div', { style: hintStyle },
          `库 ${data.stats.path} · ${data.stats.count} 条 · ${bytes(data.stats.totalBytes)} · 会话 ${data.stats.sessions}`
          + (data.status?.sessionIndex ? ` · 会话索引 ${data.status.sessionIndex.docs} 文档` : '')) : null,
        s ? h('div', { style: rowStyle },
          h('label', { style: { ...hintStyle, display: 'flex', alignItems: 'center', gap: '4px' } },
            h('input', {
              type: 'checkbox', checked: s.enabled !== false,
              onChange: (e) => setData(prev => ({ ...prev, settings: { ...prev.settings, outputArchive: { ...prev.settings.outputArchive, enabled: e.target.checked } } })),
            }), '启用大输出归档（超过阈值换成指针）'),
          h('label', { style: { ...hintStyle, display: 'flex', alignItems: 'center', gap: '4px' } },
            '阈值字节',
            h('input', {
              type: 'number', min: 1024, step: 1024, value: s.thresholdBytes, style: { ...inputStyle, width: '90px' },
              onChange: (e) => setData(prev => ({ ...prev, settings: { ...prev.settings, outputArchive: { ...prev.settings.outputArchive, thresholdBytes: Number(e.target.value) || 0 } } })),
            })),
          h('label', { style: { ...hintStyle, display: 'flex', alignItems: 'center', gap: '4px' } },
            h('input', {
              type: 'checkbox', checked: data.settings.trace?.enabled === true,
              onChange: (e) => setData(prev => ({ ...prev, settings: { ...prev.settings, trace: { enabled: e.target.checked } } })),
            }), '测试日志（[re-session-trace]）'),
          h('button', { type: 'button', style: buttonStyle, onClick: saveSettings, disabled: busy }, '保存归档设置'),
        ) : null,
        h('form', { style: rowStyle, onSubmit: search },
          h('input', { style: { ...inputStyle, flex: 1, minWidth: '180px' }, placeholder: '搜索归档的工具输出关键词', value: query, onChange: (e) => setQuery(e.target.value) }),
          h('button', { type: 'submit', style: buttonStyle, disabled: busy }, '搜索归档'),
        ),
        matches ? h('div', { style: { fontSize: '12px', display: 'flex', flexDirection: 'column', gap: '4px' } },
          h('div', { style: hintStyle }, `匹配 ${matches.matches?.length ?? 0} 条（${matches.mode ?? ''}）`),
          ...(matches.matches ?? []).map(m => h('div', { key: `${m.id}-${m.ord}`, style: { border: '1px solid var(--dsw-alias-border-l2, #ddd)', borderRadius: '6px', padding: '6px', cursor: 'pointer' }, onClick: () => getItem(m.id) },
            h('div', null, `${m.id} · ${m.toolName} · ${m.byteSize} B`),
            h('div', { style: { opacity: 0.8, whiteSpace: 'pre-wrap' } }, m.snippet)))
        ) : null,
        detail ? h('div', { style: { display: 'flex', flexDirection: 'column', gap: '4px' } },
          h('div', { style: rowStyle },
            h('span', { style: hintStyle }, `${detail.id} · ${detail.toolName} · 总 ${detail.totalChars} 字符 · 当前位置 ${detail.offset}`),
            h('button', { type: 'button', style: buttonStyle, onClick: () => getItem(detail.id, Math.max(0, detail.offset - 8192)), disabled: busy || detail.offset <= 0 }, '上一页'),
            h('button', { type: 'button', style: buttonStyle, onClick: () => getItem(detail.id, detail.offset + 8192), disabled: busy || detail.offset + 8192 >= detail.totalChars }, '下一页'),
            h('button', { type: 'button', style: buttonStyle, onClick: () => setDetail(null) }, '关闭'),
          ),
          h('pre', { style: { ...preStyle, maxHeight: '220px' } }, detail.text),
        ) : null,
        data.items?.length ? h('div', { style: { display: 'flex', flexDirection: 'column', gap: '4px' } },
          h('div', { style: hintStyle }, `最近 ${data.items.length} 条`),
          ...data.items.map(item => h('div', { key: item.id, style: { display: 'flex', alignItems: 'center', gap: '8px', fontSize: '12px', borderBottom: '1px solid var(--dsw-alias-border-l2, #eee)', padding: '4px 0' } },
            h('span', { style: { flex: 1, wordBreak: 'break-all' } }, `${item.id} · ${item.toolName} · ${item.byteSize} B${item.replaced ? ' · 已替换' : ''}`),
            h('button', { type: 'button', style: buttonStyle, onClick: () => getItem(item.id) }, '查看'),
            h('button', { type: 'button', style: buttonStyle, onClick: () => removeItem(item.id), disabled: busy }, '删除'),
          )),
        ) : h('div', { style: hintStyle }, data.loading ? '加载中…' : '暂无归档输出。'),
        h('form', { style: rowStyle, onSubmit: searchSessions },
          h('input', { style: { ...inputStyle, flex: 1, minWidth: '180px' }, placeholder: '搜索历史会话（用户消息/助手/工具）', value: sessionQuery, onChange: (e) => setSessionQuery(e.target.value) }),
          h('button', { type: 'submit', style: buttonStyle, disabled: busy }, '索引并搜索会话'),
        ),
        sessionMatches ? h('div', { style: { fontSize: '12px', display: 'flex', flexDirection: 'column', gap: '4px' } },
          h('div', { style: hintStyle }, `会话匹配 ${sessionMatches.matches?.length ?? 0} 条（${sessionMatches.mode ?? ''}）`),
          ...(sessionMatches.matches ?? []).map(m => h('div', { key: m.id, style: { border: '1px solid var(--dsw-alias-border-l2, #ddd)', borderRadius: '6px', padding: '6px' } },
            h('div', null, `${m.sessionId} · #${m.eventSeq} · ${m.kind}`),
            h('div', { style: { opacity: 0.8, whiteSpace: 'pre-wrap' } }, m.snippet)))
        ) : null,
        data.doctor ? h('div', { style: { fontSize: '12px', display: 'flex', flexDirection: 'column', gap: '3px' } },
          h('div', { style: hintStyle }, `自检结果: ${data.doctor.ok ? '全部通过' : '存在失败项'}`),
          ...(data.doctor.checks ?? []).map((c, i) => h('div', { key: i }, `${c.pass ? 'PASS' : 'FAIL'} · ${c.name}: ${c.detail}${c.fix ? `（建议: ${c.fix}）` : ''}`)),
        ) : null,
      )
    }

    function TabAgentLimits({ remote }) {
      const [state, setState] = React.useState({ loading: true, markdown: '', error: '' })
      const [copied, setCopied] = React.useState(false)

      React.useEffect(() => {
        if (!remote) { setState({ loading: false, markdown: '', error: 'Remote 命名空间 handoffWidget 未注册，插件 Host 侧没有激活。' }); return }
        let alive = true
        remote.agentLimits().then((raw) => {
          const answer = unwrapRemote(raw)
          if (!alive) return
          if (answer?.ok) setState({ loading: false, markdown: answer.markdown ?? '', error: '' })
          else setState({ loading: false, markdown: '', error: answer?.error ?? T.limitsError })
        }).catch((e) => {
          if (alive) setState({ loading: false, markdown: '', error: `${T.errorPrefix}: ${e?.message ?? String(e)}` })
        })
        return () => { alive = false }
      }, [remote])

      const copy = async () => {
        try {
          await navigator.clipboard.writeText(state.markdown)
          setCopied(true)
          setTimeout(() => setCopied(false), 1600)
        } catch { /* clipboard may be unavailable; the text stays selectable */ }
      }

      return h('div', { style: { flex: 1, overflow: 'auto', padding: '14px 16px', display: 'flex', flexDirection: 'column', gap: '10px' } },
        h('div', { style: rowStyle },
          h('strong', { style: { fontSize: '14px' } }, T.limitsTitle),
          h('button', { type: 'button', style: buttonStyle, disabled: !state.markdown, onClick: () => void copy() },
            copied ? T.copied : T.copy)),
        h('div', { style: hintStyle }, T.limitsNote),
        state.loading ? h('div', { style: hintStyle }, T.limitsLoading) : null,
        state.error ? h('div', { style: { color: '#b91c1c', fontSize: '12px' } }, state.error) : null,
        state.markdown ? h('pre', { style: preStyle }, state.markdown) : null)
    }

    function Panel({ remote, sessionRemote }) {
      const open = useOpen()
      const [tab, setTab] = React.useState('handoff')

      React.useEffect(() => {
        if (!open) return undefined
        const onKey = (event) => { if (event.key === 'Escape') setOpen(false) }
        window.addEventListener('keydown', onKey)
        return () => window.removeEventListener('keydown', onKey)
      }, [open])

      const tabs = [
        ['handoff', T.tabHandoff],
        ['settings', T.tabSettings],
        ['memory', T.tabMemory],
        ['agentLimits', T.tabAgentLimits],
        ['rules', T.tabRules],
        ['loopGuard', T.tabLoopGuard],
        ['archive', T.tabArchive],
      ]

      // Keep every tab mounted, hiding the inactive ones, so switching tabs
      // (or closing/reopening the panel) preserves the selected session, the
      // archive progress and the polling timer instead of resetting them.
      return h('div', {
        style: { ...scrimStyle, display: open ? 'flex' : 'none' },
        onClick: (e) => { if (e.target === e.currentTarget) setOpen(false) },
      },
        h('div', { style: panelStyle, role: 'dialog', 'aria-modal': open, 'aria-label': T.title },
          h('div', {
            style: {
              ...rowStyle, justifyContent: 'space-between', flexWrap: 'nowrap',
              padding: '12px 16px',
              borderBottom: '1px solid var(--dsw-alias-border-l2, #e2e2e2)',
            },
          },
          h('strong', { style: { fontSize: '15px' } }, T.title),
          h('button', { type: 'button', style: buttonStyle, onClick: () => setOpen(false) }, T.close)),

          h('div', { style: { ...rowStyle, gap: '2px', padding: '8px 16px 0' } },
            tabs.map(([key, label]) => h('button', {
              key, type: 'button', style: tabStyle(tab === key),
              onClick: () => setTab(key),
            }, label))),

          h('div', { style: { flex: 1, minHeight: 0, display: tab === 'handoff' ? 'flex' : 'none', flexDirection: 'column' } },
            h(TabHandoff, { remote })),
          h('div', { style: { flex: 1, minHeight: 0, display: tab === 'settings' ? 'flex' : 'none', flexDirection: 'column' } },
            h(TabSettings, { remote, sessionRemote })),
          h('div', { style: { flex: 1, minHeight: 0, display: tab === 'memory' ? 'flex' : 'none', flexDirection: 'column' } },
            h(TabMemory, { remote })),
          h('div', { style: { flex: 1, minHeight: 0, display: tab === 'agentLimits' ? 'flex' : 'none', flexDirection: 'column' } },
            h(TabAgentLimits, { remote })),
          h('div', { style: { flex: 1, minHeight: 0, display: tab === 'rules' ? 'flex' : 'none', flexDirection: 'column' } },
            h(TabRules, { remote })),
          h('div', { style: { flex: 1, minHeight: 0, display: tab === 'loopGuard' ? 'flex' : 'none', flexDirection: 'column' } },
            h(TabLoopGuard, { remote })),
          h('div', { style: { flex: 1, minHeight: 0, display: tab === 'archive' ? 'flex' : 'none', flexDirection: 'column' } },
            h(TabArchive, { remote }))))
    }

    return {
      inject: ['slots', 'remote', 'remote.session'],
      async apply(ctx) {
        // Custom namespaces need an explicit client mount; otherwise the Host
        // is fully alive but ctx.remote.handoffWidget never appears.
        try {
          if (typeof ctx.remote?.$mount === 'function') {
            await ctx.remote.$mount({ package: 'dsh-re-session', descriptors: HANDOFF_REMOTE_DESCRIPTORS })
          }
        } catch (error) {
          console.error(`[engram-handoff] remote contribution mount failed: ${error?.message ?? String(error)}`)
        }
        // The entry button sits in the sidebar footer; clicking only flips shared state.
        ctx.slots.inject('sidebar.footer.action', () => ctx.slots.register({
          name: 'sidebar.footer.action',
          id: 'engram-handoff-open',
          order: 40,
        }, FooterButton))

        // The panel renders in the layout's overlay layer so the sidebar column cannot clip it.
        ctx.slots.inject('shell.overlay', () => ctx.slots.register({
          name: 'shell.overlay',
          id: 'engram-handoff-panel',
          order: 40,
        }, () => h(Panel, { remote: ctx.get?.('remote.handoffWidget'), sessionRemote: ctx.get?.('remote.session') })))
      },
    }
  },
})
