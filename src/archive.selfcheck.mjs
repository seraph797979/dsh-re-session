/**
 * Pure self-check for archive round selection and already-archived safety.
 * No LLM, engram or live session required.
 */
import assert from 'node:assert'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const { planArchive, normalizeArchiveConfig } = await import(pathToFileURL(path.join(here, 'archive.js')).href)

const events = []
const surface = []
function push(event, surfaceOp) {
  event.seq = events.length
  if (surfaceOp !== undefined) event.surfaceOp = surfaceOp
  events.push(event)
  if (surfaceOp === 'append') surface.push(event.seq)
  return event
}
function append(type, data, opts = {}) {
  const event = push({ type, data }, opts.surfaceOp ?? 'append')
  if (opts.surfaceOp?.op === 'replace') {
    const start = surface.indexOf(opts.surfaceOp.startSeq)
    const end = surface.indexOf(opts.surfaceOp.endSeq)
    assert.ok(start >= 0 && end >= start, 'replace target must be on surface')
    surface.splice(start, end - start + 1, event.seq)
  }
  return event
}
const session = {
  id: 'session-selfcheck',
  header: { id: 'session-selfcheck', cwd: 'D:\\SelfCheck' },
  surface: { nodes: surface },
  snapshotEvents: () => events,
  eventAt: (seq) => events[seq],
}

for (let turn = 1; turn <= 15; turn++) {
  append('turn/start', { turn })
  append('user/message', { source: { kind: 'user' }, content: [{ type: 'text', text: `turn ${turn}` }] })
  append('assistant/message', { message: { role: 'assistant', content: [{ type: 'text', text: `reply ${turn}` }] } })
  append('turn/end', { turn })
}

const cfg10 = normalizeArchiveConfig({ keepRecentRounds: 10 })
const first = planArchive(session, cfg10)
assert.ok(first, 'first archive should be due')
assert.deepStrictEqual(first.archivedTurns, [1, 2, 3, 4, 5])
assert.strictEqual(first.previousCheckpoint, '')

const checkpointText = 'CHECKPOINT-TEXT'
const c1 = events.length
const checkpoint = {
  id: 'checkpoint-1', role: 'user', source: { kind: 'engram-handoff-archive' },
  content: [{ type: 'text', text: checkpointText }],
}
const cpEvent = append('user/message', checkpoint, {
  surfaceOp: { op: 'replace', startSeq: first.startSeq, endSeq: first.endSeq },
})
assert.strictEqual(cpEvent.seq, c1)
assert.strictEqual(planArchive(session, cfg10), null, 'within round threshold after trim')

// Changing the threshold from 10 to 5 must summarize only newly removed
// rounds, carry the old checkpoint text forward, and never include the old
// checkpoint event in the events handed to extraction.
const cfg5 = normalizeArchiveConfig({ keepRecentRounds: 5 })
const second = planArchive(session, cfg5)
assert.ok(second, 'shrink archive should be due')
assert.deepStrictEqual(second.archivedTurns, [6, 7, 8, 9, 10])
assert.ok(second.previousCheckpoint.includes(checkpointText), 'old checkpoint text carried forward')
assert.ok(second.shadowedSeqs.includes(cpEvent.seq), 'old checkpoint node is in the replace range')
assert.ok(!second.archivedEvents.some(e => e.type === 'user/message' && e.data?.source?.kind === 'engram-handoff-archive'), 'old checkpoint event is not re-summarized')
assert.strictEqual(normalizeArchiveConfig({ summaryMode: 'truncate' }).summaryMode, 'truncate', 'direct-truncate fallback mode is accepted')

