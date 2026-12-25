# dsh-engram-handoff 改动清单

> 更新：2026-12-14 晚。上一版（16:40Z）导致 DSH 进修复页，根因见第 6 节。

## 1. 这个插件是干什么的

侧栏底部「⚡ Engram 交接」按钮 → 全屏三 Tab 面板：

- **Tab 1 Handoff**：选会话 → 从 JSONL 日志 + engram 库机械抽取交接文档 → 写盘 → 就地预览。不调大模型。
- **Tab 2 设置**：出站 token 守卫，阈值 / 实时测量 / 待处理阻断。
- **Tab 3 记忆库**：浏览、改、删、新增 engram 条目。

实测：11.1 MB 日志（17,350 事件 / 34.3 MB 解码文本）→ 13.2 KB handoff，压缩比 2599:1。

## 2. 文件

包目录：`C:\Users\lotha\Documents\deepseek-harness\default-workspace\dsh-engram-handoff\`

| 文件 | 作用 |
|---|---|
| `index.js` | Host 半。`HandoffWidget extends TypertRemoteService`，暴露 7 个方法：`listSessions` / `generate` / `read` / `info` / `listMemory` / `writeMemory` / `tokenGuard`。 |
| `typert.host.js` | 手写 typert manifest（生成器 `@deepseek-ai/dsh-typert-generator` 未随安装包发布）。`TYPERT = { package, face:'host', schemas, invocations, model }`。 |
| `typert.remote-client.js` | 同一份 spec 的客户端面，导出 `TYPERT_REMOTE`，**无 `face`**。 |
| `client.js` | 浏览器半。三 Tab UI，注册 `sidebar.footer.action`（按钮）+ `shell.overlay`（面板）。 |
| `src/extract.js` | 抽取引擎。多帧 zstd 解压、事件解析、决策/文件/报错/待办抽取、engram 只读查询。 |
| `src/browse.js` | 记忆库读写。`listNodes` / `updateNode` / `deleteNode` / `addNode`，写入同步 FTS。 |
| `src/guard.js` | 阈值纯逻辑：`normalizeLimits` / `classify` / `TokenGuardBlockedError`。 |
| `src/guard-plugin.js` | 守卫本体。装 `agent/pre-step` 钩子，超硬阈值抛错阻断。 |
| `src/ledger.js` | 每会话最近测量、告警、待处理阻断（仅内存，最多 50 会话）。 |
| `src/extract.selfcheck.mjs` | 抽取引擎自检（真实日志）。 |
| `src/guard.selfcheck.mjs` | 阈值逻辑 + 记忆库读写自检（7 项）。 |
| `src/guard.behavior.check.mjs` | 守卫拦截行为自检（7 项，含"缺 meter 必须报警"）。 |
| `src/manifest.check.mjs` | 用 loader 自己的 `validateTypertManifest` 校验 manifest。 |
| `cordis.patch.yml` | `- insert: [{ id: engram-handoff, name: dsh-engram-handoff }]` |
| `docs/DETAIL.md` | 插件详情页。 |

## 3. 自检怎么跑

```powershell
$n = "C:\Users\lotha\AppData\Local\Programs\DSH NEXT\resources\runtime\x64\primary-runtime\dependencies\node\bin\node.exe"
cd C:\Users\lotha\Documents\deepseek-harness\default-workspace\dsh-engram-handoff
& $n src\extract.selfcheck.mjs         # 2599:1，17350 事件，7 条 engram
& $n src\guard.selfcheck.mjs           # checks: 7
& $n src\guard.behavior.check.mjs      # checks: 7
```

## 4. 备份

`C:\Users\lotha\Documents\deepseek-harness\default-workspace\_restart-backup\`（16:37 之前的快照）。
profile 修复前的配置在 `C:\Users\lotha\.dsh\recovery\1797240650131-2b41ae5d-064e-499a-ace5-23f076ecb3a0\`。

## 5. 关键技术事实（踩坑记录）

**① 多帧 zstd —— 必须逐帧解。**
`session.v4.jsonl.zstd` 是多个 zstd frame 拼接。一次性解压只得到 1 个事件（头部）。扫 magic `28 b5 2f fd` 逐帧解，同一文件得到 17,350 个事件。

**② 事件结构。** `{ type, seq, time, data }`：
- `user/message` → `data.content[]`，`type:"text"`；`data.source.kind` 非 `user` 的是系统注入，要过滤
- `assistant/message` → `data.message.content[]`，工具块 `type:"tool-call"`，`arguments` 是 JSON 字符串
- `tool/call` → `data.name`，`data.arguments` 也是 JSON 字符串
- `tool/result` → `data.content[]`，失败标记 `isError`
- `todo/write` → 独立事件类型，`data.todos[]`
- `compaction/summary` → 压缩摘要事件

**③ `ctx.remote` 不给第三方用。** 第三方走 `@deepseek-ai/dsh-typert-loader`：它扫描 Loader 条目，发现包 `exports` 里有 `"./typert"` 就 import，用 `validateTypertManifest()` 校验，再注册进 `ctx.typert`。

**④ manifest 校验的硬字段（`dsh-typert-loader/src/index.ts`）：**
- `manifest.package` 必须等于包名
- `manifest.face` 必须 `=== 'host'`
- `manifest.schemas` 必须是数组
- `model.services[].{tags:数组, key, exportName, members[].{name, signature, kind∈MEMBER_KINDS}}`
- `invocations` 必须是数组，每项过 `requireInvocation`：`{id, service, namespace, method}` 非空；`invocation.kind ∈ {direct, context}`
- **`parameters[].source` 必须是 `'json'` 或 `'lookup'`** ← 见第 6 节

**⑤ codec 要求**：`mode === 'strict'`、`typeSymbol` 非空、`create()` 是函数、`description` 若是则字符串、`jsonSchema` 若是则对象。

**⑥ `createTypertRemoteInfo(spec, zod)`** 生成的 descriptor 字段：`service, description, invocation, parameters, result, id, namespace, method, input, invoke`。但**它不会补 `parameters[].source`**。

**⑦ `sidebar.footer.action` 会被侧栏裁剪**（`SidebarRoot.tsx` 注释 "the sliding column clips it"）。所以按钮只翻转共享状态，面板注册到 `shell.overlay`。

**⑧ workspace 目录名编码有损。** 权威来源是日志头部事件的 `cwd` 字段，`readSessionCwd()` 只读前 64 KB 解第一帧。

**⑨ 决策抽取必须滤口语。** 语音转写产生大量「呃」「你你你」。`isInstructional()` 按填充词密度过滤：≥2 个填充词、或 1 个且句子 <16 字符、或去填充词后 <8 字符 → 丢弃。保留 `#` 标题和 `1.` 编号。

