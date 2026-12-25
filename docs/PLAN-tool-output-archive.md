# dsh-re-session 详细规划：context-mode 能力移植（前门拦截 + 防遗忘 + 交接）

> 状态：代码与自检脚本已完成（2026-12-23），下一步只剩本地安装后的手动测试。
> 用户已确认：原生做进 `dsh-re-session`，不启动 context-mode 的 MCP 服务；新开自己的 SQLite 库，与 engram 库互不影响；先完成全部开发，再统一测试；之前列出的“可选后续”全部纳入。
> 用户说明：个人自用，暂不考虑许可证；以后对外发布再复核。

## 0. 参考源码（已下载）

- 目录：`C:\Users\lotha\Documents\deepseek-harness\default-workspace\_ctxmode-ref`
- 来源：`https://github.com/mksglu/context-mode`，浅克隆
- commit：`01a95501fac5550c12f42a9086bb94d3535e25fb`（2026-12-23）
- 只作实现参考；不启动它的 MCP 进程，不搬它的多代理 hook 适配层。

## 1. 总目标

用户最关心三件事：

1. **省 token**：大工具输出、旧会话细节不要永远堆在上下文里。
2. **减少错误**：减少长会话里模型遗忘决策、文件、报错、待办的情况。
3. **交接不丢东西**：跨会话 Handoff 要覆盖新能力记录的数据（工具输出归档、状态块），不能只记压缩摘要和 engram。

对应到能力：

| 能力 | 机制 |
|---|---|
| 前门拦截 | `tools/post-execute`：成功结果超过阈值时全文入库、结果换成短指针 |
| 检索取回 | agent 工具 `re_session_archive` + 面板「归档」页签 |
| 全部输出可搜 | 所有成功工具输出都进索引；超过阈值的才替换正文 |
| 防遗忘 | 归档/压缩后自动把 ≤2 KiB 状态块注入下一步（push not pull） |
| 交接 | Handoff 从会话日志 + engram + 归档库 + 状态候选统一抽取 |
| 历史全文检索 | 会话日志/用户消息/工具输出建 FTS5 索引 |
| Code Mode 执行 | 模型发短脚本在本地执行，只把打印结果带回上下文（额外省 token） |
| 其余 context-mode 特性 | 分块检索、旧图片折叠、Protect 防火墙、doctor 自检、规则注入长度上限 |

用户要求：context-mode 里能接入的功能尽量全部接入；新增功能不得破坏现有压缩/归档流程。

## 2. 事实依据

### 2.1 DSH 侧

- `tools/post-execute` waterfall 签名 `(exec, result, next)`；现有监听示例 `src/loop-guard.js:289`。
- `accept` 可替换 `content` 或 `value`，不可同时；失败结果不可替换 `value`（`_asar-probe/core/node_modules/@deepseek-ai/dsh-tools/lib/pipeline.js:667-698`）。
- `result.content` 是内容块数组（`{ type: 'text', text }` 等），`result.isError` 表示失败；`exec.name`、`exec.agent.session.id` 已有使用。
- 监听器抛错会让工具结果变成 `isError`（pipeline 注释 665 行）；归档失败必须捕获并放行原文，同时显式记录错误。
- 注册 agent 工具：`import { defineTool } from '@deepseek-ai/dsh-tools'` + `ctx.tools.register(def)`；示例 `_asar-probe/home-auto/profiles/probe4/node_modules/deep-view/src/host/install.js:1-80`；需把 `@deepseek-ai/dsh-tools` 加进 `peerDependencies`（deep-view 同法）。
- 注入下一步上下文：`agent.inject()` 会记 `agent/inbox/spliced` 并进入下一个被接纳的 step（`dsh-doc/references/practices.md:18`）。
- 当前 Handoff 读取会话日志 + engram，不读任何其他库（`src/extract.js:293-497`）。
- 现有归档截断会把旧轮次替换为 `compaction/summary` 检查点消息（`src/archive.js:429-527`）。
- 现有控制文件 `$DSH_HOME/re-session-controls.json`（`src/controls-store.js:6`）；`dshHome()` 在 `src/extract.js:20`。
- 面板页签列表在 `client.js:1272-1279`；Remote 命名空间 `handoffWidget`（`index.js:43`）；manifest 手写在 `typert.host.js` / `typert.remote-client.js`，两侧必须同步。
- 现有 `src/loop-guard.js` 已监 `tools/pre-execute`、`tools/post-execute`、`agent/assistant-stream`、`agent/pre-step`。

