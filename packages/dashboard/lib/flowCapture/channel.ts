import type { BrowserToRelay, ReachResult, ReachTarget, RunResetItem, RunResetReport, UIElement } from '@tapflowio/protocol'
import type { InterfaceTurn } from '@tapflowio/protocol/screen'
import {
  newRequestId, parseUITreeResponse, predatesFieldRoute, reachRequest, readFieldBody, readReachResults, type FieldRead, RelayClosedError, RelayHttpError, SessionChannel, type NetworkPosition, type RelayMsg, type SessionDevice,
} from '@tapflowio/flow-runner/browser'
import type { CaptureTap } from './tap'

/**
 * A GET with the cookie whose rejection — no connection, or a deadline's abort — is a `RelayHttpError` with status 0, as
 * `RelayClient` makes it. Thrown as it came, a read cut off at its deadline was not transient to `treeQueryFailure`, and
 * the settle wait stopped the whole replay on "signal timed out" instead of going on with the last read it had.
 */
async function get(path: string, what: string, signal?: AbortSignal): Promise<Response> {
  try {
    return await fetch(path, { credentials: 'include', ...(signal ? { signal } : {}) })
  } catch (e) {
    throw new RelayHttpError(`${what} failed: ${(e as Error).message}`, 0, { cause: e })
  }
}

/**
 * How long the dialog waits for a run reset (#1139): the agent's budget (`RUN_RESET_BUDGET_MS`, 60 s), the longest step
 * that can still be running when it ends — an iOS reinstall, 10 s to find the bundle, 10 s to uninstall, 30 s to install
 * — one more step's 10 s (a pasteboard clear, Android's late `pm clear`), and room. Held to those by
 * `scripts/__tests__/bootDeadlineOutlivesAgent.test.mjs`, since a waiter that gives up first replaces the agent's report
 * with a bare timeout. Under the relay's 180 s for a request a rebind strands.
 */
const RUN_RESET_WAIT_MS = 150_000

/** How long a closed dialog waits for the device to say its network is back: flow-runner's `NETWORK_ANSWER_MS`. */
const PUT_BACK_WAIT_MS = 25_000
const PUT_BACK_AGAIN_MS = 500

/** What a run reset did. The protocol's report, with any item this dialog does not name kept as the agent said it. */
export type HeldResetReport = RunResetReport

/**
 * flow-runner's session semantics over the dashboard's own socket (#1125): the same waiters, gestures and acks
 * `tapflow flow run` uses, so a flow verified here behaves as it will in CI. Built inside the dialog's chunk — the
 * viewer hands over a `CaptureTap` that imports none of this.
 */
export class DashboardSessionChannel extends SessionChannel {
  private readonly detach: Array<() => void> = []
  /** While a replay runs: the network position it owes the person's device (`leavingNetwork`). */
  networkAfter: NetworkPosition | undefined
  readonly sessionId: string
  private closed = false
  /** A reset the agent has yet to answer. */
  private resetting: string | undefined

  // `viewer`, not `tap`: `SessionChannel.tap` is the gesture.
  constructor(private readonly viewer: CaptureTap) {
    super()
    this.sessionId = viewer.sessionId
    // The chrome and postures came at the join and the boot, before this channel existed.
    this.seed(viewer.sessionId, viewer.chrome(), viewer.postures())
    this.detach.push(viewer.subscribe((msg) => this.dispatch(msg as unknown as RelayMsg)))
    this.detach.push(viewer.onConnectionLost(() => this.connectionLost('the connection to the relay closed')))
  }

  protected send(msg: BrowserToRelay): void {
    // The replay cut off would go on touching the device until it notices, recorded as the person's.
    if (this.closed) throw new RelayClosedError('the capture dialog closed')
    // The socket drops what it cannot send; the channel's contract is to throw, so a request fails now instead of
    // waiting out its deadline for an answer to a message that never left.
    if (!this.viewer.send(msg)) throw new RelayClosedError('the connection to the relay is not open')
  }

