import { createLogger } from '@tapflowio/agent-core'
import type { InputButton, InputDone, InputError, InputKey, InputPinchStart, InputTouchStart } from '@tapflowio/protocol'
import type { AdbWrapper } from './AdbWrapper.js'
import type { AndroidTouchHelper } from './AndroidTouchHelper.js'
import type { AppObservation } from './AppObservation.js'
import { outcomeMessage, wireReason, type InputOutcome } from './inputOutcome.js'
import type { KeyPresses } from './KeyPresses.js'
import type { PointerControl, SessionBackend } from './SessionBackend.js'
import type { SessionBoots } from './SessionBoots.js'
import type { SessionScreen } from './SessionScreen.js'

const logger = createLogger('android-agent')

export type TouchPoint = InputTouchStart['payload']
export type PinchPoints = InputPinchStart['payload']
export type KeyPress = InputKey['payload']
export type ButtonPress = InputButton['payload']

/** Which backend serves a gesture — tagged, because the two are told apart by role, not by class. */
type GestureBackend = { via: 'channel'; owner: PointerControl } | { via: 'helper'; owner: AndroidTouchHelper }

// A terminal input naming a session this agent holds no state for. `deviceStates` is never
// deleted, so this is an unregistered sessionId rather than an evicted one — and the relay only
// answers on an agent's behalf when the agent is *offline*, so nothing else would answer at all
// and the caller would wait out its own timeout.
export function noSessionAnswer(sessionId: string, requestId: string): InputError {
  // The `if (!sessionId) return` this used to open with is gone: the dispatcher now declares
  // `sessionId: string`, so there is no undefined to guard against and the guard would have been a
  // silent drop with nothing left that could reach it.
  return {
    type: 'input:error', sessionId, requestId, message: outcomeMessage('no-session'), reason: wireReason('no-session'),
  }
}

/** What every session's input shares. */
export interface SessionInputDeps {
  adb: Pick<AdbWrapper, 'getSerial'>
  keys: Pick<KeyPresses, 'press'>
  observation: Pick<AppObservation, 'watchOf'>
  /** Whether the device is up, as adb says. */
  isBooted(deviceId: string): Promise<boolean>
  send(message: InputDone | InputError): void
}

/** The session whose input this is. */
export interface InputSession {
  sessionId: string
  deviceId: string
  boots: Pick<SessionBoots, 'booted' | 'staleAfterRestart'>
  backend: Pick<SessionBackend, 'pointer' | 'touchHelper'>
  screen: Pick<SessionScreen, 'fromFrame' | 'sized' | 'toDevicePx' | 'toNatural'>
}

/**
 * What a session's viewer does to its device by hand: touches, pinches, keys and buttons, and the answer to each. Touches go
 * to whichever backend serves when the gesture opens; buttons and keys are always adb's.
 *
 * **One per session state, made and dropped with it.** Whoever tears the session's backend down lets its gesture go
 * (`forgetGesture`); a restarted stream does not, and the gesture's end finds out (`closeGesture`).
 */
export class SessionInput {
  /** Where the finger last was: a touch's end and its cancel carry no point of their own. */
  private lastTouchPx = { x: 0, y: 0 }
  /** The gesture in progress and the backend that opened it (#487). See `gestureOwner`. */
  private gesture: { kind: 'touch' | 'pinch' } & GestureBackend | null = null

  constructor(
    private readonly session: InputSession,
    private readonly deps: SessionInputDeps,
  ) {}

  /** The session's backend is torn down, and the gesture on it with it. */
  forgetGesture(): void {
    this.gesture = null
  }

  touchStart(at: TouchPoint): void {
    const { x, y } = this.session.screen.fromFrame(at.x, at.y, at.space)
    const g = this.openGesture('touch')
    let sent: void | Promise<void> = undefined
    if (g?.via === 'helper') {
      g.owner.touchStart(x, y)
    } else if (g?.via === 'channel') {
      const { px, py } = this.session.screen.toDevicePx(x, y)
      this.lastTouchPx = { x: px, y: py }
      sent = g.owner.touchDown(0, px, py)
      this.fire(sent)
    }
    // After the down is sent: what it hit is asked off the touch's path, once the down has reached the device — a
    // down queued behind a held up (`TouchWatch.heldUp`) would otherwise be asked about the screen before that up.
    // Not on the adb fallback (`helper`), which plays the whole gesture once its end arrives, so the down's time is
    // not when the app saw it.
    if (g?.via === 'channel') this.deps.observation.watchOf(this.session.deviceId)?.down(x, y, this.session.screen.toNatural(x, y), sent || undefined)
  }

