import type http from 'http'
import { createLogger } from '@tapflowio/agent-core'
import { resolveRequestClient } from './lib/clientAddress.js'
import { isLoopbackAddressed } from './lib/csrf.js'
import { json } from './router.js'

const logger = createLogger('relay')

export const LOGS_FORBIDDEN_MESSAGE = 'Logs are only available on the relay host. Run `tapflow logs` there.'

/**
 * `?lines=` for `/api/v1/logs`: an integer in [1, 500], 100 when absent or not a number. A bare
 * `Number()` let `abc` through as NaN, and `slice(-NaN)` returns the whole buffer; `-5` became
 * `slice(5)`, everything but the oldest five.
 */
export function parseLogLines(raw: string | null): number {
  if (raw === null || raw.trim() === '') return 100
  const n = Number(raw)
  if (!Number.isFinite(n)) return 100
  return Math.min(500, Math.max(1, Math.trunc(n)))
}

/** The last 500 lines worth an operator's notice, each written to the relay's own output too, for `tapflow logs`. */
export class RelayLog {
  private readonly lines: string[] = []

  constructor(private readonly trustedProxies: string[], private readonly now: () => number = () => Date.now()) {}

  add(msg: string): void {
    const line = `[${new Date(this.now()).toISOString()}] ${msg}`
    this.lines.push(line)
    if (this.lines.length > 500) this.lines.shift()
    logger.info(msg)
  }

  /**
   * `/api/v1/logs`, to the relay host only. The buffer holds the addresses of refused connections, nothing
   * remote reads it (`tapflow logs` is its only consumer), and every line is also in the relay's own
   * output. Same locality rule and proxy list as `auth/init` and the WebSocket handshake, so the tunnel
   * listener is remote here too.
   */
  serve(req: http.IncomingMessage, res: http.ServerResponse): void {
    if (!resolveRequestClient(req, this.trustedProxies).isLocal || !isLoopbackAddressed(req.headers)) {
      return json(res, 403, { error: LOGS_FORBIDDEN_MESSAGE })
    }
    const url = new URL(req.url ?? '/', `http://localhost`)
    const lines = parseLogLines(url.searchParams.get('lines'))
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify(this.lines.slice(-lines)))
  }
}
