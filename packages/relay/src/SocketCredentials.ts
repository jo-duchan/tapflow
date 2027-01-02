import type http from 'http'
import type { Duplex } from 'stream'
import { WebSocket } from 'ws'
import { createLogger } from '@tapflowio/agent-core'
import { ConnectionRejections } from './ConnectionRejections.js'
import { AGENT_SCOPE, VIEW_SCOPE, WS_ACCESS_CHANGED_REASON, WS_ORIGIN_REASON, classifyConnection, isAffectedBy, revalidatePrincipal, type AuthChange, type SocketPrincipal } from './lib/connectionAuth.js'
import { isCrossSiteWebSocket } from './lib/csrf.js'
import { findPat, findUser, getAuth, touchPat, verifyPat } from './middleware/auth.js'
import type { RelayLog } from './RelayLog.js'
import type { Watchers } from './Watchers.js'

const logger = createLogger('relay')

/** How long a refused socket may stay open, unread, after its close frame and FIN, before it is destroyed. */
const REFUSED_LINGER_MS = 1_000

/**
 * Refuses a socket at the handshake and reads it no further than one socket buffer. `close()` alone keeps reading
 * until the peer answers or 30 s pass, buffering a message up to `maxPayload` (100 MiB) meanwhile — so a peer with
 * no credential that never answered could make the relay hold that much per connection.
 *
 * Paused, the peer's close reply goes unread too, so the peer would wait for ws's 30 s timer to learn the
 * connection is over. The FIN after the close frame tells it at once: MCP's startup waits only 1 s for the close
 * code before calling a refusal a slow relay. The timer destroys a socket whose peer never closes its side.
 *
 * Only for a socket refused before it was served: one closed later (`closeForAuth`) could send messages of that
 * size while it was open, and keeps the ordinary close.
 */
function refuseUnread(ws: WebSocket, socket: Duplex, reason: string): void {
  ws.close(1008, reason)
  ws.pause()
  socket.end()
  setTimeout(() => ws.terminate(), REFUSED_LINGER_MS).unref()
}

/** What each socket's credential allowed at its handshake, and whether it still does. */
export class SocketCredentials {
  /**
   * The credential each socket was accepted with, re-checked by `revalidate` on every heartbeat and after every write
   * that can take access away (`RelayServer.onAuthChanged`). A local tool has no entry and is never re-checked: it
   * needed no credential.
   */
  private readonly principals = new WeakMap<WebSocket, SocketPrincipal>()
  /** For a `first-message` socket: what its first frame may make of it. See `grantsOf` for an absent one. */
  private readonly firstMessageGrants = new WeakMap<WebSocket, { mayBrowse: boolean; mayRegisterAgent: boolean }>()
  /**
   * Sockets the relay closed because their credential stopped being valid. Their frames are dropped
   * from the moment of the close rather than from the peer's close reply, and an agent socket among
   * them skips the reconnect grace: the agent will be refused when it comes back, so holding its
   * sessions for 15 s would only postpone the same end.
   */
  private readonly revokedSockets = new WeakSet<WebSocket>()
  private readonly rejections: ConnectionRejections

  constructor(
    private readonly corsAllowed: Set<string>,
    private readonly watchers: Pick<Watchers, 'setMayWatch'>,
    private readonly log: Pick<RelayLog, 'add'>,
    private readonly roleOf: (ws: WebSocket) => 'agent' | 'browser' | 'stream' | undefined,
    private readonly now: () => number = () => Date.now(),
  ) {
    this.rejections = new ConnectionRejections(log, now)
  }