### 2.2 context-mode 参考点

| 主题 | 文件 |
|---|---|
| 阈值/预算常量（`REPLACE_TRIGGER_BYTES=4096`、`OUTPUT_CAP=16384`、`STATE_BUDGET=2048`、`POINTER_MIN=640`） | `_ctxmode-ref/src/core/contracts/constants.ts:16-43` |
| PostToolUse 替换流程 | `_ctxmode-ref/src/core/hooks/dispatch.ts:497`（`postToolUse`） |
| SQLite schema（`events`/`sources`/FTS5 `chunks`/三元 `chunks_tri`/`line_units`） | `_ctxmode-ref/src/core/store/schema.ts:29,51,66,113,126` |
| 压缩后状态块（整行不截断、硬字节预算、BM25+MMR） | `_ctxmode-ref/src/core/compaction/recall.ts`、`render.ts`、`score.ts`、`candidates.ts` |
| 检索/取回/统计/清理/自检工具 | `_ctxmode-ref/src/core/tools/search.ts`、`resume.ts`、`stats.ts`、`purge.ts`、`doctor.ts` |
| 分块与文本提取 | `_ctxmode-ref/src/core/index/chunk.ts`、`html-text.ts` |
| Protect 策略（PreToolUse 检查 shell/读/写/fetch） | `_ctxmode-ref/src/core/policy/decide.ts`、`read-deny.ts` |
| 多代理 hook/MCP 适配层（**不搬**） | `_ctxmode-ref/plugins/claude-code/server.mjs`、`hook.mjs`、`hooks/*.json` |

## 3. 数据存储设计

- **engram 库不动**：`$DSH_HOME/engram/*.db` 保持只读/由 engram 管理。
- 新库：`path.join(dshHome(), 're-session', 'archive.db')`，首次打开 `mkdirSync(..., { recursive: true })`。
- `node:sqlite` 的 `DatabaseSync`（`src/browse.js:39` 先例），`PRAGMA journal_mode=WAL`，`PRAGMA user_version` 记 schema 版本（初始 1）。

### 3.1 表结构（草案）

```sql
CREATE TABLE IF NOT EXISTS archived_output (
  id          TEXT PRIMARY KEY,      -- 归档 id
  session_id  TEXT NOT NULL,
  tool_name   TEXT NOT NULL,
  call_id     TEXT,                  -- 若 exec 有 call id
  created_at  INTEGER NOT NULL,      -- epoch ms
  byte_size   INTEGER NOT NULL,      -- 原文 UTF-8 字节数
  replaced    INTEGER NOT NULL,      -- 1=已替换成指针；0=只入索引未替换
  content     TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_archived_output_session ON archived_output(session_id, created_at DESC);

-- 分块表：长输出按 ~4 KiB 切块，供 BM25/片段检索；get 仍按 id 取全文
CREATE TABLE IF NOT EXISTS archived_output_chunk (
  chunk_id    INTEGER PRIMARY KEY,
  output_id   TEXT NOT NULL REFERENCES archived_output(id) ON DELETE CASCADE,
  ord         INTEGER NOT NULL,
  byte_offset INTEGER NOT NULL,
  text        TEXT NOT NULL
);

-- FTS 索引：chunk 文本，trigram 支持中文子串（>=3 字符）；1-2 字符回退 instr()
CREATE VIRTUAL TABLE IF NOT EXISTS archived_output_fts USING fts5(
  text,
  content = 'archived_output_chunk',
  content_rowid = 'chunk_id',
  tokenize = 'trigram'
);
```

- 写入/删除/级联手工在同一事务内同步 FTS（或使用触发器；实现统一）。
- 1–2 字符查询回退 `instr()`；回退分支必须显式，禁止返回空冒充无结果。

### 3.2 状态/决策日志表（供状态块与 Handoff）

```sql
CREATE TABLE IF NOT EXISTS journal (
  id          INTEGER PRIMARY KEY,
  session_id  TEXT NOT NULL,
  seq         INTEGER,               -- 来源会话事件 seq（可空）
  kind        TEXT NOT NULL,         -- decision | file | error | pending | checkpoint | archive
  content     TEXT NOT NULL,
  created_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_journal_session ON journal(session_id, created_at);
```

