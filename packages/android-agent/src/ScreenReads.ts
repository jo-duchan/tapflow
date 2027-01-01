import { createLogger, type UIElement } from '@tapflowio/agent-core'
import type {
  ReachResult, ReachTarget, ScreenshotDone, ScreenshotError, ScreenshotRequest, UiFieldRequest, UiFieldResponse,
  UiKeyboardRequest, UiKeyboardResponse, UiReachRequest, UiReachResponse, UiTreeError, UiTreeRequest, UiTreeResponse,
} from '@tapflowio/protocol'
import type { ActionClock } from './ActionClock.js'
import { DumpNoXmlError, type AdbWrapper } from './AdbWrapper.js'
import type { SessionScreen } from './SessionScreen.js'
import { fieldResponseOf, keyboardStateOf } from './keyboard.js'
import { toJpeg } from './screenshotJpeg.js'
import { dumpRootFloats, parseUiAutomatorTree } from './uiTree.js'

const logger = createLogger('android-agent')

/** How long a keyboard read waits for the device's home package (`onHome`): the first read's PackageManager query, ~50 ms. */
const HOME_WAIT_MS = 300

/** The device of a session. */
export interface ScreenDevice {
  deviceId: string
  screen: Pick<SessionScreen, 'frameTurn'>
}

type ScreenReply =
  | ScreenshotDone | ScreenshotError | UiFieldResponse | UiKeyboardResponse | UiReachResponse | UiTreeError | UiTreeResponse

export interface ScreenReadsDeps {
  adb: Pick<AdbWrapper, 'dumpUiHierarchy' | 'getDisplayMetrics' | 'getSerial' | 'homePackage' | 'imeWindow' | 'reach' | 'readFocused' | 'screenshot'>
  actions: Pick<ActionClock, 'recent'>
  send(reply: ScreenReply): void
}

/**
 * What is on a device's screen: the UI tree, where touches would land, the focused field, the soft keyboard, and a
 * screenshot, all asked over adb.
 *
 * **One per agent, and it keeps nothing.** A request names its device once, when it arrives; only how the frame is turned is
 * asked again for the reply.
 */
export class ScreenReads {
  constructor(private readonly deps: ScreenReadsDeps) {}

  answerTree(device: ScreenDevice | undefined, { sessionId, requestId }: Pick<UiTreeRequest, 'sessionId' | 'requestId'>): void {
    const serial = this.serialOf(device)
    if (!device || !serial) {
      this.deps.send({ type: 'ui:tree:error', sessionId, requestId, message: 'No booted device' })
      return
    }
    const { deviceId } = device
    this.deps.adb.dumpUiHierarchy(serial, undefined, { actedRecently: () => this.deps.actions.recent(deviceId) })
      .then((xml) => this.parseTree(serial, xml))
      .then(({ elements, aspect }) => this.deps.send({
        type: 'ui:tree:response', sessionId, requestId, elements, ...(aspect !== undefined ? { aspect } : {}),
      }))
      .catch((e: unknown) => {
        const message = e instanceof Error ? e.message : String(e)
        // The relay passes the reason to its HTTP caller (a 502's body) but logs none: this is the only log line for it.
        // Not what the device printed, which can be on-screen text: the caller has that in the reply.
        logger.warn(`ui:tree on ${serial} failed: ${(e instanceof DumpNoXmlError ? e.logged : message).slice(0, 300)}`)
        this.deps.send({ type: 'ui:tree:error', sessionId, requestId, message })
      })
  }

  answerReach(device: ScreenDevice | undefined, request: Pick<UiReachRequest, 'sessionId' | 'requestId'> & { targets?: unknown }): void {
    const { sessionId, requestId } = request
    // Checked here too, not only by the relay: a throw below is swallowed, and the caller waits out its deadline.
    const targets = Array.isArray(request.targets) ? request.targets as ReachTarget[] : []
    const serial = this.serialOf(device)
    const answer = (results: ReachResult[]) => this.deps.send({ type: 'ui:reach:response', sessionId, requestId, results })
    const unknown = (reason: string) => answer(targets.map(() => ({ state: 'unknown', reason })))
    if (!serial) { unknown('no booted device'); return }
    // A device whose jar cannot run (it fell back to `uiautomator dump`) cannot judge either: said, not guessed.
    void this.deps.adb.reach(serial, targets)
      .then((results) => (results && results.length === targets.length ? answer(results) : unknown('this device cannot read where a touch lands')))
      .catch((e: unknown) => unknown((e as Error).message))
  }