  /**
   * Reset the session's device the way `tapflow flow run` resets one before a run (#1139): `apps` as freshly installed,
   * then the device-wide items, the network and the turn. The report says what was done; `undefined` when the agent
   * does not take the request, so the replay goes on from the app's data alone and says the device was not reset.
   * Here rather than on flow-runner's channel: only this dialog asks, and it ships inside the relay that forwards it,
   * where an older relay would drop the request without a word.
   */
  async runReset(sessionId: string, apps: string[]): Promise<HeldResetReport | undefined> {
    const requestId = newRequestId()
    this.send({ type: 'device:run-reset', sessionId, requestId, payload: { apps } })
    this.resetting = requestId
    const msg = await this.waitFor(
      (m) => (m['type'] === 'device:run-reset-done' || m['type'] === 'device:run-reset-error') && m['requestId'] === requestId,
      RUN_RESET_WAIT_MS,
      'reset the device',
      sessionId,
    ).finally(() => { if (!this.closed) this.resetting = undefined })
    if (msg['type'] === 'device:run-reset-done') return readReport(msg['report'])
    if (msg['reason'] === 'unsupported') return undefined
    throw this.failed(sessionId, typeof msg['message'] === 'string' ? msg['message'] : 'the device could not be reset')
  }

  /**
   * Stop listening. Waiters still pending are failed as on a lost connection. Closed under a replay, it puts the network
   * back, and the promise settles once the device has answered: hold the pause on recording until then, or what the replay
   * left and the putting back are recorded as the person's.
   */
  close(): Promise<void> | undefined {
    const after = this.networkAfter
    // Lifted now: what the replay sends after this is refused, the end of its gesture included.
    if (after !== undefined) {
      try { this.liftOpenGesture(this.sessionId) } catch { /* the socket is gone: nothing reaches the device */ }
    }
    this.closed = true
    // A reset still running brings the device online after whatever is sent now.
    const reset = after === 'offline' ? this.resetting : undefined
    const ended = after === undefined ? undefined : reset ? this.afterReset(reset, after) : this.putBack(after)
    for (const off of this.detach.splice(0)) off()
    this.connectionLost('the capture dialog closed')
    return ended
  }

  private async afterReset(requestId: string, after: NetworkPosition): Promise<void> {
    // Nothing of this dialog's switches the network now, so an answer to a switch is one the person made since: theirs
    // stands. The reset can still undo it, so it is put back too.
    let to = after
    await this.heard((m) => {
      const said = m['type'] === 'network:state' && m['requestId'] !== undefined ? m['payload'] as { offline?: unknown; reason?: unknown } | undefined : undefined
      if (typeof said?.offline === 'boolean' && said.reason !== 'state-unconfirmed') to = said.offline ? 'offline' : 'online'
      return m['requestId'] === requestId
    }, RUN_RESET_WAIT_MS)
    await this.putBack(to)
  }

  /** Asked again while the device cannot say where it is, as `FlowNetwork` asks: it can be in either position. */
  private async putBack(after: NetworkPosition): Promise<void> {
    const until = Date.now() + PUT_BACK_WAIT_MS
    for (;;) {
      const requestId = newRequestId()
      const answered = this.heard((m) => m['requestId'] === requestId, until - Date.now())
      // Past this channel's own `send`, which refuses it by now.
      if (!this.viewer.send({ type: 'network:set', sessionId: this.viewer.sessionId, requestId, payload: { offline: after === 'offline' } })) return
      const said = await answered
      const unsure = said?.['type'] === 'network:state' && (said['payload'] as { reason?: unknown } | undefined)?.reason === 'state-unconfirmed'
      if (!unsure || Date.now() + PUT_BACK_AGAIN_MS >= until) return
      await new Promise((r) => setTimeout(r, PUT_BACK_AGAIN_MS))
    }
  }

  /** The first message `wanted`, on the viewer's socket after this channel stopped listening; `undefined` when the
   *  connection is lost or it never comes. */
  private heard(wanted: (m: RelayMsg) => boolean, timeoutMs: number): Promise<RelayMsg | undefined> {
    return new Promise((resolve) => {
      const done = (m?: RelayMsg) => { clearTimeout(timer); off(); lost(); resolve(m) }
      const timer = setTimeout(() => done(), timeoutMs)
      const off = this.viewer.subscribe((msg) => { if (wanted(msg as unknown as RelayMsg)) done(msg as unknown as RelayMsg) })
      const lost = this.viewer.onConnectionLost(() => done())
    })
  }

