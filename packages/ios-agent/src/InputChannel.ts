// The shortest contact a tap is given. Clients that drive a device — flow-runner, the MCP server — send
// the touch's down and up back to back. Measured on iPhone 17 Pro / iOS 26.5, 20 taps each on a
// `UISwitch`: 3 toggled with the up sent at once, 20 with this 50ms hold (a button took every tap either
// way). A person's tap and a swipe usually last longer already, so they are rarely held, and one that is
// held only gains contact time. Both channels hold a fast tap's up until it has lasted this long.
export const MIN_CONTACT_MS = 50

/**
 * Everything IOSAgent sends to a device as input, behind one seam.
 *
 * `IOSAgent.createInputChannel` selects Indigo (`TouchHelper`), the in-simulator `GuestInput`,
 * or Indigo gestures paired with guest keyboard and buttons.
 *
 * The contract is TouchHelper's, documented there: writes return whether they reached a ready channel
 * (synchronously — `IOSAgent.refusalReason` relies on it), `inputState` separates starting from gone,
 * and a gesture is owned by whatever took its opening frame.
 */
export interface InputChannel {
  start(): void
  /** Releases this channel. For `GuestInput` it detaches only: the guest helper outlives a relay
   *  reconnect and is stopped by the device teardown, not by whoever drops the channel. */
  stop(): void
  /** A key or button may use a different channel from a gesture. */
  inputState(kind?: 'standalone'): 'ready' | 'starting' | 'unavailable'
  /** Resolves `true` once a write would reach the device, `false` once this channel is stopped. Unbounded otherwise:
   *  a helper that dies before it is ready is replaced, and the waiter keeps waiting, so the caller sets the limit. */
  whenReady(): Promise<boolean>
  ownsGesture(): boolean

  touchStart(x: number, y: number): boolean
  touchMove(x: number, y: number): boolean
  touchEnd(): boolean
  touchEndAfterMinContact(): Promise<boolean>
  /** Lift the open single-finger touch as cancelled, or with an up where the channel cannot cancel. False when no
   *  touch is down. The end that follows writes nothing. */
  touchCancel(): boolean

  pinchStart(x1: number, y1: number, x2: number, y2: number): boolean
  pinchMove(x1: number, y1: number, x2: number, y2: number): boolean
  pinchEnd(): boolean

  /** `modifiers`: the USB HID modifier bitmap (0x01 LeftCtrl, 0x02 LeftShift, 0x04 LeftAlt, 0x08 LeftMeta…). */
  sendKey(usage: number, modifiers?: number): boolean
  /** Paste callers wait for a guest shortcut to play before the clipboard can change again. */
  sendKeyAndWait?(usage: number, modifiers?: number): Promise<boolean>
  pressButton(usagePage: number, usage: number): boolean
  pressButtonDown(usagePage: number, usage: number): boolean
  pressButtonUp(usagePage: number, usage: number): boolean
  /** 0 = home, 1 = lock. */
  pressLegacyButton(code: number): boolean
}

/** Device Hub can consume Indigo keys and buttons while Indigo touch events still reach the display. */
export function withGuestControls(touch: InputChannel, controls: InputChannel): InputChannel {
  return {
    start() {
      touch.start()
      controls.start()
    },
    stop() {
      touch.stop()
      controls.stop()
    },
    async whenReady() {
      const [touchReady, controlsReady] = await Promise.all([touch.whenReady(), controls.whenReady()])
      return touchReady && controlsReady
    },
    inputState: (kind) => kind === 'standalone' ? controls.inputState(kind) : touch.inputState(),
    ownsGesture: () => touch.ownsGesture(),
    touchStart: (x, y) => touch.touchStart(x, y),
    touchMove: (x, y) => touch.touchMove(x, y),
    touchEnd: () => touch.touchEnd(),
    touchEndAfterMinContact: () => touch.touchEndAfterMinContact(),
    touchCancel: () => touch.touchCancel(),
    pinchStart: (x1, y1, x2, y2) => touch.pinchStart(x1, y1, x2, y2),
    pinchMove: (x1, y1, x2, y2) => touch.pinchMove(x1, y1, x2, y2),
    pinchEnd: () => touch.pinchEnd(),
    sendKey: (usage, modifiers) => controls.sendKey(usage, modifiers),
    sendKeyAndWait: async (usage, modifiers) =>
      controls.sendKeyAndWait?.(usage, modifiers) ?? controls.sendKey(usage, modifiers),
    pressButton: (page, usage) => controls.pressButton(page, usage),
    pressButtonDown: (page, usage) => controls.pressButtonDown(page, usage),
    pressButtonUp: (page, usage) => controls.pressButtonUp(page, usage),
    pressLegacyButton: (code) => controls.pressLegacyButton(code),
  }
}
