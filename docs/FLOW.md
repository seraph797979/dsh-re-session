# dsh-re-session 工作流程：Agent ↔ 大模型交互中，各项功能接在哪

> 图例：`[原有]` = 插件原有机制；`[新增]` = 本次对照 context-mode 移植接入的机制。
> 代码行号以当前文件为准；改代码后行号可能移动，函数名仍可查。
> 测试日志：控制文件 `$DSH_HOME/re-session-controls.json` 的 `trace.enabled`（面板「归档」页签「测试日志」）。开启后每个点写 `[re-session-trace] <point> {json}`，未触发分支也会记录判断；默认关闭。

## 1. 总览（一轮对话的主循环）

```
用户发消息
  │
  ▼
① 组装系统提示词
  [原有] 规则注入（prompt-rules）
  [新增] 规则文本硬上限 4096 字符，超限截断并告警
  │
  ▼
② agent/pre-step（每次请求前都会跑）
  [原有] Token 守卫：超限时自动归档，再超限就阻断本轮（guard-plugin）；有图片时只统计文字，
         图片块不计入守卫（无图片时沿用 tokenMeter 测量）
  [原有] 空转守卫：回合/重复调用状态维护（loop-guard）
  [新增] 状态块检测：上次归档/压缩后没注入过 → agent.inject(≤2 KiB 状态块)（recall）
  [新增] 旧图片折叠（默认关闭）：把超出保留窗口的图片块换成文本备注（image-fold）
  │
  ▼
③ 发送给大模型（messages + tools）
  │  流式返回：空转守卫监听 assistant-stream，纯思考超时/过长就取消当前活动
  ▼
④ 模型产出：文本回答（结束） 或 工具调用
  │
  ▼
⑤ 工具执行前：tools/pre-execute
  [原有] 空转守卫：相同调用/目标重复、单轮次数/时长超限 → deny
  [新增] 自动重定向（默认开）：整文件 read > 16KB、大文件 shell/PowerShell dump、
         curl/wget 输出正文、内联 HTTP、构建命令、web_fetch → deny 并提示用 re_session_execute
  [新增] Protect（默认关闭）：按路径/命令规则 deny 或 ask
  │
  ▼
⑥ 工具执行（工具本体产生结果）
  ▼
⑦ 工具执行后：tools/post-execute
  [新增] 输出归档：
       - 所有成功文本结果 → 写入 archive.db（FTS 索引）
       - 字节数超过阈值（默认 8192）→ 结果替换成短指针（含归档 id）
       - 小输出不改正文，只入索引
       - 入库失败 → 保留原结果 + 记错误
  [原有] 空转守卫：记账、暂停时长、成功改文件后清重复计数
  │
  ▼
⑧ 结果回到模型 → 模型继续下一步（嵌套请求）
       → 回到 ②，直到模型给出最终文本或用户打断
```

## 2. 展开各接入点

### ① 系统提示词组装
- **原有**：`src/prompt-rules.js` 用 `systemPrompt.section()` 动态注入勾选的规则。
- **新增**：同一函数 `buildText()` 里超过 `4096` 字符截断，并写入 `status.warnings`，面板可见。

### ② `agent/pre-step`
- **原有 Token 守卫**（`src/guard-plugin.js`）：
  - 顶层 step 先尝试自动归档（`runArchive`），再量 token；超限阻断并给出压缩/交接两条出路。
- **原有空转守卫**（`src/loop-guard.js`）：按 `turn` 重置回合状态；用户消息到来时清重复计数。
- **新增状态块**（`src/recall.js`）：
  - 扫描会话事件里最近一次 `compaction/end` 或 `compaction/summary`；
  - 如果该压缩事件之后没有 `[re-session 状态块]` 标记，就用 `rowsFromEvents()` 把用户消息、改文件、报错转成 context-mode 的 `StateRow`，复用搬来的 `buildCandidates`/`scoreCandidates` 排序、按 2048 字节预算渲染块；
  - 通过 `agent.inject()` 排进下一步；同一压缩事件只注入一次。
- **新增旧图片折叠**（`src/image-fold.js`，默认关闭）：
  - 在 `next()` 返回的 `enter` 决策里，把保留窗口之外的 `image` 块替换成文本备注；保留窗口内图片不动。

### ④→⑤ 工具执行前 `tools/pre-execute`
- **原有空转守卫**（`src/loop-guard.js`）：相同调用/目标超过阈值、单轮工具数/时长超限 → `{kind:'deny'}`。
- **新增 Protect**（`src/protect.js`，默认关闭）：按 `denyPaths` / `denyCommands` / `askCommands` 匹配工具参数里的路径/命令 → deny / ask；每次命中写日志。

