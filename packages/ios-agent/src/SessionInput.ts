import { createLogger } from '@tapflowio/agent-core'
import type { InputDone, InputError, InputErrorReason, KeyboardToggled, InputButton, InputKey, InputPinchStart, InputTouchStart } from '@tapflowio/protocol'
import type { AppObserver } from './AppObserver.js'
import type { AppUnderTest } from './AppUnderTest.js'
import type { SessionFrame } from './DeviceFrames.js'
import type { FoldableDevices } from './FoldableDevices.js'
import { FoldableInput } from './FoldableInput.js'
// Cross-platform button name → iOS device-chrome button name. Chrome uses hyphens and "power" (not "lock"); MCP's
// vocabulary uses underscores. Names not listed (incl. the raw chrome names the dashboard sends) pass through. In
// protocol so flow-runner refuses, before a run, exactly the names this handler would answer with a no-op.
import { IOS_BUTTON_ALIASES } from '@tapflowio/protocol/buttons'
import type { InputChannel, KeyboardDevice, LiftHold } from './InputChannel.js'
import { KEY_CODE_MAP } from './KeyCodeMap.js'
import type { OfferedDevices } from './OfferedDevices.js'
import type { SessionBoots } from './SessionBoots.js'
import type { SimctlWrapper } from './SimctlWrapper.js'
import { TouchHelper } from './TouchHelper.js'
import type { TouchRecorder } from './TouchRecorder.js'

const logger = createLogger('ios-agent')

// How long a boot holds `device:ready` for a single-panel device's touch helper (#1114). The helper is replaced on every
// boot and drops what it is sent until it says it is ready — 180–250ms when measured, at a boot and after a death — so a
// client that acts on `ready` at once was refused its first input. The same as `TouchHelper`'s own start-up deadline:
// a helper not ready by then is being replaced, and `ready` goes out anyway, leaving the input refused with
// `channel-starting` as before rather than a device with a picture and no boot answer.
export const TOUCH_READY_WAIT_MS = 5_000

// Human prose for each reason. Not in `@tapflowio/protocol`: that package's main entry must stay
// runtime-free so it erases under `import type` and never reaches the dashboard bundle — a lookup
// table is a runtime value. The `reason` on the wire is the machine-readable half; this is only what
// a human reads, and each agent owns its own wording.
const INPUT_ERROR_MESSAGES: Record<InputErrorReason, string> = {
  'not-booted': 'device not booted',
  'channel-unavailable': 'input channel not ready',
  'channel-starting': 'the input channel is still starting — retry in a moment',
  'dispatch-failed': 'the device rejected the input',
  unsupported: 'this input is not supported on the active connection to the device',
  malformed: 'this input does not fit what the device is doing',
  'no-gesture': 'no gesture is in progress to complete — start a new one',
  // The relay is the only producer of this one — an agent has no way to know which socket asked. Present
  // because the map is exhaustive, which is what makes a new reason a decision rather than an omission.
  'not-session-owner': 'this input was addressed to a session the sender does not hold',
  // Sent only on `input:type-error`, whose wording is the paste's own (`TextTyper`); here for exhaustiveness.
  unconfirmed: 'the input was sent and could not be confirmed; it may still land',
  // Android's (#1126): iOS presses every key on the shared list, with any modifiers. Here for exhaustiveness.
  'device-lacks': 'this device cannot press that key or combination',
  // Sent only on `input:type-error`, whose wording is `TextTyper`'s; here for exhaustiveness.
  'field-refused': 'the focused field refuses this input; nothing was sent',
  // Sent only on `input:type-error`, whose wording is `TextTyper`'s; here for exhaustiveness.
  'input-rejected': 'the app refused this input; nothing was typed',
}

export type TouchPoint = InputTouchStart['payload']
export type PinchPoints = InputPinchStart['payload']
export type KeyPress = InputKey['payload']
export type ButtonPress = InputButton['payload']

/**
 * **The one place a device's input path is chosen** (see `InputChannel`). A device with more than one
 * integrated panel gets `FoldableInput` over its in-simulator helper; every other device gets the Indigo
 * `TouchHelper` it always had. A multi-panel device is never given a `TouchHelper`: its writes would
 * answer success and land on a dark panel or nowhere.
 */
