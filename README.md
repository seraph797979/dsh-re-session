<img width="1668" height="1372" alt="image" src="https://github.com/user-attachments/assets/1d01e1aa-cc50-4f7d-8171-bcbc1ece5855" /># dsh-re-session（重铸 Session）

> DeepSeek Harness 插件：把越跑越长的会话重新铸造成小体量继续工作。

长会话的上下文会不断膨胀：每轮请求都带上整段历史，token 越烧越多，关键决策被埋在工具输出里，开新会话又接不上之前的进展。

`dsh-re-session` 在 DSH 侧栏底部加一个「重铸 Session」按钮，打开一个面板，提供七件事：

- **Handoff**：从会话日志、engram 记忆库和本插件归档库三处机械抽取一份精简交接文档，不调用大模型，可审阅、可回查；
- **设置**：出站 token 守卫阈值与自动归档参数，超限时阻断并给出真实出路；
- **记忆库**：浏览、搜索、编辑 engram 条目；
- **建议**：展示可复制到 `AGENTS.md` 的工作实践（只展示，不改写你的文件）；
- **规则注入**：勾选即注入系统提示词的自定义规则；
- **空转守卫**：拦截纯思考卡死、工具调用打转、单轮失控；
- **归档**：浏览/搜索/取回/删除工具输出归档，做历史会话搜索、自检与归档设置。

另有 Agent 侧能力：大工具输出外置（`tools/post-execute` + 指针）、压缩后状态块注入、Code Mode（`re_session_execute`）、归档检索工具（`re_session_archive`）、Protect 工具防火墙、旧图片折叠。

参考了engram 和 comtext-mode等优秀项目。加载和关闭请开dsh会话让它操作，否则需要自行更改插件加载配置，这是因为这个插件需要拦截一些会话前的token发送，所以插件无法自己通过按钮卸载。


## 页面导览 / Page Guide

面板共 7 个页签。

| 页签 / Tab | 中文 | English |
| --- | --- | --- |
| **Handoff** | 选择源会话与保留的最近 N 轮，可选是否带入 engram 条目；按机械规则生成精简交接文档（统计、决策、文件、报错、待办、库条目计数），写入 `$DSH_HOME/handoffs/` 并在页面内预览、复制。不调用大模型，不保留原始对话全文。 | Pick a source session and how many recent turns to keep, optionally include engram entries, then generate a compact handoff document (counts, decisions, files, errors, todos, store entries). It is written to `$DSH_HOME/handoffs/` and can be previewed and copied in place. No LLM is called and raw conversation text is not retained. |
| **设置 / Settings** | 配置出站 Token 守卫的 `soft` / `hard` / `fuse` 阈值，查看最近测量与告警，清除或触发待处理阻断；同时管理自动归档参数。超限时给出压缩历史或新开会话的出路，不改写出站报文。 | Configure outbound Token Guard thresholds (`soft` / `hard` / `fuse`), inspect recent measurements and alerts, clear or trigger pending blocks, and manage auto-archive parameters. When a limit is hit it offers real exits (compress history or start a new session) without rewriting the outbound request. |
| **记忆库 / Memory** | 分页浏览 engram 条目，支持搜索、修改内容/类型/权重、删除与手动新增。直接读取 `$DSH_HOME/engram/*.db`。 | Browse engram entries page by page, search, edit content/kind/weight, delete, or add entries manually. Reads `$DSH_HOME/engram/*.db` directly. |
| **建议 / Suggestions** | 展示可复制到 `AGENTS.md` 的工作实践，一键复制。只展示，绝不改写你的 `AGENTS.md`。 | Shows working practices you can copy into `AGENTS.md`, with one-click copy. Display only — it never edits your `AGENTS.md`. |
| **规则注入 / Rule Injection** | 维护一组规则文本；勾选即注入系统提示词，勾选/取消立即生效，文本修改点「保存规则」生效；支持新增、删除、刷新，内置 4 条默认规则。 | Maintain a set of rule texts. Checking a rule injects it into the system prompt immediately; editing the text takes effect on “Save rules”. Supports add, delete, reload, and ships with four default rules. |
| **空转守卫 / Loop Guard** | 默认关闭。启用后拦截纯思考超时或过长、重复工具调用、同一目标累计访问超限、每轮工具调用数与单轮时长超限；同一页签还管理步数保护（默认每轮 30 步，含最后纯文本总结步）。 | Off by default. When enabled, it stops thinking timeouts/overlong thinking, repeated identical tool calls, excessive access to one target, and per-turn tool-count or duration limits. The same tab manages Step Guard (default 30 steps per turn, including the final text-only summary step). |
| **归档 / Archive** | 浏览、搜索、取回、删除工具输出归档；索引并搜索历史会话；查看归档库状态与自检（Doctor）；设置归档保留/容量参数与流程测试日志开关。 | Browse, search, retrieve, and delete tool-output archives; index and search historical sessions; view archive DB status and run Doctor self-checks; configure retention/size limits and the trace-log switch. |