  /** What a person typed can be in the answer: it goes to the relay only, and is never logged here. */
  answerField(device: ScreenDevice | undefined, { sessionId, requestId }: Pick<UiFieldRequest, 'sessionId' | 'requestId'>): void {
    const serial = this.serialOf(device)
    if (!device || !serial) {
      this.deps.send({ type: 'ui:field:response', sessionId, requestId, field: null, reason: 'failed' })
      return
    }
    void Promise.all([this.deps.adb.readFocused(serial).catch(() => null), this.screenSize(serial)])
      .then(([read, screen]) => this.deps.send({
        type: 'ui:field:response', sessionId, requestId, ...fieldResponseOf(read, screen, device.screen.frameTurn()),
      }))
  }

  answerKeyboard(device: ScreenDevice | undefined, { sessionId, requestId }: Pick<UiKeyboardRequest, 'sessionId' | 'requestId'>): void {
    const serial = this.serialOf(device)
    if (!device || !serial) {
      this.deps.send({ type: 'ui:keyboard:response', sessionId, requestId, keyboard: { shown: null } })
      return
    }
    // The home package is read once per device and is ready from the second read on; the keyboard does not wait
    // for it past a moment, so a slow PackageManager costs `onHome` for those reads, never the keyboard's place.
    const home = Promise.race([this.deps.adb.homePackage(serial), new Promise<null>((r) => setTimeout(() => r(null), HOME_WAIT_MS))])
    void Promise.all([this.deps.adb.imeWindow(serial), this.screenSize(serial), home])
      .then(([ime, screen, home]) => this.deps.send({
        type: 'ui:keyboard:response', sessionId, requestId, keyboard: keyboardStateOf(ime, screen, device.screen.frameTurn(), home),
      }))
      .catch(() => this.deps.send({ type: 'ui:keyboard:response', sessionId, requestId, keyboard: { shown: null } }))
  }

  /** `format` is a preference: JPEG is made with `sips` when asked, and the reply says what was produced — never
   *  the request's echo, which sent PNG bytes out as `image/jpeg` (#508). */
  answerScreenshot(
    device: ScreenDevice | undefined,
    { sessionId, requestId, format }: Pick<ScreenshotRequest, 'sessionId' | 'requestId'> & Partial<Pick<ScreenshotRequest, 'format'>>,
  ): void {
    const serial = this.serialOf(device)
    if (!serial) {
      this.deps.send({ type: 'screenshot:error', sessionId, requestId, message: 'No booted device' })
      return
    }
    this.deps.adb.screenshot(serial)
      .then(async (png) => {
        // `screencap -p` writes PNG and takes no format; JPEG is converted here, and when that cannot be done the
        // PNG goes out labelled as what it is.
        const jpeg = format === 'jpeg' ? await toJpeg(png) : null
        this.deps.send({
          type: 'screenshot:done',
          sessionId,
          requestId,
          format: jpeg ? 'jpeg' : 'png',
          data: (jpeg ?? png).toString('base64'),
        })
      })
      .catch((e: unknown) => {
        const message = e instanceof Error ? e.message : String(e)
        this.deps.send({ type: 'screenshot:error', sessionId, requestId, message })
      })
  }

  /** The elements on a device's screen, as `AndroidAgent.queryUITree` gives them: read afresh, whatever was done to it. */
  async tree(serial: string): Promise<UIElement[]> {
    return (await this.parseTree(serial, await this.deps.adb.dumpUiHierarchy(serial))).elements
  }

  private serialOf(device: ScreenDevice | undefined): string | undefined {
    return device ? this.deps.adb.getSerial(device.deviceId) : undefined
  }

  /** A dump as elements, normalised by the screen when a dialog's window is its root (`dumpRootFloats`): the screen's
   *  size is asked only then, so a dump of the app's own window costs nothing more. */
  private async parseTree(serial: string, xml: string): Promise<{ elements: UIElement[]; aspect?: number }> {
    return parseUiAutomatorTree(xml, dumpRootFloats(xml) ? await this.screenSize(serial) : null)
  }

  /** The screen Android draws, in device pixels: what a tree's and a keyboard's bounds are fractions of. */
  private async screenSize(serial: string): Promise<{ width: number; height: number } | null> {
    return (await this.deps.adb.getDisplayMetrics(serial).catch(() => null))?.current ?? null
  }
}