**⑩ engram 库很空。** `project-*.db` 7 条、`user.db` 0、`shared.db` 0。Tab 1 第 7 节多数为空。

**⑪ 出站报文不可改。** `llm/stream` 的 request 被 agent loop `deepFreeze`；`messages` 从 session surface 派生并冻结。第三方能用的最早钩子是 `agent/pre-step`（payload: `{agent, messages, step, signal, modelSelection}`，无 session，要 `agent.session`）。它能拒绝该步，**不能删改历史**。token-saver 也在注释里写明同样的事。

**⑫ Cordis 服务访问限制。**
- `ctx.config` 需要 `inject` 声明，否则 `cannot get property "config" without inject`。改用 `apply(ctx, config)` / `constructor(ctx, config)` 的第二个参数。
- 给 `ctx.xxx = value` 赋值要求该 fiber 已 `provide`，否则 `cannot set property "xxx" without provide`。用 `ctx.provide('name', value)`。

**⑬ `Danger: 自毁式重启`。** 从会话里 `Stop-Process` 杀掉自己所在的 host → 退出码 `0xFFFFFFFF` → Desktop 判定意外退出 → 进修复页。重启自己要用 GUI 入口。

## 6. 上一版导致 DSH 进修复页的根因

`typert.host.js` 的三个参数（`limit` / `request` / `filePath`）缺 `source: 'json'`。

`dsh-typert-loader/lib/index.js:185-190` 硬性要求：

```js
if (parameter.source === "lookup") { ... }
else if (parameter.source === "json") { ... }
else throw new Error(`... parameter source must be "json" or "lookup"`)
```

后果：`typert-loader` 那一步激活失败（日志 `dsh: warning: 1 entry did not activate` + `AggregateError`）。**注意**：这个错误本身在 Host 层只是 warning，不阻断 ready。

进修复页的直接原因是 ⑬ 的自毁式重启（`exitCode 4294967295`）。两者叠加：先去修复页，修复又把所有自定义 bundle 清空，看起来像"这个插件导致起不来"。

**教训**：手写 manifest 必须用 `src/manifest.check.mjs` 跑 loader 自己的校验，别靠肉眼对照。`source` 这种字段 `createTypertRemoteInfo` 不补，最容易被漏。

## 7. 已验证事项

| 项 | 方法 | 结果 |
|---|---|---|
| manifest 过 loader 校验 | 真实 Host 启动 | ✅ 无 warning |
| `handoffWidget` Remote 注册 | 探针插件 `ctx.get('handoffWidget')` | ✅ 存在 |
| `listSessions` | 探针调用 | ✅ 返回 3 条真实会话 |
| `info` | 探针调用 | ✅ 3 个 store 名 |
| `listMemory` | 探针调用 | ✅ total 7 |
| 记忆库 add/update/delete + FTS | 探针调用 | ✅ 全链路通，删后检索不到 |
| `tokenGuard` read/configure | 探针调用 | ✅ 阈值可读可写 |
| 守卫阻断行为 | 7 项断言 | ✅ 含硬阻断、熔断、关闭、缺 meter 报警 |
| 缺会话报错 | `generate('nope')` | ✅ `ok:false`，不抛 |
| 未知 action | `writeMemory({action:'explode'})` | ✅ `ok:false` |