  /** Judges a new connection. Null when it was refused or could not be judged: the socket is already closing. */
  admit(ws: WebSocket, request: http.IncomingMessage, addr: string, isLocal: boolean): { userId: number | undefined; role: 'browser' | 'first-message' } | null {
    // Before any credential is read. `isCrossSiteWebSocket` has the rule.
    if (isCrossSiteWebSocket(request.headers, this.corsAllowed)) {
      this.rejections.log(addr, WS_ORIGIN_REASON, undefined)
      refuseUnread(ws, request.socket, WS_ORIGIN_REASON)
      return null
    }

    // **Everything that reads the database is inside this try.** `getAuth` and `verifyPat` both query,
    // and this runs synchronously in the `connection` event: a throw here is uncaught and takes
    // the relay process down with every session on it. A fault closes this one socket instead (1011),
    // and is never read as "no credentials".
    try {
      // Resolved once: `hasCookieAuth`, the owner key and the principal all read this one answer. Two
      // calls were two queries, with a window where they could disagree.
      const cookie = getAuth(request)
      // DB lookup — only when the connection can't be classified without it (remote, no cookie).
      const pat = !isLocal && !cookie ? verifyPat(request) : null
      const decision = classifyConnection({
        isLocal,
        fromBrowser: request.headers.origin !== undefined,
        hasCookieAuth: cookie !== null,
        patScopes: pat?.scopes ?? null,
        patOwnerRole: pat?.ownerRole ?? null,
      })
      if (decision.action === 'reject') {
        this.rejections.log(addr, decision.reason, pat?.patId)
        refuseUnread(ws, request.socket, decision.reason)
        return null
      }
      // Only an accepted token was used; a refused one keeps its "last used".
      if (pat) touchPat(pat.patId)
      this.watchers.setMayWatch(ws, cookie !== null || (!isLocal && pat !== null && pat.scopes.includes(VIEW_SCOPE)))
      // A cookie is re-judged on loopback too: a browser there gets no loopback trust (`fromBrowser`), so its
      // sign-in is all it stands on, and a removed member or an expired session ends its socket as it would
      // remotely. A local tool with no credential has nothing to re-judge.
      if (cookie) this.principals.set(ws, { via: 'cookie', userId: cookie.userId, jwtExp: cookie.exp, pwv: cookie.pwv })
      else if (!isLocal && pat) this.principals.set(ws, { via: 'pat', userId: pat.userId, patId: pat.patId })
      if (decision.role === 'first-message') {
        this.firstMessageGrants.set(ws, { mayBrowse: decision.mayBrowse, mayRegisterAgent: decision.mayRegisterAgent })
      } else if (pat?.scopes.includes(AGENT_SCOPE)) {
        // A `view,agent` token whose owner is no longer an Admin: browsing only, and a handshake is told why.
        this.firstMessageGrants.set(ws, { mayBrowse: true, mayRegisterAgent: false })
      }
      return { userId: cookie?.userId ?? pat?.userId, role: decision.role }
    } catch (err) {
      logger.error(`WebSocket handshake failed for ${addr}:`, err)
      ws.close(1011, 'Internal error')
      return null
    }
  }

  /** Whether the relay closed this socket because its credential stopped being valid. */
  isRevoked(ws: WebSocket): boolean {
    return this.revokedSockets.has(ws)
  }

  /** What the first frame may make of this socket. Undefined adds no limit to the role `admit` gave: a local tool, which
   *  got none, may become anything, and the others are browsers already. */
  grantsOf(ws: WebSocket): { mayBrowse: boolean; mayRegisterAgent: boolean } | undefined {
    return this.firstMessageGrants.get(ws)
  }

  /** Re-derives each socket's standing from the database, and closes the ones that lost it. `affected`: see
   *  `RelayServer.onAuthChanged`. */
  revalidate(clients: Iterable<WebSocket>, affected?: AuthChange): void {
    const now = Math.floor(this.now() / 1000)
    let fault: unknown = null
    for (const ws of clients) {
      const principal = this.principals.get(ws)
      if (!principal || this.revokedSockets.has(ws) || ws.readyState !== WebSocket.OPEN) continue
      let reason: string | null
      try {
        const pat = principal.via === 'pat' ? findPat(principal.patId) : null
        const role = this.roleOf(ws)
        reason = revalidatePrincipal(principal, role, {
          userPasswordVersion: principal.via === 'cookie' ? findUser(principal.userId)?.pwv ?? null : null,
          pat,
        }, now)
        // A socket that has not introduced itself yet takes what a fresh handshake would give it now.
        if (reason === null && role === undefined && pat) {
          const again = classifyConnection({ isLocal: false, fromBrowser: false, hasCookieAuth: false, patScopes: pat.scopes, patOwnerRole: pat.ownerRole })
          if (again.action === 'accept') {
            this.firstMessageGrants.set(ws, again.role === 'browser'
              ? { mayBrowse: true, mayRegisterAgent: false }
              : { mayBrowse: again.mayBrowse, mayRegisterAgent: again.mayRegisterAgent })
          }
        }
      } catch (err) {
        // A database fault is not a revocation: closing every socket on a transient `SQLITE_BUSY` would
        // disconnect the whole team, so the others wait for the next sweep. The exception is the member
        // whose access this sweep was run for: a write just took it away, and letting their socket keep
        // sending until the database recovers is the hole this closes. Keep going rather than stopping at
        // the first fault, or a socket of that member later in the set would never be reached.
        fault ??= err
        if (affected && isAffectedBy(principal, affected)) this.closeForAuth(ws, WS_ACCESS_CHANGED_REASON)
        continue
      }
      if (reason !== null) this.closeForAuth(ws, reason)
    }
    if (fault !== null) logger.error('socket re-validation failed:', fault)
  }

  private closeForAuth(ws: WebSocket, reason: string): void {
    this.revokedSockets.add(ws)
    this.log.add(`WS connection closed — ${reason}`)
    ws.close(1008, reason)
  }
}
