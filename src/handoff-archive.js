/**
 * Handoff additions: section 8 (archived tool outputs for this session) and
 * section 9 (the same state-block candidates injected after compaction).
 * Handoff keeps reading session log + engram; this module adds the third
 * source (archive.db, read-only through the archive controller).
 */
import { renderBlock, rowsFromEvents } from './recall.js'
import { trace } from './trace.js'

function iso(ms) {
  try { return new Date(ms).toISOString() } catch { return '?' }
}

export function buildArchiveHandoffSection({ sessionId, events = [], archive, logger = console }) {
  trace(logger, 'handoff.archiveSection', { sessionId, events: events.length, archive: Boolean(archive) })
  let lines = ['## 8. 工具输出归档（本会话）', '']
  if (!archive || typeof archive.list !== 'function') {
    lines.push('_读取失败: 归档控制器不可用（output archive controller unavailable）_', '')
  } else {
    const res = archive.list({ sessionId, limit: 20 })
    if (!res || res.ok !== true) {
      lines.push(`_读取失败: ${res?.error ?? 'unknown archive error'}_`, '')
    } else {
      const items = res.items ?? []
      const stats = archive.stats?.()
      if (stats?.ok) {
        lines.push(`归档库：\`${stats.path}\`；本库共 ${stats.count} 条，${stats.totalBytes} 字节（含其他会话）。`)
        lines.push('')
      }
      if (items.length === 0) {
        lines.push('_本会话暂无归档工具输出。_', '')
      } else {
        lines.push(`本会话最近 ${items.length} 条（完整内容用 \`re_session_archive\` 按 id 取回）：`, '')
        for (const item of items) {
          lines.push(`- \`${item.id}\` · ${item.toolName} · ${item.byteSize} B · ${iso(item.createdAt)}${item.replaced ? ' · 已替换原文' : ''}`)
          const preview = String(item.preview ?? '').replace(/\s+/g, ' ').trim()
          if (preview !== '') lines.push(`  - 预览：${preview.slice(0, 120)}`)
        }
        lines.push('')
      }
    }
  }
  lines.push('## 9. 状态与决策日志', '')
  try {
    const { rows, turns } = rowsFromEvents(events, sessionId)
    const archiveLines = []
    if (archive && typeof archive.list === 'function') {
      const res = archive.list({ sessionId, limit: 5 })
      if (res?.ok) {
        for (const item of res.items ?? []) {
          archiveLines.push(`archive ${item.id} ${item.toolName} ${item.byteSize} B${item.replaced ? ' (已替换原文)' : ''}`)
        }
      }
    }
    lines.push(renderBlock({ sessionId, rows, currentTurn: turns + 1, archiveLines }))
    lines.push('')
  } catch (error) {
    lines.push(`_状态块生成失败: ${error?.message ?? String(error)}_`, '')
  }
  return lines.join('\n') + '\n'
}