  touchMove(to: TouchPoint): void {
    const { x, y } = this.session.screen.fromFrame(to.x, to.y, to.space)
    // A move with no gesture behind it — or one whose backend has since been replaced — is not the
    // gesture the tester made. Dropped, as iOS drops it.
    const g = this.gestureOwner('touch')
    if (g) this.deps.observation.watchOf(this.session.deviceId)?.move(x, y)
    if (g?.via === 'helper') {
      g.owner.touchMove(x, y)
    } else if (g?.via === 'channel') {
      const { px, py } = this.session.screen.toDevicePx(x, y)
      this.lastTouchPx = { x: px, y: py }
      this.fire(g.owner.touchMove(0, px, py))
    }
  }

  /** `machine` is the relay's mark of a tap no person made. */
  touchEnd(requestId: string, machine: boolean): void {
    const closed = this.closeGesture('touch')
    const watch = this.deps.observation.watchOf(this.session.deviceId)
    // A machine's tap (the relay's mark) observed on the gRPC channel: its up waits in the channel's queue for its
    // down's hit, which it otherwise always beats (`TouchWatch.heldUp`). A person's tap is never held.
    const owner = closed.via === 'channel' ? closed.owner : undefined
    const held = owner?.holdUntil && machine ? watch?.heldUp() : undefined
    if (closed.via === 'none') watch?.cancel()
    else watch?.up(this.session.sessionId, requestId, held)
    const isStale = this.session.boots.staleAfterRestart()
    const { x: upX, y: upY } = this.lastTouchPx
    // terminal of a tap/swipe → ack the gesture, on what the dispatch actually reported
    void (async () => {
      const outcome = closed.via === 'none' ? closed.outcome
        : closed.via === 'helper' ? await closed.owner.touchEnd()
        : await this.dispatchTo(closed.owner, () => {
          // In the same turn as the up, so a down sent while it waits queues behind it.
          if (held) closed.owner.holdUntil?.(held)
          return closed.owner.touchUp(0, upX, upY)
        })
      // A held up can outlive its channel (a stream restart replaces the client mid-wait): the pointer stays down on
      // the emulator, which outlives the client, so the channel that serves now lets it go (design review). An up
      // the old channel did deliver makes this a second, unmatched up, which is harmless (as in `closeGesture`).
      const now = held && owner ? this.session.backend.pointer : null
      if (now && now !== owner) this.fire(now.touchUp(0, upX, upY))
      await this.ackInput(outcome, isStale, requestId)
    })().catch((e) => logger.error('input:touch:end ack failed:', e))
  }

  /**
   * A client leaving mid-gesture (#1115). Closed through `closeGesture` like an end — the record goes now, before
   * anything awaits, so the end the client sends next finds nothing to complete — but cancelled rather than
   * completed. No ack: the client is leaving, and that end is answered.
   */
  touchCancel(): void {
    const { x, y } = this.lastTouchPx
    this.deps.observation.watchOf(this.session.deviceId)?.cancel()
    const closed = this.closeGesture('touch', (pc) => pc.touchCancel(0, x, y))
    if (closed.via === 'helper') closed.owner.touchCancel()
    else if (closed.via === 'channel') {
      const owner = closed.owner
      void this.dispatchTo(owner, () => owner.touchCancel(0, x, y))
    }
  }

  pinchStart(at: PinchPoints): void {
    const f0 = this.session.screen.fromFrame(at.f0.x, at.f0.y, at.space)
    const f1 = this.session.screen.fromFrame(at.f1.x, at.f1.y, at.space)
    const g = this.openGesture('pinch')
    if (g?.via === 'helper') {
      g.owner.pinchStart(f0.x, f0.y, f1.x, f1.y)
    } else if (g?.via === 'channel') {
      const { px: px1, py: py1 } = this.session.screen.toDevicePx(f0.x, f0.y)
      const { px: px2, py: py2 } = this.session.screen.toDevicePx(f1.x, f1.y)
      this.fire(g.owner.pinchStart(px1, py1, px2, py2))
    }
  }

  pinchMove(to: PinchPoints): void {
    const f0 = this.session.screen.fromFrame(to.f0.x, to.f0.y, to.space)
    const f1 = this.session.screen.fromFrame(to.f1.x, to.f1.y, to.space)
    const g = this.gestureOwner('pinch')
    if (g?.via === 'helper') {
      g.owner.pinchMove(f0.x, f0.y, f1.x, f1.y)
    } else if (g?.via === 'channel') {
      const { px: px1, py: py1 } = this.session.screen.toDevicePx(f0.x, f0.y)
      const { px: px2, py: py2 } = this.session.screen.toDevicePx(f1.x, f1.y)
      this.fire(g.owner.pinchMove(px1, py1, px2, py2))
    }
  }