- 用途：记录从会话事件抽取的决策/文件/错误/待办，以及归档发生的检查点；状态块注入、Handoff 都从这里（或直接从会话事件）取候选。
- 可以由会话日志派生，按 `session_id`/`seq` 去重；来源可追溯。

### 3.3 会话全文索引（全量搜索）

```sql
CREATE TABLE IF NOT EXISTS session_doc (
  id          INTEGER PRIMARY KEY,
  session_id  TEXT NOT NULL,
  event_seq   INTEGER NOT NULL,
  kind        TEXT NOT NULL,         -- user | assistant | tool_result | tool_call
  text        TEXT NOT NULL,
  created_at  INTEGER NOT NULL,
  UNIQUE(session_id, event_seq, kind)
);
CREATE VIRTUAL TABLE IF NOT EXISTS session_fts USING fts5(
  text, content='session_doc', content_rowid='id', tokenize='trigram'
);
```

- 增量索引：按会话日志文件 size/mtime 记 checkpoint，只追加新事件；重建可清空后重扫。
- 工具输出全文已经在 `archived_output`，避免重复索引大内容；`session_doc` 可只存 `tool_result` 的摘要/指针或仅存事件文本中较短部分。实现时确定去重规则。

## 4. 模块与改动清单

### 4.1 新增 `src/archive-db.js`

职责：打开/建表/迁移、插入原文、分块、FTS 读写、按 id 分页取回、检索（chunk 级 BM25 + 片段）、列表、统计、删除、容量清理。

- 配置：`thresholdBytes`（默认 8192）、`maxStoreBytes`（单条默认 32 MiB）、`maxDbBytes`（可选容量上限）、`retentionDays`（可选）。
- `get(id, { offset, limit })`：按字符分页，单次 ≤16 KiB，返回 `totalChars`。
- `search(query, { limit, sessionId })`：返回命中 chunk 的 `{ id, tool, bytes, createdAt, ord, byteOffset, snippet }`；整条响应 ≤16 KiB。
- `list` / `stats` / `remove(id)`。
- 所有 SQL 参数化；错误原样抛出，由上层显式记录/展示。

### 4.2 新增 `src/output-archive.js`

职责：安装 `tools/post-execute`，注册 `re_session_archive` agent 工具，处理 agent 工具的 search/get/list/stats。

**post-execute 流程**：

1. 读 settings（`controls.read().outputArchive`；读失败 → logger.error，`next()` 放行）。
2. 未启用 → `next()`。
3. `const decision = await next()`；`decision.kind !== 'accept'` → 原样返回（尊重其他插件阻断）。
4. 生效内容 `effective = decision.content ?? result.content`；`isError = result.isError`。
5. 跳过：`isError`；`exec.name === 're_session_archive'`；内容含非 `text` 块；`todo_write`/`present`/`ask_user_question`。
6. 提取文本（text 块用 `\n` 连接），计算 UTF-8 字节数。
7. **所有成功输出**都入 `archived_output`（小输出 `replaced=0` 只入索引，仍返回原文）；仅字节数 > `thresholdBytes` 时：
   - 写入/分块/FTS 成功 → 返回 `{ kind:'accept', content:[pointer] }`（保留 `decision.additionalContexts` 等其它字段）；
   - 写入失败 → `logger.error` 记录错误+工具+会话+字节数；返回原始 `decision`；状态错误进面板（不静默）。
8. 小输出入库失败也同上：保留原文 + 记错误，不能假装索引成功。

**指针文本**：

```text
[re-session 输出归档] 工具 %TOOL% 的输出共 %BYTES% 字节，完整内容已归档，id=%ID%。
取回全文：调用 re_session_archive，参数 {"action":"get","id":"%ID%"}（可分页）。
检索归档：调用 re_session_archive，参数 {"action":"search","query":"<关键词>"}。
```

**agent 工具 `re_session_archive`**（`ctx.inject(['tools'], ...)` 注册，保证只装一次）：

- `action: "search" | "get" | "list" | "stats"`。
- `search`: `query` 必填、`limit` 默认 5/上限 20、可选 `sessionId`；返回片段列表（每条 snippet ≤500 字符，整条 ≤16 KiB）。
- `get`: `id` 必填、`offset` 默认 0、`limit` 默认 8192/上限 16384。
- `list`: `limit` 默认 10/上限 50，不含全文。
- `stats`: 条数、总字节、会话数、库路径。
- 失败返回明确 `Error: ...`，不吞错。

