import type { WebSocket } from 'ws'

// Ping every socket each interval; a missed pong window (~2× this) terminates the dead socket.
export const HEARTBEAT_MS = 30_000

/** Which sockets still answer. The relay's sweep pings them all and ends the ones that do not; occupancy asks here too,
 *  so that a session whose holder has gone quiet can be taken. */
export class SocketLiveness {
  /**
   * When each socket last answered a ping. WeakMap → no manual cleanup on close (GC handles it).
   *
   * **A timestamp, not the swept boolean it replaced.** That flag was set `false` for *every* socket at the
   * start of each sweep and back to `true` only when the pong returned, so a perfectly healthy socket read
   * as dead for the whole round trip — a normal state on a 30s cycle rather than an edge case. And the
   * window is longest for exactly the socket that matters: video goes out on `browserSocket`, and the ping
   * is written behind whatever is already queued there, so an external viewer's pong can take a second or
   * two.
   *
   * That was invisible while the flag only decided termination, because a sweep that finds `false` has by
   * definition already waited a full interval. Reading it to answer *"is this holder alive right now"* is
   * what exposes it: occupancy would hand a live tester's session away, and `busy` would flash a device as
   * free every 30 seconds — the dashboard polls every 5s and `disabled={isBusy}`, so the UI would open the
   * button rather than a race being needed.
   */
  private readonly lastPongAt = new WeakMap<WebSocket, number>()

  constructor(private readonly now: () => number = () => Date.now()) {}

  /** A fresh socket counts as having just answered, and each pong renews it. */
  track(ws: WebSocket): void {
    this.lastPongAt.set(ws, this.now())
    ws.on('pong', () => this.lastPongAt.set(ws, this.now()))
  }

  /**
   * Has this socket answered recently enough to be treated as present?
   *
   * `1.5` intervals rather than one: a pong that arrives *during* a sweep must not be read as late, and a
   * socket pinged at the end of one interval has until halfway through the next. The cost is that a
   * genuinely dead socket is recognised in up to 45s instead of 30 — **and 45 seconds with no false
   * negative beats 30 with one every cycle**, because a false negative here does not merely delay: it
   * hands a live tester's session to whoever asked next.
   */
  isAlive(ws: WebSocket): boolean {
    const at = this.lastPongAt.get(ws)
    // **No entry means just connected, not dead.** `track` seeds one, but a socket is in
    // `wss.clients` from the upgrade, so there is a tick where a sweep could see it first — and the flag
    // this replaced was explicitly safe there ("alive until proven otherwise"). Reading absence as dead
    // would terminate a connection that had done nothing wrong, and occupancy would read the same absence
    // as a free session.
    if (at === undefined) return true
    return this.now() - at <= HEARTBEAT_MS * 1.5
  }

  pongAgeSeconds(ws: WebSocket): number | string {
    const at = this.lastPongAt.get(ws)
    return at === undefined ? '?' : Math.round((this.now() - at) / 1000)
  }
}