  pinchEnd(requestId: string): void {
    const closed = this.closeGesture('pinch')
    const isStale = this.session.boots.staleAfterRestart()
    void (async () => this.ackInput(
      closed.via === 'none' ? closed.outcome
        : closed.via === 'helper' ? closed.owner.pinchEnd()   // 'unsupported' — the adb path has no pinch at all
        : await this.dispatchTo(closed.owner, () => closed.owner.pinchEnd()),
      isStale, requestId,
    ))().catch((e) => logger.error('input:pinch:end ack failed:', e))
  }

  key(requestId: string, press: Partial<KeyPress> | undefined): void {
    const isStale = this.session.boots.staleAfterRestart()
    void (async () => {
      const serial = this.deps.adb.getSerial(this.session.deviceId)
      if (!serial) return this.ackInput('channel-down', isStale, requestId)
      // `modifiers` is optional in the contract and iOS already defaults it; match that here so
      // both agents read the same message the same way.
      const { code, modifiers } = press ?? {}
      if (code === undefined) return this.ackInput('malformed', isStale, requestId)
      return this.ackInput(await this.deps.keys.press(serial, code, modifiers ?? 0), isStale, requestId)
    })().catch((e) => logger.error('input:key ack failed:', e))
  }

  button(requestId: string, press: Partial<ButtonPress> | undefined): void {
    // Buttons go through the adb helper on BOTH backends — this is the path that actually runs
    // a command in production, so its outcome is the one that matters most here.
    // Destructuring inside the async body: doing it out here would throw synchronously on a
    // malformed payload, and the ws dispatch swallows that, leaving the caller with no ack.
    const isStale = this.session.boots.staleAfterRestart()
    void (async () => {
      const { name } = press ?? {}
      const helper = this.session.backend.touchHelper
      if (name === undefined) return this.ackInput('malformed', isStale, requestId)
      if (!helper) return this.ackInput('channel-down', isStale, requestId)
      return this.ackInput(await helper.pressButton(name), isStale, requestId)
    })().catch((e) => logger.error('input:button ack failed:', e))
  }

  /**
   * Open a gesture on the backend that serves it now, and remember which one (#487).
   *
   * **Chosen once, when it opens.** The opening and closing frames used to pick their backend by
   * different conditions — the opening ones also asked for `videoWidth` — and a stream restart puts
   * the adb helper up before the pointer channel, so a gesture could open on the helper and close on
   * the channel: a touch-up with no touch-down, answered `delivered`, and a helper left mid-gesture
   * that tapped the abandoned position on the next end it received. iOS records the process that took
   * the opening frame for the same reason (`TouchHelper.gestureProc`); this is that, by identity.
   *
   * One slot, and the last opener wins. A pinch left open under a new touch would keep its second
   * pointer down on the channel, but no sender reaches that: the viewer always sends `pinch:end` on
   * leaving pinch mode, and neither MCP nor the flow runner pinches.
   */
  private openGesture(kind: 'touch' | 'pinch'): GestureBackend | null {
    const pc = this.session.backend.pointer
    const backend: GestureBackend | null = pc && this.session.screen.sized ? { via: 'channel', owner: pc }
      : this.session.backend.touchHelper ? { via: 'helper', owner: this.session.backend.touchHelper }
      : null
    this.gesture = backend ? { kind, ...backend } : null
    return backend
  }

  /** The open gesture's backend, if it is of `kind` and that backend is still the one serving the
   *  session — compared by identity, so a channel a restart replaced is not mistaken for its successor. */
  private gestureOwner(kind: 'touch' | 'pinch'): GestureBackend | null {
    const g = this.gesture
    if (!g || g.kind !== kind) return null
    const current = g.via === 'channel' ? g.owner === this.session.backend.pointer : g.owner === this.session.backend.touchHelper
    return current ? g : null
  }

