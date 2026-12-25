/**
 * Guard state shared by the Host half: per-session rolling measurements plus
 * the most recent block, so the Widget can render what happened.
 *
 * Kept in memory only. A persisted ledger would be a second source of truth
 * for something the session log already records; this is display state.
 */

/** Sessions retained for display; older entries are dropped so a long-running Host stays bounded. */
const MAX_SESSIONS = 50

export class GuardLedger {
  /** @type {Map<string, object>} sessionId -> latest sample */
  sessions = new Map()
  /** @type {Map<string, object>} sessionId -> agent that was blocked, for a later compaction */
  agents = new Map()
  /** @type {object | null} */
  lastBlock = null
  /** @type {Array<{at:number, sessionId:string, tokens:number, zone:string}>} */
  alerts = []

  /** Record one measurement; returns the stored sample. */
  record(sessionId, tokens, zone, extra = {}) {
    const sample = { sessionId, tokens, zone, at: Date.now(), ...extra }
    this.sessions.delete(sessionId)
    this.sessions.set(sessionId, sample)
    if (this.sessions.size > MAX_SESSIONS) {
      const oldest = this.sessions.keys().next().value
      this.sessions.delete(oldest)
    }
    if (zone !== 'green') {
      this.alerts.push({ at: sample.at, sessionId, tokens, zone })
      if (this.alerts.length > 100) this.alerts.shift()
    }
    return sample
  }

  /**
   * Remember the block the Widget must surface, and the agent it belongs to.
   *
   * The agent reference is what makes the compaction remedy possible: once the
   * blocked turn has ended the agent goes idle, and `compactNow` requires an
   * idle agent. It cannot be compacted from inside the hook.
   */
  block(detail, agent) {
    this.lastBlock = { ...detail, at: Date.now() }
    if (agent !== undefined && detail?.sessionId) {
      this.agents.set(detail.sessionId, agent)
      if (this.agents.size > MAX_SESSIONS) {
        const oldest = this.agents.keys().next().value
        this.agents.delete(oldest)
      }
    }
    return this.lastBlock
  }

  /** The agent whose request was blocked in this session, if still known. */
  agentOf(sessionId) {
    return this.agents.get(sessionId)
  }

  /** Clear a block once the user has acted on it. */
  clearBlock(requestId) {
    if (!this.lastBlock) return false
    if (requestId !== undefined && this.lastBlock.requestId !== requestId) return false
    this.agents.delete(this.lastBlock.sessionId)
    this.lastBlock = null
    return true
  }

  /** Everything the Widget needs for one render. */
  snapshot() {
    return {
      sessions: [...this.sessions.values()].reverse(),
      alerts: this.alerts.slice(-50),
      lastBlock: this.lastBlock,
    }
  }
}