// Regression: compaction pruning re-appends a tool/result with a new seq but
// keeps the original data.turn, while the surface slot stays in the old turn.
// The old turn must still be recognized as archived (no kept-node false alarm).
{
  const ev = []
  const sv = []
  const push2 = (event, op) => {
    event.seq = ev.length
    if (op !== undefined) event.surfaceOp = op
    ev.push(event)
    if (op === 'append') sv.push(event.seq)
    return event
  }
  const orig = new Map()
  for (let turn = 1; turn <= 12; turn++) {
    push2({ type: 'turn/start', data: { turn } }, 'append')
    push2({ type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text: `u${turn}` }] } }, 'append')
    const tr = push2({ type: 'tool/result', data: { turn, step: 0, message: { role: 'tool', toolCallId: `c${turn}`, content: [{ type: 'text', text: `r${turn}` }] } } }, 'append')
    orig.set(turn, tr.seq)
    push2({ type: 'turn/end', data: { turn } }, 'append')
  }
  push2({ type: 'turn/start', data: { turn: 13 } }) // active turn, not yet on surface
  const target = orig.get(2)
  const pos = sv.indexOf(target)
  const replacement = push2(
    { type: 'tool/result', data: { turn: 2, step: 0, message: { role: 'tool', toolCallId: 'c2', content: [{ type: 'text', text: 'pruned' }] } } },
    { op: 'replace', startSeq: target, endSeq: target },
  )
  sv.splice(pos, 1, replacement.seq)
  const s2 = {
    id: 'session-replacement',
    header: { id: 'session-replacement', cwd: 'D:\\SelfCheck' },
    surface: { nodes: sv },
    snapshotEvents: () => ev,
    eventAt: (seq) => ev[seq],
  }
  const plan = planArchive(s2, normalizeArchiveConfig({ keepRecentRounds: 2 }))
  assert.ok(plan, 'archive should be due')
  assert.ok(plan.archivedTurns.includes(2), 'turn 2 is archived')
  assert.ok(!plan.archivedTurns.includes(12), 'turn 12 is kept')
  assert.ok(plan.shadowedSeqs.includes(replacement.seq), 'late replacement node is inside the archived range')
}

// Regression: system-prompt projection replaces an old prompt node in place
// and stamps it with a newer, kept turn. The range guard must treat system
// nodes as structural (not round content) instead of aborting the turn.
{
  const ev = []
  const sv = []
  const push3 = (event, op) => {
    event.seq = ev.length
    if (op !== undefined) event.surfaceOp = op
    ev.push(event)
    if (op === 'append') sv.push(event.seq)
    return event
  }
  const append3 = (type, data) => push3({ type, data }, 'append')
  append3('system/message', { turn: 0, step: 0, message: { role: 'system', content: [], source: { kind: 'system-prompt' }, id: 'head' } })
  let oldSystem
  for (let turn = 1; turn <= 13; turn++) {
    append3('turn/start', { turn })
    append3('user/message', { source: { kind: 'user' }, content: [{ type: 'text', text: `u${turn}` }] })
    if (turn === 2) {
      oldSystem = append3('system/message', { turn: 2, step: 1, message: { role: 'system', content: [{ type: 'text', text: 'old prompt' }], source: { kind: 'system-prompt' }, id: 'old' } })
    }
    append3('tool/result', { turn, step: 0, message: { role: 'tool', toolCallId: `c${turn}`, content: [{ type: 'text', text: `r${turn}` }] } })
    append3('turn/end', { turn })
  }
  append3('turn/start', { turn: 14 })
  const pos = sv.indexOf(oldSystem.seq)
  const replacement = push3(
    { type: 'system/message', data: { turn: 13, step: 1, message: { role: 'system', content: [], source: { kind: 'system-prompt' }, id: 'new' } } },
    { op: 'replace', startSeq: oldSystem.seq, endSeq: oldSystem.seq },
  )
  sv.splice(pos, 1, replacement.seq)
  const s3 = {
    id: 'session-system-replacement',
    header: { id: 'session-system-replacement', cwd: 'D:\\SelfCheck' },
    surface: { nodes: sv },
    snapshotEvents: () => ev,
    eventAt: (seq) => ev[seq],
  }
  const plan = planArchive(s3, normalizeArchiveConfig({ keepRecentRounds: 2 }))
  assert.ok(plan, 'archive should be due')
  assert.ok(plan.shadowedSeqs.includes(replacement.seq), 'moved system node is shadowed without a false kept-node error')
  assert.ok(!plan.archivedTurns.includes(13), 'turn 13 remains kept')
}

console.log(JSON.stringify({ ok: true, checks: 11 }))