**配置默认值**（`controls-store.js` 新增 `outputArchive` 段）：

```js
outputArchive: {
  enabled: true,
  thresholdBytes: 8192,      // 最小 1024，最大 1 MiB
  maxStoreBytes: 33554432,   // 32 MiB
  maxDbBytes: 0,             // 0=不限制
  retentionDays: 0           // 0=不自动清理
}
```

### 4.3 新增 `src/recall.js` + 状态块注入（P0，防遗忘核心）

职责：生成 ≤2 KiB 确定性状态块，并在归档/压缩后推给下一步。

- 候选来源：会话事件（用户消息、助手消息、工具调用/结果、`compaction/summary`）、`journal` 表、`archived_output` 元数据、当前会话的待办/最近报错/改过的文件。
- 选择：对下一条用户消息做 BM25 相关度打分 + MMR 去冗余；按 section（决策/文件/错误/待办/归档指针）分配预算；整行不截断，超过预算的条目只留指针（如归档 id）；总字节 ≤2048。
- 注入时机：
  - 本插件归档截断完成后（`archive.js` 末尾）：调用注入，使下一步看到状态块；
  - DSH 原生压缩完成后：需在实现前用探针确认可监听的时机（`compaction/end` 事件/`agent/pre-step` 检测上次压缩 seq），不猜，验证后定；
  - 注入前记录已注入的 marker（session+seq），避免重复注入。
- 注入方式：优先 `agent.inject()`（`agent/inbox/spliced` 可回放）；若与请求构造时序冲突，改用会话内追加一条明确标注的状态消息（实现前验证，不静默失败）。
- 状态块固定头尾标记（如 `[re-session 状态块]...[/re-session 状态块]`），内容含恢复入口（`re_session_archive` / Handoff 文件路径）。

### 4.4 修改 `src/extract.js`（Handoff 必须覆盖新数据）

**Handoff 的数据源固定为三处，都要读**：
1. 会话日志（`$DSH_HOME/sessions/**`，现有 `readSessionEvents`）；
2. engram 库（`$DSH_HOME/engram/*.db`，现有 `queryEngram`，只读）；
3. 新归档库（`$DSH_HOME/re-session/archive.db`，只读打开，新加）。

原来的 engram 读取保留，不回退；新增的第三处只读，不写。只读意思是不改 archive.db；Handoff 永远不修改任何库。

**用户指出的问题**：现有 Handoff 只记会话日志 + engram，新能力记录的归档输出、状态候选会丢，必须改。

- 新增 Handoff 读取 `archive.db`（只读打开）：
  - `buildHandoff` / `buildHandoffFromEvents` 增加 `archive` 选项或按 `sessionId` 直接读库；
  - 新增章节：
    - `## 8. 工具输出归档（本会话）`：最近/最大的归档条目（id、工具、字节、时间、短片段 ≤200 字符、是否已替换），上限约 20 条，总数统计；提示全文用 `re_session_archive` 或库路径回查；
    - `## 9. 状态与决策日志`：从 `journal` / 状态候选生成的决策、文件、错误、待办摘要（与注入状态块同源，保证交接时那份“记住的东西”不丢）。
  - 阅读错误（库不存在/损坏）必须显式显示“未读取归档库：原因”，不能静默当空。
- `index.js` 生成 Handoff 时传入 sessionId；`renderEngramSection` 仍是第 7 节，归档章节随后。
- Handoff 面板可加开关“附带工具输出归档索引”，默认开。

### 4.5 会话日志/用户消息全文检索（P1）

- 新增 `src/session-search.js`：增量索引 `$DSH_HOME/sessions/**/session.v4.jsonl.zstd` 到 `session_fts`（先复用 `src/extract.js` 的解压/解析）；按文件 size/mtime 增量；索引事件：用户消息、助手文本、工具调用名/摘要、工具结果短文本（大文本交给 archive）。
- agent 工具 `re_session_archive` 加动作 `searchSessions`（或独立工具 `re_session_search`）；面板「归档」页签加“搜索历史会话”。
- 权限/隐私：只读 `$DSH_HOME`；索引内容不外传；`doctor` 显示索引大小；清理/重建入口。

