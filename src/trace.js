/**
 * Flow-test tracing, controlled by the `trace.enabled` switch in
 * $DSH_HOME/re-session-controls.json (panel: 归档页签 → 测试日志).
 * Off by default; every point in docs/FLOW.md calls `trace`, and only when the
 * switch is on does it write `[re-session-trace]` lines to the host log.
 */
let enabled = false

export function setTraceEnabled(value) {
  enabled = value === true
}

export function isTraceEnabled() {
  return enabled
}

export function trace(logger, point, detail = {}) {
  if (!enabled) return
  try {
    const line = `[re-session-trace] ${point} ${JSON.stringify(detail)}`
    if (typeof logger?.info === 'function') logger.info(line)
    else console.log(line)
  } catch { /* tracing must never break the feature */ }
}
