# 第三方组件与引用清单（THIRD-PARTY NOTICES）

本插件包含或依赖下列第三方作品。根 `LICENSE` 为限制最多、范围最广的 **Elastic License 2.0（ELv2）**；各第三方原有版权与许可声明保留，不得删除或改写。

## 1. 直接搬入的源码

| 组件 | 版本/来源 | 许可 | 位置 | 使用方式 |
|---|---|---|---|---|
| context-mode | `mksglu/context-mode` @ `01a95501fac5550c12f42a9086bb94d3535e25fb`（2026-12-23） | Elastic-2.0（ELv2） | `src/vendor/context-mode/` | 将 `src/core` 的 `contracts`、`store`、`compaction`、`sandbox` 模块剥离 TypeScript 类型后原样搬入；保留原文件头注释与来源 commit |
| 其余插件代码 | `dsh-re-session` 原代码 | ELv2（本次起整体适用） | 仓库其余文件 | 原 MIT 代码与新增代码均纳入 ELv2 分发 |

- context-mode 原许可：`Copyright 2026 Mert Koseoglu`，ELv2 全文见根 `LICENSE`；三项限制必须保留：
  1. 不得把本软件的大部分功能作为托管/管理服务提供给他人；
  2. 不得移动、更改、关闭或绕过许可密钥功能；
  3. 不得更改、删除或隐藏许可方署名、版权或其他声明。

## 2. 运行时依赖与接口引用（非 vendored）

| 组件/工具 | 许可 | 用途 |
|---|---|---|
| `@kenz1117/dsh-engram`（KenZ / kenz1117） | MIT（原插件 LICENSE 曾记录此署名） | 通过 `engram_save` 工具归档摘要；只读浏览 `$DSH_HOME/engram/*.db` 的 `nodes` 等表供 Handoff/面板使用；不复制其源码 |
| `@deepseek-ai/dsh-typert-protocol` | 随 DSH 发布 | Remote 服务与 manifest（`TypertRemoteService`、`createTypertRemoteInfo`） |
| `@deepseek-ai/dsh-tools` | 随 DSH 发布 | 动态 `defineTool` 注册 `re_session_archive` / `re_session_execute` |
| `@deepseek-ai/cordis` | 随 DSH 发布 | 插件上下文与事件 |
| `zod` | MIT | Remote manifest 的严格 schema 校验 |
| DSH 宿主服务 | 随 DSH 发布 | `agent/pre-step`、`tools/pre-execute`、`tools/post-execute`、`agent/assistant-stream`、`systemPrompt`、`llm`、`tokenMeter`、`workspaceRegistry`、`compaction`、`configEditor` |

## 3. 参考文档（未复制源码）

- DSH 安装自带的 `dsh-doc` 技能文档（`host-plugin.md`、`mcp-bundle.md`、`practices.md`、`tool-design.md` 等）仅作为接口参考；DSH 本身按随附许可执行。
- context-mode 的 hook/MCP 适配层（`plugins/claude-code/`）未搬入。

## 4. 原 MIT 声明（保留）

原 `@kenz1117/dsh-engram` 相关代码/接口曾在本插件源码中按 MIT 声明：

```text
MIT License

Copyright (c) 2026 lotha
Copyright (c) 2026 KenZ (kenz1117) — portions derived from @kenz1117/dsh-engram

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
