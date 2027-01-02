import { randomUUID } from 'crypto'
import { WebSocket } from 'ws'
import { ownershipRefusal } from './refusals.js'
import type { Session, SessionManager } from './SessionManager.js'

/** The `client` id a connection claims in its upgrade URL's query. Read from the query alone, because `new URL` throws on a
 *  request target such as `//` (it parses as an empty host), and a throw in the `connection` handler ends the relay. */
export function clientClaimOf(url: string | undefined): string | null {
  const q = url === undefined ? -1 : url.indexOf('?')
  return q === -1 || url === undefined ? null : new URLSearchParams(url.slice(q + 1)).get('client')
}

/**
 * The owner key a connection speaks for, from the authenticated user and the client id it claimed.
 *
 * **Both halves, and a pure function so both can be tested.** The user id is what keeps a leaked client id
 * useless to anyone else — without it this would be the relay's first ownership claim a caller can forge,
 * where socket identity could not be. It comes from the cookie *or* the PAT: reading only the cookie would
 * have made every agent and every non-browser client `anon:`, which is the population most likely to have
 * its handshake URL end up in a reverse proxy's access log. The mint is what removes the fallback branch: a connection that
 * claims nothing gets an identity of its own, which is per-socket, which is the behaviour ownership had
 * before it moved off the socket.
 *
 * Exported for the test that holds the pairing. Inline in the handler it was unreachable without standing
 * up an authenticated handshake, and a mutation dropping the user id survived the whole suite.
 */
export function ownerKeyFor(
  userId: number | string | undefined,
  claimed: string | null,
): { key: string; user: string; minted: boolean } {
  const user = String(userId ?? 'anon')
  // **Mintedness is a separate field, not a marker inside the key.** A first version prefixed the mint
  // with `minted-` and had `mayShutDown` recover the fact with `includes(':minted-')` — which the client
  // controls, because `claimed` comes straight off the handshake query and is never validated. Connecting
  // as `?client=minted-1` produced `anon:minted-1` and silently disabled the shutdown gate for that
  // holder; `?client=x:minted-y` did it while keeping a real user id, so a *different* user could then
  // power the device off. Encoding a security-relevant fact in a caller-supplied string is the forgery
  // this whole key was introduced to avoid, reintroduced one layer down.
  return { key: `${user}:${claimed || randomUUID()}`, user, minted: !claimed }
}

/** Who each connection speaks for, and what that lets it do to a session. */
export class Ownership {
  /**
   * Who each socket speaks for — `<userId>:<clientId>`, the key a session's ownership is compared against.
   *
   * **Two parts, and both are load-bearing.** The client id is supplied by the caller (`?client=`), so on
   * its own it is the relay's first *forgeable* ownership claim: today's ownership is socket identity,
   * which nothing can spoof. Binding it to the authenticated user — which `getAuth` already resolves at
   * the handshake — keeps a leaked id useless to anyone else's account.
   *
   * **A connection that supplies no client id is given one**, rather than falling back to socket identity.
   * There is deliberately no fallback branch: one model, and a client that does not identify itself gets an
   * identity that happens to be per-socket, which is exactly today's behaviour.
   */
  private readonly ownerKey = new WeakMap<WebSocket, { key: string; user: string; minted: boolean }>()

  constructor(private readonly sessions: Pick<SessionManager, 'get'>) {}

  /** Records who an accepted connection speaks for. Once, before any message of its own is read. */
  identify(ws: WebSocket, userId: number | string | undefined, claimed: string | null): void {
    this.ownerKey.set(ws, ownerKeyFor(userId, claimed))
  }

  /** The key recorded for a connection, without giving it one as `ownerRecord` does. */
  recordedKeyOf(ws: WebSocket): string | undefined {
    return this.ownerKey.get(ws)?.key
  }

  /** Where a browser-role command can be dispatched, or what its sender needs to be told instead.
   *
   *  Three refusals used to be spread across seven `case` bodies as two conditions each, and the ownership
   *  one was in none of them. Collapsed here so the set is decided once: a command reaches an agent only if
   *  the session exists, **this socket holds it**, and the agent is connected. Anything else has prose the
   *  caller can act on, and each case wraps that prose in the reply type its own waiter reads.
   *
   *  The two ownership strings are one reason with different prose, the treatment `#492` settled: telling a
   *  caller the session is in use when it is idle steers it off a device it could have had.
   */
  dispatchTarget(
    ws: WebSocket,
    sessionId: string,
  ): { ok: true; session: Session } | { ok: false; message: string } {
    // Ownership first and liveness second, which is the order the refusals were written in and worth
    // keeping: a non-owner is told it does not hold the session rather than being handed the agent's
    // state. Composed rather than inlined so `device:shutdown` can take the other two checks alone.
    const session = this.sessions.get(sessionId)
    if (session && !this.ownsSession(ws, session)) return { ok: false, message: ownershipRefusal(session) }
    return this.reachableTargetWithoutOwnership(sessionId)
  }

