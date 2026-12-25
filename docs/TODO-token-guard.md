# TODO: 明日 guard 事项（stepGuard 数值、loopGuard 软暂停、tokenGuard）

## 0. stepGuard 每轮步数上限（待用户确认数值）

2026-12-23 会话 `session-d273d47d` 的 `step/start` 统计（不含当前未完成轮，30 个已完成轮）：

- 平均 `22.87` steps/轮
- 中位数 `11`
- p90 `36`
- 最大 `187`（另有 79、80 两轮长任务拉高平均值）
- 若排除长任务，正常轮次平均值约 12
- 建议值：`maxSteps: 25`（当前仍是 `20`，等用户确认后再改）
- 备选：若希望约 90% 的轮次不触发暂停，需约 `36`

## 1. loopGuard 也要改成软暂停（明天做）

用户要求：反复访问同一目标 / 空转被 loop guard 命中时，不能只是硬拒绝报错；要让 agent 停止、向用户说明原因，并询问是否继续，处理方式与 stepGuard 的最后总结步一致。

现状：`src/loop-guard.js` 命中 `repeated-target` 等规则时在 `tools/pre-execute` 直接 deny 并报错，用户不知道发生了什么、下一步该做什么。

明天要做的：

- 命中 loop guard 规则时切换到“最后总结步”（停工具）而不是直接抛错；
- 输出明确的插件说明（由 `dsh-re-session` 的 loop guard 触发、原因如“对同一目标累计访问 N 次”）；
- 总结当前进度并询问用户是否继续或给新指示；
- 提示词/输出格式与 stepGuard 的暂停说明保持一致；
- 确认与 stepGuard 同时触发时的优先级，以及用户回复“继续”后的状态恢复。

## 2. tokenGuard（暂缓，明天再处理）

状态（2026-12-23）：

- 三档阈值已写入 `src/guard.js` 的 `DEFAULT_LIMITS` 和三个 profile 的 `tokenGuard` 配置：
  - `soft: 110000`
  - `hard: 130000`
  - `fuse: 150000`
- `tokenGuard.enabled` 仍为 `false`，**未启用**。今天只验证每轮步数保护（`stepGuard`）。
- 现有 `tokenGuard` 行为未改：soft 只记日志，hard/fuse 抛 `TokenGuardBlockedError`。

下一步（明天）：

1. 先确认是否需要把 token 阈值接入“最后总结步”：
   - 110k soft：切换到总结步
   - 130k hard：强制进入总结步（是否保留抛错需拍板）
   - 150k fuse：最后硬阻断
2. 核实 tokenMeter 与 provider 实际 usage 的口径差异：本会话曾出现 `tokensAfter=170098`（tokenMeter 估算）而下一请求 provider `totalTokens=85324`；启用前必须先确认守卫读到的数字可靠。
3. 决定是否开启 `tokenGuard.enabled`，并补 selfcheck / 实际复现。

相关文件：

- `src/guard.js`：阈值、`normalizeLimits`、`classify`、`TokenGuardBlockedError`
- `src/guard-plugin.js`：`agent/pre-step` 里的 token 守卫
- `src/step-guard.js`：每轮步数保护（已启用，20 步总结）
- `docs/FLOW.md`、`CHANGES.md`：后续同步说明