export function openInputChannel(deviceId: string, { devices, foldables }: {
  devices: Pick<OfferedDevices, 'isMultiPanel'>
  foldables: Pick<FoldableDevices, 'start' | 'helper' | 'litPanel'>
}): InputChannel {
  if (!devices.isMultiPanel(deviceId)) return new TouchHelper(deviceId)
  foldables.start(deviceId)
  return new FoldableInput({
    guest: () => foldables.helper(deviceId) ?? null,
    // The display UUID of the panel it is showing, or null if not known yet.
    litScreen: () => foldables.litPanel(deviceId)?.uuid ?? null,
  })
}

// A terminal input naming a session this agent holds no state for. Reachable in a way that is
// genuinely disputed: `sessionRebind.test.ts` records that a restarted agent is re-seeded from
// `agent:registered`, so `!state` should never fire — but `registeredSessions` carries one entry
// per *device* (`RelayServer.ts`, `byDeviceId`), and the relay's own comment there notes that one
// device can now sit behind two sessions, which leaves the second unseeded. Answering costs four
// lines; staying silent costs a terminal input swallowed and the caller's own fallback reporting
// success. Android already answers, and `channel-unavailable` is what it maps this to.
export function noSessionAnswer(sessionId: string, requestId: string): InputError {
  // The `if (!sessionId) return` this used to open with is gone: the dispatcher now declares
  // `sessionId: string`, so there is no undefined to guard against and the guard would have been a
  // silent drop with nothing left that could reach it.
  return {
    type: 'input:error', sessionId, requestId,
    message: INPUT_ERROR_MESSAGES['channel-unavailable'],
    reason: 'channel-unavailable' satisfies InputErrorReason,
  }
}

/**
 * Why a write was refused. The helper's boolean says only "no".
 *
 * `kind` matters because the two questions were decided at different times. Readiness is about now;
 * a continuation frame's fate was decided when the gesture opened. A gesture whose opening frame
 * was refused inside the start-up window owns nothing, so its terminal frame can never land no
 * matter how ready the helper has since become — and reading readiness first answered `malformed`
 * ("never retry") for precisely the case `channel-starting` exists to serve. Ownership is therefore
 * checked first for continuations, which is also the right answer when the helper died mid-gesture
 * and its replacement is still starting: waiting would not help either.
 *
 * Safe to read at the ack site rather than inside the write, because iOS writes are synchronous —
 * but only for the question readiness answers. That is why ownership is asked separately.
 */
function refusalReason(helper: InputChannel | null, kind: 'continuation' | 'standalone'): InputErrorReason {
  const state = helper?.inputState() ?? 'unavailable'
  // No channel at all dominates: the caller must reconnect, and telling it to re-open a gesture
  // would send it round a loop that cannot succeed.
  if (state === 'unavailable') return 'channel-unavailable'
  // Then ownership, and only for a continuation. A gesture whose opening frame never landed owns
  // nothing, so its terminal frame can never be delivered however ready the helper has become —
  // which is why readiness must not be consulted first here.
  //
  // A consequence worth stating: `channel-starting` is unreachable for a continuation. Owning a
  // gesture requires an opening frame to have landed, which requires the helper to have been ready,
  // so a continuation is never refused *merely* because the channel is still coming up. Standalone
  // inputs — a key, a button — are the ones that get that answer.
  if (kind === 'continuation' && !helper?.ownsGesture()) return 'no-gesture'
  return state === 'starting' ? 'channel-starting' : 'no-gesture'
}

/** What every session's input shares. */
export interface SessionInputDeps {
  simctl: Pick<SimctlWrapper, 'hideSoftwareKeyboard' | 'showSoftwareKeyboard'>
  app: Pick<AppUnderTest, 'current'>
  appObserver: Pick<AppObserver, 'awaitSwitch'>
  touches: Pick<TouchRecorder, 'noteDown' | 'lastGesture' | 'record'>
  openChannel(deviceId: string): InputChannel
  /** Whether the device is up, as simctl says. */
  isBooted(deviceId: string): Promise<boolean>
  /** What a gesture's down and up are noted by. The touch records pair by the same one. */
  clock(): number
  /** How long `awaitReady` waits (`TOUCH_READY_WAIT_MS`). */
  readyWaitMs: number
  send(message: InputDone | InputError | KeyboardToggled): void
}