### 4.6 分块检索与 BM25/MMR（P1）

- archive-db 按 ~4 KiB 分块（尽量按行/段落边界，块不丢字节，保留 `byte_offset`）。
- 检索：FTS5 trigram/BM25 排序 chunk，返回片段 + id/偏移；对多命中做 MMR 去冗余。
- 取回全文仍按 id + offset/limit。

### 4.7 旧图片折叠（P1，需先验证）

- context-mode 的 Active Context：超出保留窗口的旧图片变成短文本备注。
- DSH 侧实现候选：
  - 在 `agent/pre-step` 检测即将出站的旧图片并替换为文本备注（需验证能否改写 `decision.messages`；现 `guard-plugin.js:8-10` 注释称 messages 不可改写，冲突，必须先做最小探针验证）；
  - 或在 `tools/post-execute` 对图片结果按规则直接存归档+文本备注（只影响新结果）；
  - 若 DSH 机制不允许改写历史图片，则在规划中明确限制并保留“不做”的结论，不静默降级。
- 配置：`imageFold: { enabled, keepRecentImages, keepRecentRounds }`。

### 4.8 Protect 工具防火墙（P1）

- 借鉴 context-mode `src/core/policy/decide.ts`、`read-deny.ts`：在 `tools/pre-execute` 按命令/路径/操作做 allow/ask/deny 策略（shell 命令、文件读写的敏感路径、web fetch、MCP 调用）。
- 配置段 `protect: { enabled: false, denyPaths: [], denyCommands: [], askCommands: [] }`（默认关闭，显式开关；用户启用后界面明确显示“Protect 已启用”）。
- 命中时返回带原因的 deny/ask；记录日志（不静默）。
- 仅做策略层；真正沙箱由 DSH 权限系统负责。

### 4.9 Doctor 自检（P1）

- 按 context-mode `src/core/tools/doctor.ts`：检查 `archive.db` 可读写、schema 版本、FTS5 可用、post-execute 监听已装、agent 工具已注册、状态注入 hook 已装、最近错误；每项 PASS/FAIL + 修复建议。
- 面板「归档/设置」里放“自检”按钮，或新增状态行；不自动改系统。

### 4.10 规则注入长度上限（P1）

- `src/prompt-rules.js` 的 `buildText()` 设 4096 字符硬上限：超限时按现有规则截断到上限并展示明确警告（或禁止保存并报错，实现前二选一，建议告警+截断并显示丢弃文本），不静默。

### 4.11 新增 `src/code-mode.js`（Code Mode 执行，额外省 token）

借鉴 context-mode 的 `src/core/tools/execute.ts`、`src/core/sandbox/spawn.ts`、`kill.ts`、`runtimes.ts`，在插件里注册一个 agent 工具 `re_session_execute`（不能用保留名 `run_code`）。

- **参数**：`language`（`shell` | `powershell` | `javascript` | `typescript` | `python`）、`code`（必填）或 `command`、`intent`（可选，说明要算什么）、`timeoutMs`（默认 120000，上限 600000）、`cwd`（可选，默认当前会话工作目录/进程 cwd）。
- **执行**：把脚本写到临时目录（`$DSH_HOME/re-session/tmp`），用 `node:child_process.spawn` 启动对应运行时；脚本退出后清理临时目录（失败也清理）。不信任 `PATH` 猜测语言时，运行前明确报“找不到运行时”，不静默失败。
- **环境**：继承用户环境，但移除 preload 类变量（如 `NODE_OPTIONS`），与 context-mode 一致。
- **输出**：只把 stdout/stderr 带回，单次返回上限 16 KiB；超过时说明已截断并给归档 id（完整 stdout/stderr 进入 `archive.db`，由 post-execute 归档/指针机制接管）。退出码非 0 作为失败结果显式返回，保留 stderr 摘要，不吞错。
- **超时/终止**：超时或取消时杀整个进程树（Windows `taskkill /F /T /PID`，POSIX 杀进程组），并说明 killed=timeout。
- **安全边界**：脚本以当前用户身份执行，可访问本机文件/网络；和现有 shell 工具同一信任级别，不是隔离沙箱。默认可用，配置 `codeMode: { enabled: true, timeoutMs: 120000, maxReturnBytes: 16384 }`，面板可关闭；启用时在工具描述和 README 明写风险。
- **与现有压缩的关系**：只是新增一个工具；其大输出仍走同一 `tools/post-execute` 归档/指针链路，不修改 `archive.js` 的压缩替换流程，也不改 `guard-plugin.js` 的 token 守卫。
- **测试**：selfcheck 用简单脚本验证 stdout 截断、非零退出、超时杀进程、运行时缺失报错；临时目录清理断言。