> 当前状态（2026-12-25）：已发布 GitHub Release `v1.1.1`。
> 功能在主循环各接入点的位置见 [docs/FLOW.md](docs/FLOW.md)；打包/上传标准见 [docs/PACKAGING.md](docs/PACKAGING.md)；第三方声明见 [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md)。

## 解决什么问题

- **上下文越滚越大**：`keepRecentRounds` 只保留最近几轮完整内容，更早的轮次摘要后归档进 engram，并用来源标记 `engram-handoff-archive` 的就地替换写回会话，而不是无限堆积。
- **跨会话交接靠猜**：Handoff 生成结构化文档（统计、决策、文件、报错、待办、engram 条目），写到 `$DSH_HOME/handoffs/`，面板里就地预览、一键复制，细节按路径回查。
- **token 失控**：出站请求超过阈值时阻断该轮，并提供两条真实可用的出路——压缩历史，或用 handoff 开新会话。
- **代理原地打转**：纯思考超时/超长、相同工具调用反复出现、同一目标反复访问、每轮工具调用数与时长超限，命中即硬拒绝并写明原因，等你继续。
- **记忆散落**：不用切到数据库工具，直接在面板里查 engram 条目并修正。

## 功能详解

### Handoff

1. 选择源会话（下拉只列出 DSH 原生侧栏里**未归档**的会话，读取 `workspaceRegistry.archivedSessionIds`）。
2. 可调参数：只取最近 N 轮用户消息、决策条目上限、文件条目上限、是否附带 engram 库条目、是否只取本会话的 engram 条目。
3. 生成后写入 `$DSH_HOME/handoffs/`，并在面板内渲染预览；可「复制全文」。
4. 抽取完全由机械规则完成（事件/用户消息/工具调用/文件/报错/决策/待办/库条目计数），结果是确定的，不含原始对话全文。
   <img width="1668" height="1372" alt="image" src="https://github.com/user-attachments/assets/45adeba5-2094-4bc2-acac-5c1641e9c6ce" />


### 设置

- **出站 Token 守卫**：`soft`（软阈值，提示）、`hard`（硬阈值，阻断）、`fuse`（熔断阈值，逃生线），可实时查看最近测量与告警记录。
- 超限时阻断该轮并提供两条出路：压缩该会话历史，或用 handoff 开新会话。**本插件不修改出站报文**，不会偷偷裁剪你的提示词。
- **待处理阻断**：在面板里清除或直接触发压缩（需要该会话当前没有正在运行的任务）。
- **自动归档参数**：见下方「配置」。
<img width="1674" height="1369" alt="image" src="https://github.com/user-attachments/assets/6eac0a32-6d24-45da-805a-e32330402c2f" />

### 记忆库

分页浏览 engram 条目，支持搜索、修改内容/类型/权重、删除、手动新增。读取的是 `$DSH_HOME/engram/*.db`（SQLite）。
<img width="1671" height="1368" alt="image" src="https://github.com/user-attachments/assets/2e66a8e7-a988-454b-abcf-7695a6b558ea" />

### 建议

展示「建议加入 `AGENTS.md` 的工作实践」，可一键复制。**只展示，绝不改写你的 `AGENTS.md`**；是否采用、放在全局还是项目级，由你决定。
<img width="1665" height="1376" alt="image" src="https://github.com/user-attachments/assets/5f7c5073-a790-46fc-9249-2ecb291d8657" />

### 规则注入

维护一组规则文本，**勾选即注入系统提示词**，勾选/取消立即生效，文本改动点「保存规则」生效；支持新增、删除、刷新；内置 4 条默认规则。规则与开关保存在 `$DSH_HOME/re-session-controls.json`。
<img width="1666" height="1374" alt="image" src="https://github.com/user-attachments/assets/b0cba8a2-8ab8-4fb9-8137-9d5a00c44f4a" />

### 归档（前门拦截）与状态块