### ⑦ 工具执行后 `tools/post-execute`
- **新增输出归档**（`src/output-archive.js`）：
  - 只处理成功结果、纯文本块；跳过 `re_session_archive`、`todo_write`、`present`、`ask_user_question`；
  - 所有成功输出写入 `archive.db`（元数据 + 分块 + FTS5）；
  - 超过阈值 → `content` 换成指针，模型看到的是 id 和取回方式；
  - 写库失败 → 保留原始结果，`logger.error` + 面板 `status.errors` 可见。
- **原有空转守卫**（`src/loop-guard.js`）：本点只记账，不改结果。

### 模型主动使用的新工具
- **`re_session_archive`**（`src/output-archive.js`）：`search` / `get` / `list` / `stats`，从 `archive.db` 取回或检索；自身输出不会被再次归档。
- **`re_session_execute`**（`src/code-mode.js`）：Code Mode。把脚本写到 `$DSH_HOME/re-session/tmp`，用搬来的 `spawn`/`runtimes`/`kill` 运行（shell/powershell/javascript/typescript/python），只返回打印结果；超时杀进程树；大输出再经 ⑦ 归档成指针。

### 归档/压缩发生时（旧轮次替换）
- **原有**（`src/archive.js`）：把旧的会话 surface 轮次替换为 `compaction/summary` 检查点摘要；可选写入 engram、写 Handoff 文件。
- **联动新增**：压缩事件写入后，下一次 ② 的 `recall` 检测到它，自动注入状态块。

## 3. 面板/离线路径（不进主循环）

- **Handoff 生成**（`index.js` `generate()`）读三处：
  1. 会话日志 `$DSH_HOME/sessions/**`（原有）
  2. engram 库 `$DSH_HOME/engram/*.db`（原有）
  3. 归档库 `$DSH_HOME/re-session/archive.db`（新增，只读）：
     - 第 8 节：本会话最近归档工具输出（id/工具/字节/预览）
     - 第 9 节：状态块同源候选（决策/文件/报错/归档指针）
- **面板「归档」页签**（`client.js` → `reSession` Remote）：列表、关键字搜索、按 id 分页取回、删除、清理、会话索引/历史搜索、归档设置、自检。
- **历史会话搜索**（`src/session-search.js`）：增量扫描会话日志写入 `session_doc` + FTS5，与归档库同一个 SQLite 文件。
- **Doctor**（`src/doctor.js`）：逐项检查各 hook/工具/DB 状态，显示 PASS/FAIL 与建议。

## 4. 两个 SQLite 库的关系

| 库 | 路径 | 谁写 | 用途 |
|---|---|---|---|
| engram | `$DSH_HOME/engram/*.db` | `@kenz1117/dsh-engram`（本插件只读/经其能力写入） | 长期记忆 |
| re-session 归档 | `$DSH_HOME/re-session/archive.db` | 本插件 | 工具输出归档、分块 FTS、会话日志索引 |

两库独立，互不读写对方的表。

## 5. 一张表：哪些是原有、哪些是新接入

| 机制 | 接入点 | 原有/新增 | 文件 |
|---|---|---|---|
| Token 守卫 + 自动/手动归档截断 | `agent/pre-step`、面板 | 原有 | `src/guard-plugin.js`、`src/archive.js` |
| 空转守卫 | `tools/pre-execute`、`tools/post-execute`、`agent/pre-step`、`agent/assistant-stream` | 原有 | `src/loop-guard.js` |
| 规则注入 | 系统提示词组装 | 原有（新增 4096 字符上限） | `src/prompt-rules.js` |
| 大输出外置成指针 | `tools/post-execute` | 新增（对照 context-mode 移植） | `src/output-archive.js`、`src/archive-db.js` |
| 归档检索/取回 | Agent 工具 `re_session_archive` | 新增 | `src/output-archive.js` |
| 压缩后状态块注入 | `agent/pre-step` + `agent.inject()` | 新增（复用搬来的 compaction 模块） | `src/recall.js`、`src/vendor/context-mode/compaction/` |
| Code Mode 执行 | Agent 工具 `re_session_execute` | 新增（复用搬来的 sandbox 模块） | `src/code-mode.js`、`src/vendor/context-mode/sandbox/` |
| 历史会话全文搜索 | 面板 + `reSession` Remote | 新增 | `src/session-search.js` |
| Protect 防火墙 | `tools/pre-execute` | 新增（默认关闭） | `src/protect.js` |
| 旧图片折叠 | `agent/pre-step` | 新增（默认关闭） | `src/image-fold.js` |
| Doctor 自检 | 面板 | 新增 | `src/doctor.js` |
| Handoff 读归档库/状态日志 | 面板生成 Handoff | 新增（原有日志+engram 保留） | `src/handoff-archive.js` |