### 4.12 修改 `index.js`、`typert.*`、`client.js`、locale、package.json、文档

- `index.js`：安装 output-archive、recall（注入）、session-search（可选）；新增 Remote 方法：`archiveList` / `archiveGet` / `archiveSearch` / `archiveStats` / `archiveRemove` / `outputArchive` 读写设置 / `sessionSearch` / `doctor`；所有方法明确错误返回。
- `typert.host.js` / `typert.remote-client.js`：同步所有新方法（严格 schema、非空字符串校验），跑 `src/manifest.check.mjs`。
- `client.js`：新增「归档」页签：列表（时间/工具/大小/会话）、搜索、分页、取回全文（分页展示）、删除、统计、错误状态、开关/阈值设置；「历史会话」搜索结果入口；设置页签加 Protect/图片折叠/规则上限提示；locale zh/en 全部新文案。
- `package.json`：`peerDependencies` 加 `@deepseek-ai/dsh-tools`（若用 `defineTool`）；版本升 `1.1.0`。
- `README.md`、`CHANGES.md`：新库位置、开关、隐私、清理/卸载残留。

## 5. 失败可见（硬要求）

- 归档/索引写库失败：工具输出原样返回；`logger.error` 写清错误+工具+会话+字节数；面板状态显示错误。
- 搜索/取回失败：明确错误；不返回空数组冒充“无结果”。
- FTS 短词回退显式分支；不 catch 后返回空。
- 状态块注入失败：记录错误到面板/日志，不悄悄省略；下轮可重试或显示未注入。
- 关闭开关时不执行、不改结果，面板显示关闭状态。
- Handoff 读归档库失败：文档里明示失败原因，不静默省略章节。

## 6. 实施顺序（全部开发完再测试）

1. `src/archive-db.js`：建库、表、FTS、分块、CRUD、检索、分页。
2. `src/output-archive.js`：post-execute、agent 工具、状态/错误。
3. `src/recall.js`：候选抽取、评分/预算、状态块渲染、注入安装。
4. `src/extract.js` + `index.js`：Handoff 接入归档/状态；新 Remote；配置段。
5. `src/session-search.js`（增量索引+搜索）。
6. `src/policy/protect.js`（或 `src/protect.js`）、doctor、prompt-rules 上限、图片折叠（先探针）、`src/code-mode.js`。
7. `client.js` 页签/设置/文案；`typert.*` manifest；`package.json`。
8. `README.md` / `CHANGES.md`。
9. 自检脚本（assert，无框架）：`archive-db.selfcheck.mjs`、`output-archive.selfcheck.mjs`、`recall.selfcheck.mjs`、`handoff-archive.selfcheck.mjs`、`protect.selfcheck.mjs`、`doctor.selfcheck.mjs`；用临时目录 DB，不写真实 `$DSH_HOME`。
10. 手动验收（本地 link profile，重启/刷新后）。

## 7. 验收标准

- 大成功输出（> `thresholdBytes`）变指针；全文完整存 `$DSH_HOME/re-session/archive.db`，按 id 分页取回后与原文字节数一致。
- 小成功输出不替换但入索引可搜；`isError`、含非文本块、`re_session_archive` 自身、跳过工具不替换。
- 归档失败保留原结果，日志与面板有明确错误。
- 归档/压缩后下一步出现 ≤2 KiB 状态块（含关键决策/文件/错误/待办/归档指针），整行不截断，重复不重复注入。
- Handoff 文档包含工具输出归档章节与状态日志章节，且明示库路径/id；读库失败有原因。
- 历史会话/用户消息全文搜索能命中；增量索引不重复。
- Protect 开关生效（deny/ask 带原因），关闭时无影响；doctor 输出各检查结果；规则文本长度上限生效且提示。
- Code Mode：`re_session_execute` 能跑对应语言、返回 stdout/stderr、非零退出显式失败、超时杀进程树、运行时缺失明确报错；大输出被 post-execute 归档；原有压缩/归档流程测试仍全部通过。
- `src/manifest.check.mjs` 通过；所有 selfcheck pass；手动验收全通过。
- 不读写 `$DSH_HOME/engram/*.db`（diff 无 engram DB 写入）。