/**
 * What a session's viewer does to its device by hand: touches, pinches, keys, buttons and the software keyboard, through
 * the device's input channel, and the answer to each.
 *
 * **One per session state, made and dropped with it.** Whoever drops the state stops this first.
 */
export class SessionInput implements KeyboardDevice {
  /** The device's input channel — `TouchHelper` or `FoldableInput`, chosen in `openInputChannel` only. */
  touchHelper: InputChannel | null = null
  // tracks whether the software keyboard is currently visible so we can send ⌘K
  // in the correct direction. reset to false on any hardware key event because
  // iOS auto-hides the software keyboard whenever a hardware key is pressed.
  softKeyboardVisible = false
  /** When the finger now down, or last down, went down, while it has not moved. */
  private stillSince: number | null = null

  constructor(
    private readonly session: { deviceId: string; sessionId: string; boots: Pick<SessionBoots, 'booted'>; frame: Pick<SessionFrame, 'chrome'> },
    private readonly deps: SessionInputDeps,
  ) {}

  get deviceId(): string { return this.session.deviceId }
  private get sessionId(): string { return this.session.sessionId }

  /** A fresh channel, for a boot. */
  restart(): void {
    // Stop the outgoing helper before dropping the reference. This used to leak a child process;
    // now that a helper revives itself on death, an orphan would also keep respawning with
    // nobody left holding a reference to stop it.
    this.touchHelper?.stop()
    this.touchHelper = this.deps.openChannel(this.deviceId)
    this.touchHelper.start()
  }

  // Lazily set up the touch channel: a reconnect re-issues the session with touchHelper=null while the sim stays booted, so input self-heals without a fresh device:boot. Sync so a tap's start+end stay paired (async would drop touchEnd → stuck finger).
  ensure(): void {
    if (this.touchHelper) return
    this.touchHelper = this.deps.openChannel(this.deviceId)
    this.touchHelper.start()
  }

  stop(): void {
    this.touchHelper?.stop()
    this.touchHelper = null
  }

  /**
   * Resolves when the device's input channel is ready, when it is stopped (a shutdown or a newer boot — the caller's
   * stale check then abandons the boot), or after `readyWaitMs`. Never rejects. Only the last is warned about: a
   * stopped channel is not a helper that was slow, and saying so put a 5 s timeout that never happened beside every
   * abandoned boot.
   */
  async awaitReady(): Promise<void> {
    const channel = this.touchHelper
    if (!channel) return
    let limit: ReturnType<typeof setTimeout> | undefined
    const started = Date.now()
    const outcome = await Promise.race([
      channel.whenReady().then((ready) => (ready ? 'ready' as const : 'stopped' as const)),
      new Promise<'timeout'>((resolve) => { limit = setTimeout(() => resolve('timeout'), this.deps.readyWaitMs) }),
    ]).finally(() => clearTimeout(limit))
    if (outcome === 'ready') logger.info(`touch input ready ${Date.now() - started}ms into the wait`)
    else if (outcome === 'timeout') logger.warn(`touch input not ready within ${this.deps.readyWaitMs}ms; announcing the device anyway`)
  }

  touchStart(at: TouchPoint): void {
    this.ensure()
    const { x, y } = at
    // Read before the down is written (CodeRabbit, #1312): the agent descheduled after it, the app could get the touch
    // before a later reading, and the pairing would refuse the gesture's own report as one from before it began.
    const down = this.deps.clock()
    this.touchHelper?.touchStart(x, y)
    this.stillSince = down
    this.deps.touches.noteDown(this.deviceId, x, y, down)
  }

  touchMove(to: TouchPoint): void {
    if (!this.touchHelper) return
    const { x, y } = to
    this.stillSince = null
    this.touchHelper.touchMove(x, y)
  }

