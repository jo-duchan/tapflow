// The shortest contact a tap is given. Clients that drive a device — flow-runner, the MCP server — send
// the touch's down and up back to back. Measured on iPhone 17 Pro / iOS 26.5, 20 taps each on a
// `UISwitch`: 3 toggled with the up sent at once, 20 with this 50ms hold (a button took every tap either
// way). A person's tap and a swipe usually last longer already, so they are rarely held, and one that is
// held only gains contact time. Both channels hold a fast tap's up until it has lasted this long.
export const MIN_CONTACT_MS = 50

/** What a lift waits for. `stillDown` turns false when the finger was lifted, or cancelled, without it. */
export type LiftHold = (stillDown: () => boolean) => Promise<unknown>

/**
 * A finger's lift, held back: for the minimum contact, then for `hold` when one is given (a switch the app has not taken
 * hold of yet, `AppObserver.awaitSwitch`). One per channel. The next touch, a cancel or a stop settles it early.
 */
export class HeldLift {
  private held: { timer?: ReturnType<typeof setTimeout>; resolve: (sent: boolean) => void } | null = null

  constructor(private readonly lift: () => boolean) {}

  get pending(): boolean {
    return this.held !== null
  }

  /** Lifts after `waitMs` and `hold`, and answers what the lift did. A second lift of the same touch settles the first. */
  after(waitMs: number, hold?: LiftHold): Promise<boolean> {
    if (waitMs <= 0 && !hold) return Promise.resolve(this.lift())
    this.liftNow()
    return new Promise((resolve) => {
      const held: NonNullable<typeof this.held> = { resolve }
      this.held = held
      const lift = (): void => {
        if (this.held !== held) return
        this.held = null
        resolve(this.lift())
      }
      // Whatever `hold` comes to, the finger goes up: it is never what leaves a touch down.
      const next = (): void => { if (hold) void hold(() => this.held === held).then(lift, lift); else lift() }
      if (waitMs > 0) held.timer = setTimeout(next, waitMs)
      else next()
    })
  }

  /** Lifts a held-back finger at once. */
  liftNow(): void {
    if (this.held) this.settle(this.lift())
  }

  /** Answers a held-back lift with `sent`, writing nothing. */
  settle(sent: boolean): void {
    const held = this.held
    if (!held) return
    this.held = null
    clearTimeout(held.timer)
    held.resolve(sent)
  }
}

/**
 * Everything IOSAgent sends to a device as input, behind one seam.
 *
 * Two implementations: `TouchHelper` (Indigo, from the host — every single-panel iPhone and iPad) and
 * `FoldableInput` (the in-simulator `guest-helper` — a device with more than one integrated panel, where the
 * Indigo path has no receiver for the cover and drops keys, buttons and rotation). **Which one a device
 * gets is decided in one place** (`openInputChannel`, SessionInput.ts), so a handler that forgets the
 * distinction still reaches the right path, and a multi-panel device never holds an Indigo channel whose
 * writes would answer success and land nowhere — `input:type`'s ⌘V did exactly that before this seam.
 *
 * The contract is TouchHelper's, documented there: writes return whether they reached a ready channel
 * (synchronously — `refusalReason`, SessionInput.ts, relies on it), `inputState` separates starting from gone,
 * and a gesture is owned by whatever took its opening frame.
 */
export interface InputChannel {
  start(): void
  /** Releases this channel. For `FoldableInput` it detaches only: the guest helper outlives a relay
   *  reconnect and is stopped by the device teardown, not by whoever drops the channel. */
  stop(): void
  inputState(): 'ready' | 'starting' | 'unavailable'
  /** Resolves `true` once a write would reach the device, `false` once this channel is stopped. Unbounded otherwise:
   *  a helper that dies before it is ready is replaced, and the waiter keeps waiting, so the caller sets the limit. */
  whenReady(): Promise<boolean>
  ownsGesture(): boolean

  touchStart(x: number, y: number): boolean
  touchMove(x: number, y: number): boolean
  touchEnd(): boolean
  /** `hold`: awaited after the minimum contact, before the finger goes up. */
  touchEndAfterMinContact(hold?: LiftHold): Promise<boolean>
  /** Lift the open single-finger touch as cancelled, or with an up where the channel cannot cancel. False when no
   *  touch is down. The end that follows writes nothing. */
  touchCancel(): boolean

  pinchStart(x1: number, y1: number, x2: number, y2: number): boolean
  pinchMove(x1: number, y1: number, x2: number, y2: number): boolean
  pinchEnd(): boolean

  /** `modifiers`: the USB HID modifier bitmap (0x01 LeftCtrl, 0x02 LeftShift, 0x04 LeftAlt, 0x08 LeftMeta…). */
  sendKey(usage: number, modifiers?: number): boolean
  pressButton(usagePage: number, usage: number): boolean
  pressButtonDown(usagePage: number, usage: number): boolean
  pressButtonUp(usagePage: number, usage: number): boolean
  /** 0 = home, 1 = lock. */
  pressLegacyButton(code: number): boolean
}

/** What a module that presses keys on a session's device reads and changes of it. */
export interface KeyboardDevice {
  readonly deviceId: string
  readonly touchHelper: Pick<InputChannel, 'sendKey'> | null
  /** Whether the software keyboard is up. It is hidden before a key is sent, which clears this. */
  softKeyboardVisible: boolean
}