  /** `dispatchTarget` without the ownership clause: is there a session here, and is its agent listening?
   *
   *  **The name carries the omission because a doc block does not reach an autocomplete.** This is the
   *  resolver a future handler must not pick by accident — it is the general-looking one and the unsafe
   *  one at the same time, which is the pairing worth spelling out.
   *
   *  **Still here after #527, and this paragraph used to say it would not be.** It predicted that
   *  answering "who may shut a device down" would move `device:shutdown` up to `dispatchTarget`. The
   *  answer turned out to be a *different* gate rather than that one: `mayShutDown` refuses a session
   *  another client holds and permits an unheld one, because the dashboard's unmount teardown races its
   *  own viewer socket's close and an owns-it gate refuses the teardown whenever the close lands first —
   *  leaving the device booted until the idle timer, which is the cost #527 was filed to avoid.
   *
   *  So the two are ordered rather than merged: `mayShutDown` decides *who*, this decides *whether it can
   *  be delivered at all*, and without the second a shutdown addressed to a missing session or a closed
   *  agent socket is dropped in silence and `mcp-server`'s caller burns a 30s deadline (#542).
   *
   *  The disclosure it was written to record stands: a caller that is not the holder still learns whether
   *  a session id exists and whether its agent is up.
   */
  reachableTargetWithoutOwnership(
    sessionId: string,
  ): { ok: true; session: Session } | { ok: false; message: string } {
    const session = this.sessions.get(sessionId)
    if (!session) return { ok: false, message: 'Session not found' }
    if (session.agentSocket.readyState !== WebSocket.OPEN) return { ok: false, message: 'agent offline' }
    return { ok: true, session }
  }

  /** Is `ws` the socket this session is bound to?
   *
   *  Until L5c the input path resolved the session and forwarded without asking. `clipboard:data` asks the
   *  mirror-image question (`DeviceRequests.answeredByOwnAgent`) with the reason written beside it —
   *  a second agent on the same relay must not address someone else's session — and the browser direction
   *  had no equivalent. So any authenticated client that knew a session id could drive a device another
   *  tester was looking at, and the agent's ack went to the session holder rather than to whoever asked.
   *
   *  An **unheld** session (no `browserSocket`, or one that has gone) is also not owned by the sender. That
   *  is deliberate rather than incidental: it makes an input arriving inside the reconnect grace fail fast
   *  instead of being applied to a device with nobody watching the result. */
  ownsSession(ws: WebSocket, session: Session | undefined): boolean {
    return session?.owner !== null && session?.owner === this.ownerOf(ws)
  }

  /** Which owner this socket speaks for. Every connection has one — supplied or minted — so this never
   *  answers `undefined` and two anonymous sockets can never match by both lacking an identity. */
  ownerOf(ws: WebSocket): string {
    return this.ownerRecord(ws).key
  }

  /** The principal behind a socket — a user id, or `anon` for a connection carrying no cookie and no PAT. */
  userOf(ws: WebSocket): string {
    return this.ownerRecord(ws).user
  }

  /** Everything the bind needs to record about who is joining.
   *
   *  **A socket with no record gets one of its own rather than a shared sentinel.** `RelayServer.handleConnection`
   *  seeds every accepted connection before a message can arrive, so the fallback is unreachable today —
   *  but a literal would make any two unseeded sockets *equal*, and equal keys pass `ownsSession` while
   *  equal users pass `mayShutDown`'s same-principal exemption. That rests the whole ownership invariant
   *  on one call site staying total, which is the shape of dependency the sentinel is supposed to remove.
   *  Minting keeps the answer "this socket and no other"; storing it keeps repeat calls consistent, since
   *  a fresh value each time would fail to recognise the very socket that bound the session. `minted` is
   *  `false` deliberately — the legacy exemption exists for a client that identified itself with nothing,
   *  not for one the relay failed to record. */
  ownerRecord(ws: WebSocket): { key: string; user: string; minted: boolean } {
    const known = this.ownerKey.get(ws)
    if (known) return known
    const unseeded = `unidentified:${randomUUID()}`
    const record = { key: unseeded, user: unseeded, minted: false }
    this.ownerKey.set(ws, record)
    return record
  }

  /**
   * May this socket shut the session's device down?
   *
   * **"Not someone else's" rather than "mine", and the difference is the reason #527 stayed open.** The
   * dashboard's unmount teardown sends `device:shutdown` from one socket while another socket's `close`
   * races it to the relay — two connections, no ordering — and if the close lands first the session is
   * unheld. An owns-it gate refuses the teardown there, and the device stays booted until the five-minute
   * idle timer: the path #527 named as the reason a gate could not be added at all.
   *
   * An unheld session therefore stays shutdownable by anyone authenticated, which is unchanged from today
   * — this command has never had a gate — and is written down rather than implied. What changes is the
   * case the issue is about: a device another tester is *holding* can no longer be powered off.
   */
  mayShutDown(ws: WebSocket, session: Session | undefined): boolean {
    if (session?.owner == null) return true
    if (session.owner === this.ownerOf(ws)) return true
    // **A holder that never identified itself is not gated**, because it cannot pass a gate: every one of
    // its sockets was minted a separate identity, so its own teardown socket is a stranger to the socket
    // holding the session — deterministically, not as a race. An older dashboard bundle re-attaching to an
    // upgraded relay is exactly that, and refusing it would leave a device booted until the idle timer on
    // every Back press: the cost #527 was filed to avoid, reintroduced by #527's fix.
    //
    // **Scoped to the same principal, though.** The exemption exists so a legacy client's own teardown
    // works, and its own teardown is by definition the same signed-in user — so extending it across users
    // buys nothing and would leave one tester able to power off another's device for as long as anyone is
    // running an older build. That is unchanged from before this gate existed, but "unchanged" is not a
    // reason to carry it forward when the narrower rule costs one comparison.
    return session.ownerMinted && session.ownerUser === this.userOf(ws)
  }
}