  touchEnd(requestId: string): void {
    // The helper's answer, not its existence: a helper whose process has died reports every
    // write as dropped, and that is what the caller needs to hear (#482).
    const helper = this.touchHelper
    // terminal of a tap/swipe → ack the gesture, once the up is written (it may wait for the
    // touch's minimum contact). The refusal is read then too, from the helper the state holds *then*:
    // one replaced during the wait (a chrome reload, a reboot) is up and owns nothing, which is
    // `no-gesture`, where the stopped one it replaced would say the channel is gone.
    // The gesture ending is the one that started last.
    const start = this.deps.touches.lastGesture(this.deviceId)
    void (helper ? helper.touchEndAfterMinContact(this.switchHold()) : Promise.resolve(false))
      .then((sent) => {
        // When the finger went up, not when the client asked: the next touch is placed by the gap since.
        if (start) start.up ??= this.deps.clock()
        return this.ackInput(sent ? 'delivered' : refusalReason(this.touchHelper, 'continuation'), requestId)
      })
    if (start) this.deps.touches.record(this.sessionId, this.deviceId, requestId, start)
  }

  touchCancel(): void {
    this.touchHelper?.touchCancel()
  }

  pinchStart(at: PinchPoints): void {
    this.ensure()
    const { f0, f1 } = at
    const down = this.deps.clock()
    this.touchHelper?.pinchStart(f0.x, f0.y, f1.x, f1.y)
    // In the timeline though a pinch is not placed: its events must not be taken for the gesture before it.
    this.deps.touches.noteDown(this.deviceId, f0.x, f0.y, down)
  }

  pinchMove(to: PinchPoints): void {
    if (!this.touchHelper) return
    const { f0, f1 } = to
    this.touchHelper.pinchMove(f0.x, f0.y, f1.x, f1.y)
  }

  pinchEnd(requestId: string): void {
    const pinchHelper = this.touchHelper
    void this.ackInput(pinchHelper?.pinchEnd() ? 'delivered' : refusalReason(pinchHelper, 'continuation'), requestId)
    const pinch = this.deps.touches.lastGesture(this.deviceId)
    if (pinch) pinch.up ??= this.deps.clock()
  }

  key(requestId: string, press: KeyPress): void {
    this.ensure()
    const { code, modifiers } = press
    // `ImeAction` is no key: a field's own action (Done, Next, Search), which iOS's keyboard sends as Return (#1135).
    // `Object.hasOwn`: `code` comes off the wire, and `constructor` would otherwise find a function up the chain.
    const name = code === 'ImeAction' ? 'Enter' : code
    const usage = Object.hasOwn(KEY_CODE_MAP, name) ? KEY_CODE_MAP[name] : undefined
    if (usage === undefined) {
      // Prose preserved (it names the code), reason added: `unsupported` tells a caller never to
      // retry, which the message alone could not.
      this.deps.send({
        type: 'input:error', sessionId: this.sessionId, requestId,
        message: `unknown key code: ${code}`, reason: 'unsupported' satisfies InputErrorReason,
      })
      return
    }
    if (this.softKeyboardVisible) {
      // Hide the SW keyboard first so iOS re-initialises the HW keyboard
      // context. Skipping this causes input-source desync (qks / ㅂㅏㄴ symptoms).
      this.softKeyboardVisible = false
      // The ack belongs after the deferred chord, not beside it. Acking out here ran before
      // the key was ever written, so the answer could only be a guess — and the guess was
      // "delivered". The hide failing is not fatal (the key still goes out), so the catch
      // resolves and the send happens exactly once either way.
      void this.deps.simctl.hideSoftwareKeyboard(this.deviceId)
        .catch((e: unknown) => { logger.error('hideSoftwareKeyboard (on key) failed:', e) })
        .then(() => {
          const h = this.touchHelper
          return this.ackInput(h?.sendKey(usage, modifiers ?? 0) ? 'delivered' : refusalReason(h, 'standalone'), requestId)
        })
    } else {
      const h = this.touchHelper
      void this.ackInput(h?.sendKey(usage, modifiers ?? 0) ? 'delivered' : refusalReason(h, 'standalone'), requestId)
    }
  }