  /**
   * Close the open gesture and say what to do with its end. **The record is released here, before any
   * dispatch awaits** — the helper's end takes hundreds of ms, the viewer does not wait for acks between
   * taps, and clearing it afterwards would erase the next tap's record.
   *
   * **Ownership before readiness**, as on iOS. A gesture whose backend a restart dropped is `no-gesture`
   * even while nothing is up yet: its touch-down did land, and the stream heals by itself, so
   * `channel-down` would toast "not reaching this device" and tell MCP to reconnect for nothing. Only
   * with no gesture at all and no backend either is the channel what there is to report.
   */
  private closeGesture(
    kind: 'touch' | 'pinch',
    // How a pointer left down on a replaced channel is let go: an up for an end, a cancel for a cancel (#1115) —
    // an up there would complete the gesture the cancel exists to stop.
    release: (pc: PointerControl) => void | Promise<void> = (pc) => (kind === 'touch' ? pc.touchUp(0, this.lastTouchPx.x, this.lastTouchPx.y) : pc.pinchEnd()),
  ): GestureBackend | { via: 'none'; outcome: InputOutcome } {
    // An end of the other kind closes nothing: a stray touch end must not take an open pinch's record
    // with it, or the pinch's own end would find nothing and leave its second pointer down.
    if (this.gesture && this.gesture.kind !== kind) return { via: 'none', outcome: 'no-gesture' }
    const opened = this.gesture
    const backend = this.gestureOwner(kind)
    this.gesture = null
    if (backend) return backend
    // **Released anyway, and still answered `no-gesture`.** A gRPC client is stateless: whether a
    // pointer is down is the emulator's state, and it outlives the client a restart replaced — left
    // alone, the next tap's press arrives on a pointer already down and reads as a drag from here.
    // Best effort, on whatever channel serves now; on scrcpy an unmatched release is harmless. With no
    // channel up yet there is nothing to send it on. It goes on the new client's queue, which cannot order it
    // after a press still in flight on the replaced one — a restart in mid-tap is the window.
    const pc = this.session.backend.pointer
    if (opened?.via === 'channel' && pc) {
      this.fire(release(pc))
    }
    if (!opened && !pc && !this.session.backend.touchHelper) return { via: 'none', outcome: 'channel-down' }
    return { via: 'none', outcome: 'no-gesture' }
  }

  // Await a pointer-channel write and turn it into an outcome. scrcpy's methods are synchronous and
  // return void, so `await` is a no-op there and `isReady()` is the whole signal; gRPC rejects, with a
  // deadline on input RPCs.
  //
  // The deadline is **not** a licence to retry, and this comment used to say it was. It cancels our
  // call, not a request the emulator already applied — and since an unreachable emulator rejects on its
  // own in 4ms, the case the deadline actually fires in is a connected-but-unresponsive emulator, where
  // whether the input landed is unknowable and a retry can double it. AGENTS.md carries the full
  // reasoning under "What the deadline does and does not buy".
  private async dispatchTo(pc: PointerControl, write: () => void | Promise<void>): Promise<InputOutcome> {
    if (!pc.isReady()) return 'channel-down'
    try {
      await write()
      return 'delivered'
    } catch (e) {
      logger.error(`pointer dispatch failed: ${e instanceof Error ? e.message : String(e)}`)
      return 'failed'
    }
  }

  // Fire-and-forget a pointer call: gRPC methods are async (swallow rejection), scrcpy sync (no-op).
  private fire(r: void | Promise<void>): void {
    if (r) r.catch(() => {})
  }

  // Ack a terminal input. `input:done` = the input reached a live channel on a booted device (not a
  // landing guarantee — `adb shell input` and HID are both fire-and-forget once accepted).
  // Everything else is `input:error` with the reason, because collapsing the reasons would report a
  // dead channel for an input we simply do not implement. See inputOutcome.ts.
  // `isStale` is taken by the caller when the message arrives, before
  // it awaits the dispatch. Taking it here would be too late: a reboot that started under that
  // await would already have been counted, and caching `booted` across it poisons every later input
  // on the session, since they all skip the verify.
  //
  // `requestId` joins `isStale` as a caller-captured parameter, for the same reason stated above it: state
  // moves under the awaited dispatch, and a correlator read from shared state would answer one input with
  // another's id — #499 rebuilt inside the agent.
  private async ackInput(outcome: InputOutcome, isStale: () => boolean, requestId: string): Promise<void> {
    // Only worth verifying the device when we believe we dispatched: every other outcome already
    // knows why it failed, and asking adb would add a round trip to say the same thing.
    const resolved: InputOutcome = outcome !== 'delivered'
      ? outcome
      : (this.session.boots.booted || (await this.deps.isBooted(this.session.deviceId))) ? 'delivered' : 'not-booted'
    if (resolved === 'delivered' && !isStale()) this.session.boots.booted = true // cache the verify
    this.deps.send(
      resolved === 'delivered'
        ? { type: 'input:done', sessionId: this.session.sessionId, requestId }
        : { type: 'input:error', sessionId: this.session.sessionId, requestId, message: outcomeMessage(resolved), reason: wireReason(resolved) })
  }
}