## 8. 对照 context-mode 能力复核

| context-mode 能力 | 本规划覆盖 | 说明 |
|---|---|---|
| 大工具输出外置成指针 | ✅ P0 | `tools/post-execute` + `archive.db` |
| 全文按关键词检索 | ✅ P0/P1 | 分块 FTS5 + agent 工具 + 面板 |
| 压缩后自动回灌状态块（push not pull） | ✅ P0（新增） | `src/recall.js` + 注入 |
| 所有成功工具输出入索引 | ✅ P0（新增） | 小的只索引不替换 |
| 会话日志/用户消息全文检索 | ✅ P1（新增） | `session-search.js` |
| 历史输出分块 + BM25/MMR | ✅ P1（新增） | 分块表 + 评分 |
| 旧轮次摘要替换 | ✅ 现有 | `archive.js` compaction/summary |
| 跨会话交接 | ✅ 现有 + 修改 | 接入归档库/状态日志 |
| 记忆库 | ✅ 现有 engram | 不合并库 |
| Tool schema 裁剪 | ⚠️ 简化 | 只新增一个带 action 的工具 |
| Prompt caching / cache marks | ❌ 不做 | 宿主/provider 层 |
| Active Context（窗口大小/旧图片折叠） | ⚠️ P1 图片折叠（先验证） | 窗口大小由现有 tokenGuard/archive 覆盖 |
| Instructions 长度上限 | ✅ P1（新增） | 4096 字符上限 + 提示 |
| Protect 工具防火墙 | ✅ P1（新增） | 策略层 deny/ask，默认关闭 |
| doctor/stats/purge | ✅ P1（新增 doctor；stats/remove 在 P0） | 自检 + 清理 |
| Code Mode 执行 | ✅ P1（新增，见 4.11） | `re_session_execute` 工具；额外省 token，接入现有归档链路 |
| MCP / 会话重建 | ❌ 不搬 | DSH hook 体系不同；Handoff 已覆盖交接 |

## 9. Code Mode 设计说明（已纳入范围）

- 原理：模型发给工具的不是数据本身，而是一段短脚本；脚本在本地执行并读取大文件/大输出，只把**聚合后的结果**打印回上下文。例如读 5000 条 JSON（约 1 MB）只回 254 字节。
- 它是 context-mode 的**第二个省 token 机制**，与“大工具输出外置”并列、互补：外置管“工具结果太大”，Code Mode 管“本来要读很多数据但只需结论”。
- 设计见 4.11：`re_session_execute` + `src/code-mode.js`；支持 shell/powershell/javascript/typescript/python；临时目录、超时杀进程树、输出上限 16 KiB、大输出走归档指针；不改现有压缩/归档逻辑。
- 安全边界：代码以当前用户执行，可访问文件/网络，等同 shell 工具；配置可关闭，README 明写。
- DSH 原生是否已在其他 profile 提供 `run_code`/PTC 未验证，但本方案不依赖它，自己注册 `re_session_execute`。

## 10. 待验证项（实现前用探针确认，不猜）

1. `agent/inject()` 在 `agent/pre-step`/压缩完成后注入的时序是否影响当前请求的构建；否则改用会话追加消息。
2. DSH 原生压缩（非本插件 archive）的完成时机/事件是否可监听。
3. `agent/pre-step` 是否能改写 `decision.messages` 里的旧图片（`guard-plugin.js` 注释称 messages 不可改写，需实测）。
4. 会话日志增量索引的格式与性能（`.zstd` 帧读取已有 `src/extract.js`）。
5. `tools/post-execute` 的 `exec` 是否带 `callId`（没有则用生成 id）。

## 11. 参考实现备注

- context-mode 直接替换触发值 4096 字节；本规划默认 8192（可调）。
- 取回/检索响应上限 16 KiB，避免二次爆上下文。
- 状态块预算按字节 2048、整行不截断、按 section 打分。
- 许可证按用户说明先不处理；以后对外发布再复核 ELv2 与 MIT 的兼容性。