  button(requestId: string, press: ButtonPress): void {
    this.ensure()
    const { name, phase } = press
    // Map the cross-platform button vocabulary (used by MCP) onto this
    // device's actual chrome button names. Dashboard already sends the raw
    // chrome names (e.g. "volume-up"), which pass through unchanged.
    const chromeName = IOS_BUTTON_ALIASES[name] ?? name
    // Two branches below deliberately write nothing — a home press-down, and a button this
    // device's chrome has no HID mapping for. Neither is a dropped input, so they answer
    // with the channel's health instead of a write result; reporting an error there would
    // trade this issue's false success for a false failure.
    const btnHelper = this.touchHelper
    const wrote = (ok: boolean): 'delivered' | InputErrorReason =>
      ok ? 'delivered' : refusalReason(btnHelper, 'standalone')
    // The two branches that write nothing answer from the channel's state, which is `delivered`
    // when it is ready. A button this device's chrome lacks stays a *success* — the device
    // genuinely has no such button, so an error would be a false failure (#484). That is a
    // decision, and it is why iOS never sends `unsupported` for a button while Android does.
    let outcome: 'delivered' | InputErrorReason = btnHelper?.inputState() === 'ready'
      ? 'delivered'
      : refusalReason(btnHelper, 'standalone')
    if (chromeName === 'home') {
      // Home has no HID down/up split — always a single legacy press. Send once on release
      // (or on a phase-less legacy message) so a down+up pair doesn't fire it twice.
      if (phase !== 'down') outcome = wrote(btnHelper?.pressLegacyButton(0) ?? false)
    } else {
      const btn = this.session.frame.chrome?.buttons.find((b) => b.name === chromeName)
      if (btn && btn.usagePage > 0 && btn.usage > 0) {
        if (phase === 'down') outcome = wrote(btnHelper?.pressButtonDown(btn.usagePage, btn.usage) ?? false)
        else if (phase === 'up') outcome = wrote(btnHelper?.pressButtonUp(btn.usagePage, btn.usage) ?? false)
        else outcome = wrote(btnHelper?.pressButton(btn.usagePage, btn.usage) ?? false)
      }
    }
    void this.ackInput(outcome, requestId)
  }

  toggleKeyboard(): void {
    const showing = !this.softKeyboardVisible
    const op = showing
      ? this.deps.simctl.showSoftwareKeyboard(this.deviceId)
      : this.deps.simctl.hideSoftwareKeyboard(this.deviceId)
    op.then(() => {
      this.softKeyboardVisible = showing
      this.deps.send({
        type: 'keyboard:toggled',
        sessionId: this.sessionId,
        payload: { visible: showing },
      })
    }).catch((e: unknown) => {
      logger.error('keyboard toggle failed:', e)
    })
  }

  /**
   * What a tap's lift waits for past its minimum contact: the app having the touch, and taking hold of the switch under
   * it. Not for a finger that moved, whose lift must follow its last move at once (a fling's speed).
   */
  private switchHold(): LiftHold | undefined {
    const down = this.stillSince
    const bundle = this.deps.app.current(this.deviceId)
    if (down == null || !bundle) return undefined
    return async (stillDown) => {
      if (await this.deps.appObserver.awaitSwitch(this.deviceId, bundle, down, stillDown) === 'expired') {
        logger.warn(`${bundle} did not take hold of the switch a tap is on; lifted anyway, so it may not have changed`)
      }
    }
  }

  // Ack a terminal input. `input:done` = dispatched to a booted device (not a landing guarantee —
  // HID is fire-and-forget). Otherwise `input:error` carries a machine-readable `reason` so a caller
  // can tell "retry in a moment" from "reconnect" from "never retry"; `message` stays human prose.
  // Off the sync inject path, so start/end pairing is unaffected.
  //
  // `requestId` is a parameter, never read from shared state: a gesture is dozens of frames and two can
  // overlap, so a correlator hoisted out of per-request scope would answer one input with another's id —
  // which is #499 rebuilt inside the agent. Same reason `seq` is passed in on the Android side.
  private async ackInput(outcome: 'delivered' | InputErrorReason, requestId: string): Promise<void> {
    const reason: InputErrorReason | null = outcome !== 'delivered'
      ? outcome
      : (this.session.boots.booted || (await this.deps.isBooted(this.deviceId))) ? null : 'not-booted'
    if (reason === null) this.session.boots.booted = true // cache the post-reconnect verify so later inputs skip simctl
    this.deps.send(
      reason === null
        ? { type: 'input:done', sessionId: this.sessionId, requestId }
        : { type: 'input:error', sessionId: this.sessionId, requestId, message: INPUT_ERROR_MESSAGES[reason], reason })
  }
}