## 8. 未做 / 已知限制

- **压缩联动已接线，需用户点按钮。** 超限阻断后，面板 Tab 2 出现"压缩该会话历史"按钮，调 `ctx.compaction.compactNow(agent, signal)`，成功后清掉 block。它不能在 hook 内自动跑——`compactNow` 要求 agent 处于 idle，而阻断时 agent 正在运行这一轮。
- **硬截断卸载未做。** 需求文档选项 1（保留最近 N 轮 + 卸载入库）依赖能改出站报文，当前 DSH 架构不给第三方这个位置，故不做。面板里明确告知这条边界，不假装能裁。
- **block 只存内存。** Host 重启后丢失。会话日志里仍有 error 记录可查。
- **压缩用已加载的 CompactionEngine。** 当前 profile 是 `compaction-basic`（threshold/retain ratio 来自 profile patch）；`compactNow` 的遮挡阈值固定按 0 判定，实际能否压出内容取决于该引擎的安全区间选择。

## 9. 重启命令

```
"C:\Users\lotha\AppData\Local\Programs\DSH NEXT\DSH NEXT.exe" --expose-internals --max-http-header-size=65536 "C:\Users\lotha\AppData\Local\Programs\DSH NEXT\resources\app.asar\lib\host.js" "C:\Users\lotha\AppData\Local\Programs\DSH NEXT\resources\app.asar" C:\Users\lotha\.dsh\profiles\desktop "C:\Users\lotha\AppData\Local\Programs\DSH NEXT\resources\runtime\x64\primary-runtime"
```

日志：`C:\Users\lotha\.dsh\logs\desktop-next.log`
查错：`Select-String -Path <log> -Pattern 'engram-handoff|typert-loader'`

## 10. 2026-12-23：移植 context-mode 能力（代码已完成，待本地手动测试）

- 参考源码：`..\_ctxmode-ref`（mksglu/context-mode，commit `01a95501fac5550c12f42a9086bb94d3535e25fb`）；沙箱/压缩候选等模块经类型剥离后原样搬入 `src/vendor/context-mode/`。
- 新增：`src/archive-db.js`、`src/output-archive.js`、`src/recall.js`、`src/session-search.js`、`src/code-mode.js`、`src/protect.js`、`src/image-fold.js`、`src/doctor.js`、`src/handoff-archive.js`；`index.js` 新增 `reSession` Remote 方法与全部控制器安装；`typert.host.js` / `typert.remote-client.js` / `client.js` 新增「归档」页签与 `reSession` 端点。
- Handoff 现在读取三处：会话日志 + engram 库 + `$DSH_HOME/re-session/archive.db`（第 8、9 节）。
- 已完成自检脚本（全部通过）：`src/archive-db.selfcheck.mjs`、`src/output-archive.selfcheck.mjs`、`src/recall.selfcheck.mjs`、`src/code-mode.selfcheck.mjs`、`src/session-search.selfcheck.mjs`、`src/features.selfcheck.mjs`；既有 `extract/controls/guard/archive.selfcheck.mjs` 通过。
- **下一步只剩测试**：安装到本地 profile 后重启/刷新，手动验证大输出归档指针、`re_session_archive` 取回、状态块注入、Code Mode、归档页签、Handoff 新增章节、历史会话搜索、Protect、图片折叠、Doctor，以及 typert manifest 校验（`src/manifest.check.mjs`）和 DSH 启动日志是否无报错。
- **2026-12-23 测试轮**：加入 `src/trace.js` 与各接入点 `[re-session-trace]` 日志，开关为 `trace.enabled`（默认关闭，面板「归档」页签可勾选保存）。host 日志实测覆盖主循环全部点与工具路径；`dsh-token-saver` 覆盖指针的问题已修（`tools/post-execute` 前置监听 + 基于原始结果返回指针）；archive/stateBlock/panel/Handoff/doctor/sessionSearch 已通过离线流程 harness 与自检覆盖。`src/manifest.check.mjs` 仍需本地 DSH 环境验证。
- **2026-12-23 续**：新增 `src/redirect.js`（Code Mode 自动重定向）；`guard.js` 新增 `measureGuardTokens()`，含图片时排除 image block 只统计文字；token 守卫/空转守卫在 profile/controls 中按用户要求暂时关闭；`archive.js` 增加 plan 诊断 trace（events/surface/keepRecentRounds）以排查自动归档未执行。
