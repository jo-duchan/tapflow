import type { RelayLog } from './RelayLog.js'

/** One line per refused credential per minute. */
const REJECT_LOG_INTERVAL_MS = 60_000

/**
 * One line per refused credential per interval. Agents retry forever on a refusal, so logging each
 * attempt would fill the 500-line buffer with one agent's reconnects. Keyed by PAT id when there is
 * one and by address otherwise; the first refusal of each is always written.
 */
export class ConnectionRejections {
  private readonly refused = new Map<string, { at: number; suppressed: number }>()

  constructor(private readonly relayLog: Pick<RelayLog, 'add'>, private readonly now: () => number = () => Date.now()) {}

  log(addr: string, reason: string, patId: number | undefined): void {
    const key = patId !== undefined ? `pat:${patId}` : `addr:${addr}`
    const now = this.now()
    const state = this.refused.get(key)
    if (state && now - state.at < REJECT_LOG_INTERVAL_MS) {
      state.suppressed++
      return
    }
    if (this.refused.size > 1000) {
      for (const [k, v] of this.refused) {
        if (now - v.at >= REJECT_LOG_INTERVAL_MS) this.refused.delete(k)
      }
    }
    const also = state && state.suppressed > 0 ? ` (+${state.suppressed} more in the last minute)` : ''
    this.refused.set(key, { at: now, suppressed: 0 })
    this.relayLog.add(`WS connection rejected from ${addr} — ${reason}${also}`)
  }
}
