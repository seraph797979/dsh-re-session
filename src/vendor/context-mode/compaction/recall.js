// DECISIONS-r11 (B) turn-boundary recall ("push, not pull"). After a compaction a model does not call a
// tool for state it does not know it lost (0 of 50 clean T-CMP sessions), so the hook pushes the rows the
// next prompt asks about. Pure over JournalRow[]: BM25 (rankTexts, the store's tokenizer) of each row's
// text against the prompt; whole rows only, never cut; nothing when the top score is under RECALL_MIN_SCORE.
import { MMR_REDUNDANCY_WEIGHT, MMR_RELEVANCE_WEIGHT, RECALL_BUDGET_BYTES, RECALL_CLOSE_TAG, RECALL_MIN_SCORE, RECALL_OPEN_TAG } from "../contracts/constants.js";
                                                                       
import { rankTexts } from "../store/fts.js";
import { wordTokens } from "../store/words.js";

                         
                                      
                                                 
                                                                                        
 

export function unitKey(u               )         {
  return u.sourceId + ":" + u.ord;
}

/** One whole unit: "@label line N:" then the unit (ancestors + line), never cut. */
export function unitLine(u               )         {
  return "@" + u.label + " line " + (u.ord + 1) + ":\n" + u.body;
}

function wordsOf(s        )              {
  return new Set(wordTokens(s.toLowerCase()));
}

function overlap(a             , b             )         {
  let n = 0;
  for (const w of a) if (b.has(w)) n++;
  return a.size + b.size - n === 0 ? 0 : n / (a.size + b.size - n);
}

/**
 * MMR (lambda 0.7) over ranked units: each step takes the unit with the best
 * 0.7 * score/top - 0.3 * max word overlap with the units already taken, whole units only, while it fits.
 */
export function pickUnits(cands                          , seen                     , budget        )                  {
  const pool = cands.filter((u) => !seen.has(unitKey(u)) && u.score >= RECALL_MIN_SCORE);
  if (pool.length === 0) return [];
  const top = Math.max(...pool.map((u) => u.score));
  const words = pool.map((u) => wordsOf(u.body));
  const taken           = [];
  const left = new Set(pool.map((_, i) => i));
  let used = 0;
  while (left.size > 0) {
    let best = -1;
    let bestVal = -Infinity;
    for (const i of left) {
      let sim = 0;
      for (const j of taken) sim = Math.max(sim, overlap(words[i]               , words[j]               ));
      const val = MMR_RELEVANCE_WEIGHT * ((pool[i]                 ).score / top) - MMR_REDUNDANCY_WEIGHT * sim;
      if (val > bestVal) { bestVal = val; best = i; }
    }
    left.delete(best);
    const cost = bytesOf(unitLine(pool[best]                 )) + 1;
    if (used + cost > budget) continue; // skip, a smaller unit may still fit
    used += cost;
    taken.push(best);
  }
  return taken.map((i) => pool[i]                 );
}

const NONE         = { text: "", seqs: [] };

function bytesOf(s        )         {
  return Buffer.byteLength(s, "utf8");
}

function partsOf(r            )           {
  return [r.key ?? "", r.path ?? "", r.body].filter((t) => t !== "");
}

/** The row's searchable text: key, path and body, as stored. */
function textOf(r            )         {
  return partsOf(r).join("\n");
}

/** textOf(r).length, without the join. */
function textLength(r            )         {
  const parts = partsOf(r);
  let n = parts.length - 1;
  for (const p of parts) n += p.length;
  return n;
}

/**
 * D-1544-RECALL-RANK-1 (#1544): the text BM25 ranks for a row. A UTF-8 byte count is never under the UTF-16 length,
 * so a row longer than RECALL_BUDGET_BYTES never fits the block (its output comes back as line units); it is ranked
 * on its first RECALL_BUDGET_BYTES characters, built from the parts, so the cost follows the budget, not the body.
 * A row that can fit is ranked whole, as before. The stored row stays whole.
 */
function rankTextOf(r            , length        )         {
  if (length <= RECALL_BUDGET_BYTES) return textOf(r);
  return partsOf(r).map((p) => (p.length > RECALL_BUDGET_BYTES ? p.slice(0, RECALL_BUDGET_BYTES) : p)).join("\n").slice(0, RECALL_BUDGET_BYTES);
}

/** One whole row: "#seq kind tool: text". The text is never cut (a row that does not fit is skipped). */
export function recallLine(r            )         {
  return "#" + r.seq + " " + r.kind + (r.tool === null ? "" : " " + r.tool) + ": " + textOf(r);
}

/**
 * rows: candidates (any order); prompt: this turn's text; seen: seqs already injected in this session.
 * The current prompt's own row (kind "prompt", same body) is never a candidate.
 * units: the ranked line units, or a function that ranks them given the bytes the rows leave (D-1504-RECALL-ROOM-1).
 */
export function pickRecall(rows                       , prompt        , seen                     , units                                                                          = [], seenUnits                      = new Set())         {
  if (prompt.trim() === "") return NONE;
  const pool = rows.filter((r) => !seen.has(r.seq) && r.kind !== "cost" && !(r.kind === "prompt" && r.body === prompt) && partsOf(r).length > 0);
  const lengths = pool.map(textLength);
  const scores = pool.length === 0 ? [] : rankTexts(pool.map((r, i) => rankTextOf(r, lengths[i]          )), prompt, "any");
  const order = pool
    .map((r, i) => ({ r, length: lengths[i]          , score: scores[i]           }))
    .filter((x) => x.score >= RECALL_MIN_SCORE)
    .sort((a, b) => b.score - a.score || b.r.seq - a.r.seq);

  let used = bytesOf(RECALL_OPEN_TAG) + 1 + bytesOf(RECALL_CLOSE_TAG);
  const taken               = [];
  for (const { r, length } of order) {
    if (length > RECALL_BUDGET_BYTES) continue; // never fits (see rankTextOf), so its line is never built
    const cost = bytesOf(recallLine(r)) + 1;
    if (used + cost > RECALL_BUDGET_BYTES) continue; // skip, a smaller row may still fit
    used += cost;
    taken.push(r);
  }
  // r3-ledger: the rest of the budget goes to line units of large outputs (a row over budget is skipped above).
  // D-1504-RECALL-ROOM-1 (#1504): the rows are picked first, so the unit ranking knows the bytes it may fill.
  const room = RECALL_BUDGET_BYTES - used;
  const picked = pickUnits(typeof units === "function" ? units(room) : units, seenUnits, room);
  if (taken.length === 0 && picked.length === 0) return NONE;
  taken.sort((a, b) => a.seq - b.seq);
  const lines = [...taken.map(recallLine), ...picked.map(unitLine)];
  return { text: [RECALL_OPEN_TAG, ...lines, RECALL_CLOSE_TAG].join("\n"), seqs: taken.map((r) => r.seq), ...(picked.length > 0 ? { units: picked.map(unitKey) } : {}) };
}
