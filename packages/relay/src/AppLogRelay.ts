import { randomUUID } from 'crypto'
import { WebSocket } from 'ws'
import { createLogger, hasCapability } from '@tapflowio/agent-core'
import { isAiClientKind } from './SessionManager.js'
import type { InstalledBuild, Session, SessionManager } from './SessionManager.js'
import { sendTo, type Inbound } from './wire.js'

const logger = createLogger('relay')

export const APP_LOG_BACKPRESSURE_BYTES = 512 * 1024
const APP_LOG_DROP_WARN_INTERVAL_MS = 1_000

function dropWarn(sessionId: string, clock: () => number): () => void {
  let lastWarnAt = Number.NEGATIVE_INFINITY
  let dropped = 0
  return () => {
    dropped++
    const now = clock()
    if (now - lastWarnAt < APP_LOG_DROP_WARN_INTERVAL_MS) return
    logger.warn(`ws backpressure: ${dropped} app log chunk(s) dropped [${sessionId}]`)
    lastWarnAt = now
    dropped = 0
  }
}

/** An app's output, from the session's own agent to the person holding the device, and what the agent is asked to watch. */
export class AppLogRelay {
  /** The holder request that owns each current app log stream, plus its drop warning budget. */
  private readonly launches = new Map<string, { requestId: string; holder: WebSocket; onDrop: () => void }>()
  /** Each session's app log watch, for an agent naming `app-log-watch`: which app, under which id. Forwarded output
   *  naming another id is dropped. */
  private readonly watches = new Map<string, { watchId: string; bundleId: string; onDrop: () => void }>()

  constructor(
    private readonly sessions: Pick<SessionManager, 'get'>,
    private readonly bundleOf: (build: InstalledBuild | undefined) => string | null,
    private readonly now: () => number = () => Date.now(),
  ) {}

  /** What an agent says its app wrote, or that a run of it began or ended. */
  pass(ws: WebSocket, msg: Inbound<'app:log' | 'app:log:run'>, raw: Readonly<Record<string, unknown>>): void {
    if (msg.watchId !== undefined) {
      const session = this.sessions.get(msg.sessionId)
      const watch = this.watches.get(msg.sessionId)
      if (session?.agentSocket !== ws || watch?.watchId !== msg.watchId || isAiClientKind(session.holderKind)) return
      const browserSocket = session.browserSocket
      if (browserSocket?.readyState !== WebSocket.OPEN) return
      // A run boundary is tens of bytes and never dropped: losing an `exited` would join two runs into one.
      if (msg.type === 'app:log' && browserSocket.bufferedAmount >= APP_LOG_BACKPRESSURE_BYTES) {
        watch.onDrop()
        return
      }
      browserSocket.send(JSON.stringify(raw))
      return
    }
    if (msg.type !== 'app:log') return
    const session = this.sessions.get(msg.sessionId)
    const launch = this.launches.get(msg.sessionId)
    if (session?.agentSocket !== ws || !launch || launch.requestId !== msg.launchId || launch.holder !== session.browserSocket) return
    const browserSocket = session.browserSocket
    if (browserSocket?.readyState !== WebSocket.OPEN) return
    if (browserSocket.bufferedAmount >= APP_LOG_BACKPRESSURE_BYTES) {
      launch.onDrop()
      return
    }
    browserSocket.send(JSON.stringify(raw))
  }

  /** `holder` launched an app on an agent that streams each launch rather than watching an app. */
  launched(sessionId: string, requestId: string, holder: WebSocket): void {
    this.launches.set(sessionId, { requestId, holder, onDrop: dropWarn(sessionId, this.now) })
  }

  forgetLaunch(sessionId: string): void {
    this.launches.delete(sessionId)
  }

  forget(sessionId: string): void {
    this.launches.delete(sessionId)
    this.end(sessionId)
  }

  /**
   * Starts, moves or ends the session's app log watch to match what is installed and who holds the device. Watched
   * only for a person: an MCP or flow-runner holder gets no watch, so a CI session streams nothing and an AI client
   * borrowing someone's device is not sent their app's output. The agent keeps the watch itself across boots,
   * installs and run resets; `resend` sends it again unchanged for an agent that may have restarted.
   * `bundleId` names the app an install or a Launch chose; nothing else changes which app is watched.
   */
  sync(session: Session, options: { resend?: boolean; bundleId?: string } = {}): void {
    const current = this.watches.get(session.id)
    let bundleId: string | null = null
    // A person holds it: no holder (one who left, before an install they started finished) is nobody to watch for.
    if (hasCapability(session.agentCapabilities, 'app-log-watch') && session.holderKind !== null && !isAiClientKind(session.holderKind)) {
      // The app an install or a launch names, else the one already watched, else the one installed. Only those two choose
      // the app: a re-join or a ready keeps it, and a cold boot clearing the install record is no reason to end it.
      bundleId = options.bundleId ?? current?.bundleId ?? this.bundleOf(session.installed) ?? null
    }
    if (bundleId === null) {
      this.end(session.id)
      return
    }
    if (current?.bundleId === bundleId) {
      if (options.resend) sendTo(session.agentSocket, { type: 'app:logs:watch', sessionId: session.id, watchId: current.watchId, bundleId })
      return
    }
    const watch = { watchId: randomUUID(), bundleId, onDrop: dropWarn(session.id, this.now) }
    this.watches.set(session.id, watch)
    sendTo(session.agentSocket, { type: 'app:logs:watch', sessionId: session.id, watchId: watch.watchId, bundleId })
  }

  end(sessionId: string): void {
    const watch = this.watches.get(sessionId)
    if (!watch) return
    this.watches.delete(sessionId)
    const agentSocket = this.sessions.get(sessionId)?.agentSocket
    if (agentSocket?.readyState === WebSocket.OPEN) {
      sendTo(agentSocket, { type: 'app:logs:unwatch', sessionId, watchId: watch.watchId })
    }
  }
}
