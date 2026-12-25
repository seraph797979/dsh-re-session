# dsh-re-session 改动记录

## 1.1.1 — 2026-12-25

### 修复

- 超大图片/PDF 拦截：仅末尾连续的 `role=tool` 且 `isError=true` 的工具错误触发停止；assistant 正文引用相同文案、或成功工具结果包含该文案不再误触发。
- 超大文件停止行为：工具在 `tools/pre-execute` 被拒后，下一次 `agent/pre-step` 以 `blocked` 结束当前轮，不再调用模型；用户看到的提示为“文件过大，DSH 不能直接读完，本轮已停止……请用户先预处理。”
- `src/token-guard.selfcheck.mjs`：补全会话桩的 `surface.nodes`，覆盖“自动预压缩后仍超过 fuse，再询问用户”的路径。
- 修正本文件：替换为 `dsh-re-session` 自己的变更记录（此前误放了 `dsh-engram-handoff` 的内容）。

### 文档

- README 新增中英文「页面导览 / Page Guide」，介绍面板的 7 个页签：Handoff、设置、记忆库、建议、规则注入、空转守卫、归档。
- `docs/PACKAGING.md`：同步版本 `1.1.1` 与“已发布到 GitHub”的状态。

## 1.1.0 — 2026-12-25

首个公开版本。

### 主要能力

- **Handoff**：从会话日志、engram 记忆库和本插件归档库机械抽取交接文档，不调用大模型。
- **Token 守卫**：出站阈值 `soft` / `hard` / `fuse`，超限时阻断并给出压缩历史或开新会话的出路；不改写出站报文。
- **记忆库**：在面板内浏览、搜索、编辑、新增、删除 engram 条目。
- **建议**：展示可复制到 `AGENTS.md` 的工作实践，不修改用户文件。
- **规则注入**：勾选规则即注入系统提示词。
- **空转守卫与步数保护**：拦截纯思考卡死、重复工具调用、同一目标超限、单轮工具数/时长超限。
- **归档与 Code Mode**：成功工具输出外置到 SQLite + FTS5 并替换为短指针；提供 `re_session_archive`、`re_session_execute`、历史会话搜索、Protect、旧图片折叠与自检。
- 完整说明见 [README.md](README.md)；流程与接入点见 [docs/FLOW.md](docs/FLOW.md)。