- `tools/post-execute` 拦截所有成功工具输出：全部写入 `$DSH_HOME/re-session/archive.db`（SQLite + FTS5）；超过 `thresholdBytes`（默认 8192，可调）的结果替换为短指针（含归档 id 与取回方式）。
- 小输出也进索引（不替换正文），后续可按关键词找回旧细节。
- Agent 工具 `re_session_archive`：`search` / `get` / `list` / `stats`，取回按字符分页（单次 ≤16 KiB）。
- 归档/压缩完成后，下一步自动注入 ≤2 KiB 状态块（来自会话事件的决策/文件/报错/待办 + 归档指针），避免模型不知道有东西可查。
- 归档写入失败保留原输出并记录错误，面板「归档」页签显示错误；不修改 engram 库。
<img width="1671" height="1373" alt="image" src="https://github.com/user-attachments/assets/64151da0-26ce-48d9-9cad-b52e35ebf156" />

### Code Mode（`re_session_execute`）

Agent 可让插件在本机执行短脚本（shell / powershell / javascript / typescript / python），只把打印结果带回上下文；脚本以当前用户身份运行，可访问本机文件/网络（与 shell 工具同级，不是隔离沙箱）。临时脚本写在 `$DSH_HOME/re-session/tmp` 并清理；超时杀进程树；大输出仍走归档/指针。配置段 `codeMode`（默认启用，超时 120000ms 可调）。

自动重定向（`codeMode.redirect`，默认开，`redirectCapBytes: 16384`）：`tools/pre-execute` 会拒绝整文件 `read`（无 offset/limit 且文件超过阈值）、大文件的 shell/PowerShell 整文件 dump、未写文件的 `curl`/`wget`、内联 HTTP、gradle/mvn/sbt 构建以及 `web_fetch`，并在拒绝原因中提示改用 `re_session_execute` 或分段读取。`re_session_execute` 自身不受限制；带 offset/limit 的读取、小于阈值文件、图片/PDF 不受影响。

### 历史会话搜索、Protect、图片折叠、Doctor

- 历史会话索引：`reSession` 面板「归档」页签可「索引并搜索会话」，把会话日志中的用户消息/助手文本/工具调用与结果写入同一 archive.db 的 FTS5；增量按文件 size/mtime。
- Protect（默认关闭）：按 `denyPaths` / `denyCommands` / `askCommands` 规则在 `tools/pre-execute` 拒绝或询问；命中写日志与面板状态。
- 旧图片折叠（默认关闭）：`agent/pre-step` 把超出保留窗口的图片块替换为文本备注（会话日志仍保留原图）。
- Doctor：面板「自检」逐个检查归档监听、状态块 hook、Code Mode 工具、Protect、规则注入、归档库状态。
- 规则注入文本超过 4096 字符会截断并在面板给出明确警告。
- **流程测试日志开关**：`$DSH_HOME/re-session-controls.json` 的 `trace.enabled`（默认 `false`；也可在面板「归档」页签勾选「测试日志（[re-session-trace]）」保存）。打开后，[docs/FLOW.md](docs/FLOW.md) 里每个接入点都会在 host 日志写出 `[re-session-trace] <point> {json}`，包括“未触发/跳过”的判断；关闭后完全静默。

### 空转守卫

默认**关闭**。启用后可拦截：

- 纯思考超时（默认 45 秒）与单次思考字符上限（默认 80000）；
- 相同工具调用（完全相同参数）重复（默认阈值 3 次）；
- 同一目标累计访问超限（默认 20 次；`read` 的不同 `offset/limit` 分段读不按相同调用计）；
- 被 `re-session` 自动重定向、未实际执行的调用不计入上述累计；
- 代码围栏/代码行中的短片段不计入稀疏复读判定；
- 每轮工具调用数上限（默认 60）与单轮时长上限（默认 15 分钟）。

命中时硬性拒绝该次工具调用/停止当前活动，并在会话里给出原因，等待用户继续。
<img width="1671" height="1377" alt="image" src="https://github.com/user-attachments/assets/83b0beca-7bf8-4be7-a817-21723bad70dd" />

### 每轮步数保护（stepGuard）

与空转守卫在面板同一页签设置：启用开关 + 每轮最大步数（默认 30，含最后的纯文本总结步）。保存后立即生效。第 `maxSteps - 1` 步注入收尾指令，第 `maxSteps` 步隐藏工具并要求先输出暂停说明、总结已完成/未完成事项、询问用户是否继续。

## 安装