  /** The tree with the app's turn, over the browser's fetch and cookie; failures judged as `RelayClient` judges them. */
  async queryUITreeWithTurn(sessionId: string, signal?: AbortSignal): Promise<{ elements: UIElement[]; interfaceTurn?: InterfaceTurn; aspect?: number }> {
    try {
      const res = await get(`/api/v1/sessions/${sessionId}/ui-tree`, 'ui-tree query', signal)
      if (!res.ok) throw new RelayHttpError(`ui-tree query failed: ${res.status}`, res.status)
      return parseUITreeResponse(await res.json())
    } catch (e) {
      throw this.treeQueryFailure(sessionId, e)
    }
  }

  async queryUITree(sessionId: string, signal?: AbortSignal): Promise<UIElement[]> {
    return (await this.queryUITreeWithTurn(sessionId, signal)).elements
  }

  /**
   * Where touches meant for `targets` land, as the device's agent judges them (#1125), so Verify taps where CI will.
   * The relay this dialog ships in has the route; an answer it cannot use is every target `unknown`.
   */
  async reach(sessionId: string, targets: ReachTarget[], signal?: AbortSignal): Promise<ReachResult[]> {
    let res: Response
    try {
      res = await fetch(`/api/v1/sessions/${sessionId}/reach`, { ...reachRequest(targets, signal), credentials: 'include' })
    } catch (e) {
      throw this.treeQueryFailure(sessionId, new RelayHttpError(`reach query failed: ${(e as Error).message}`, 0, { cause: e }))
    }
    if (!res.ok) throw this.treeQueryFailure(sessionId, new RelayHttpError(`reach query failed: ${res.status}`, res.status))
    return readReachResults(await res.json().catch(() => null), targets.length)
  }

  /** The focused field, for an `assertField` step (#1486), which no capture writes yet; failures judged as `RelayClient` judges them. */
  async readField(sessionId: string, signal?: AbortSignal): Promise<FieldRead> {
    try {
      const res = await get(`/api/v1/sessions/${sessionId}/field`, 'field query', signal)
      // Read before the status is judged: a 200 or a 404 cut off is a fetch that failed, never an old relay's answer; any
      // other status keeps its meaning without the body.
      let text = ''
      try {
        text = await res.text()
      } catch (e) {
        if (res.ok || res.status === 404) throw new RelayHttpError(`field query failed: ${(e as Error).message}`, 0, { cause: e })
      }
      if (!res.ok) {
        let error: unknown
        try { error = (JSON.parse(text) as { error?: unknown } | null)?.error } catch { /* not JSON: a proxy's page */ }
        throw new RelayHttpError(typeof error === 'string' ? error : `field query failed: ${res.status}`, res.status)
      }
      let body: unknown
      try { body = JSON.parse(text) } catch (e) { throw new RelayHttpError(`field query returned invalid JSON: ${(e as Error).message}`, 200, { cause: e }, true) }
      return readFieldBody(body)
    } catch (e) {
      if (predatesFieldRoute(e)) return { field: null, reason: 'relay-predates' }
      throw this.treeQueryFailure(sessionId, e)
    }
  }

  /** A JPEG: the relay's default is a full-size PNG, one to three megabytes a step. */
  async screenshot(sessionId: string, signal?: AbortSignal): Promise<Uint8Array> {
    const res = await get(`/api/v1/sessions/${sessionId}/screenshot?format=jpeg`, 'screenshot', signal)
    if (!res.ok) throw new RelayHttpError(`screenshot failed: ${res.status}`, res.status)
    return new Uint8Array(await res.arrayBuffer())
  }
}

/** The channel is the device: it has the reads `SocketFlowDriver` needs beside the inputs. */
export function sessionDevice(channel: DashboardSessionChannel): SessionDevice {
  return channel
}

/** An agent's report, read item by item: a malformed one counts as nothing done rather than a reset device. */
function readReport(value: unknown): HeldResetReport {
  const items = (v: unknown) => (Array.isArray(v) ? v.filter((i): i is RunResetItem => typeof i === 'string') : [])
  const r = typeof value === 'object' && value !== null ? value as Record<string, unknown> : {}
  return { done: items(r['done']), failed: items(r['failed']) }
}