需要 DSH 0.2.x 的 Web/桌面 profile。需要先安装 `@kenz1117/dsh-engram`（归档写入依赖它的 `engram_save` 工具，记忆库页读取它的 SQLite 库）。

```sh
dsh plugin --profile <profile> add dsh-re-session
```

安装后在 **Plugins** 页面确认 `dsh-re-session` 已启用；面板按钮出现在侧栏底部。

## 配置

插件行配置（profile 的 `cordis.patch.yml`）：

```yaml
- id: re-session
  name: dsh-re-session
  config:
    tokenGuard:
      enabled: false
      soft: 80000
      hard: 90000
      fuse: 100000
      monitorSubRequests: false
    archive:
      enabled: true
      keepRecentRounds: 5
      summaryBatchRounds: 10
      summaryMode: llm
      summaryMaxInputTokens: 8000
      summaryMaxOutputTokens: 1200
      summaryRetries: 2
      summaryProvider: ""
      summaryModel: ""
      archiveTag: offloaded-history
      scope: project
      writeHandoffFile: true
```

`tokenGuard.enabled` 在面板里还可动态保存阈值；默认配置为关闭（示例中的 80000/90000/100000 只是示例值）。

空转守卫与步数保护由面板「空转守卫」页签保存到 `$DSH_HOME/re-session-controls.json`，保存后立即生效。首次加载时若该文件还没有 `stepGuard` 字段，会把 profile 里的 `stepGuard.enabled/maxSteps` 作为初始值（兼容旧配置）；默认 `{ enabled: false, maxSteps: 30 }`。

## 界面预览

<!-- 截图放到 docs/assets/ 后，取消下面注释即可（GitHub 与 npm 都会渲染 README 里的相对图片） -->
<!--
![Handoff 面板](docs/assets/handoff.png)
![设置与 Token 守卫](docs/assets/settings.png)
![空转守卫](docs/assets/loop-guard.png)
![记忆库](docs/assets/memory.png)
![建议](docs/assets/suggestions.png)
-->

## 限制与提示

- **归档摘要模式 `llm`** 需要可用的 LLM 路由；失败会显式报错并给出可选处理，不会静默截断。
- **源会话下拉** 只列出 DSH 原生侧栏里未归档的会话。
- **自动归档** 每个会话同时只跑一个实例，冲突会拒绝并报 `ARCHIVE_IN_PROGRESS`。
- **归档保留最近 N 轮整轮内容**：若某一轮本身极长，`keepRecentRounds` 不会拆分它；此时可调小 `keepRecentRounds` 或改用 handoff 开新会话。
- **归档摘要不等于原始记录**：`llm` 模式摘要由模型生成，可能遗漏细节；需要完整信息时请回查会话日志。
- 插件依赖 DSH 的 `workspaceRegistry`、`tokenMeter`、`compaction`、`llm`、`tools` 服务；缺少时相关功能会明确报错或警告，不会假装成功。
- 归档写入 engram 需要 `@kenz1117/dsh-engram`；记忆库页直接读取 `$DSH_HOME/engram/*.db`（SQLite）。工具输出归档库独立于 engram，位于 `$DSH_HOME/re-session/archive.db`，两库互不读写对方的表。
- Handoff 文件、规则与守卫配置、归档库分别位于 `$DSH_HOME/handoffs/`、`$DSH_HOME/re-session-controls.json`、`$DSH_HOME/re-session/archive.db`。
- 归档输出按保留期/容量上限清理：面板「归档」页签设置 `maxDbBytes` / `retentionDays` 后会执行清理；默认不自动清理。
- Code Mode 的脚本以当前用户执行，可读文件/访问网络；不提供隔离，请只在可信环境使用。
- 旧图片折叠只改出站请求，不改会话日志；`agent/pre-step` 改写消息的时序已按 DSH 接口实现，仍需本地实测确认。

## 卸载

在 **Plugins** 页面移除 `dsh-re-session`。已生成的 handoff 文件、控制文件与归档库不会随之删除，仍在 `$DSH_HOME/handoffs/`、`$DSH_HOME/re-session-controls.json`、`$DSH_HOME/re-session/archive.db`。

## 许可

**Elastic License 2.0（ELv2）**，见 `LICENSE`。本插件的归档/压缩候选/沙箱模块引用了 `mksglu/context-mode`（ELv2），因此整体以限制最多的 ELv2 保留，原版权与许可声明不改动；第三方组件清单与声明见 `THIRD-PARTY-NOTICES.md`。归档能力依赖 `@kenz1117/dsh-engram`（MIT）。
