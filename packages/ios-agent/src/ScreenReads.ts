import { PlatformError, type UIElement } from '@tapflowio/agent-core'
import type {
  ReachResult, ReachTarget, ScreenshotDone, ScreenshotError, ScreenshotRequest, UiFieldRequest, UiFieldResponse,
  UiKeyboardRequest, UiKeyboardResponse, UiReachRequest, UiReachResponse, UiTreeError, UiTreeRequest, UiTreeResponse,
} from '@tapflowio/protocol'
import type { AppInstaller } from './AppInstaller.js'
import { fieldOf, keyboardOf, type AppObserver, type ObserverRead } from './AppObserver.js'
import type { AppUnderTest } from './AppUnderTest.js'
import type { FoldableDevices } from './FoldableDevices.js'
import type { InAppReader } from './InAppReader.js'
import type { OfferedDevices } from './OfferedDevices.js'
import type { SessionBoots } from './SessionBoots.js'
import { firstLine, type SimctlWrapper } from './SimctlWrapper.js'
import type { XCUITreeReader } from './XCUITreeReader.js'
import { observerReachResults } from './observerReach.js'

/** The device of a session. */
export interface ScreenDevice {
  deviceId: string
  boots: Pick<SessionBoots, 'staleAfterRestartOrQuit'>
}

type ScreenReply =
  | ScreenshotDone | ScreenshotError | UiFieldResponse | UiKeyboardResponse | UiReachResponse | UiTreeError | UiTreeResponse

export interface ScreenReadsDeps {
  simctl: Pick<SimctlWrapper, 'keyboardLanguage' | 'screenshot'>
  devices: Pick<OfferedDevices, 'isMultiPanel'>
  foldables: Pick<FoldableDevices, 'changing' | 'litPanel'>
  app: Pick<AppUnderTest, 'current' | 'markAnswered'>
  /** The app's own answer, for the tree and for whether it may be asked where touches land. */
  inApp: Pick<InAppReader, 'answersReach' | 'markReachSilent' | 'readTree'>
  appObserver: Pick<AppObserver, 'reach' | 'read'>
  /** The tree runner, for the trees and reaches the app cannot answer. */
  runner: Pick<XCUITreeReader, 'reach' | 'readWithTurn'>
  installs: Pick<AppInstaller<never>, 'isInstalling'>
  send(reply: ScreenReply): void
}

/**
 * What is on a simulator's screen: the UI tree, where touches would land, the focused field, the soft keyboard, and a
 * screenshot. The tree and reach ask the app under test first and the tree runner for the rest; the field and the
 * keyboard ask the app alone; a screenshot is `simctl`'s.
 *
 * **One per agent, and it keeps nothing.** What an app has answered so far is `InAppReader`'s and `AppUnderTest`'s.
 */
export class ScreenReads {
  constructor(private readonly deps: ScreenReadsDeps) {}

  answerTree(device: ScreenDevice | undefined, { sessionId, requestId }: Pick<UiTreeRequest, 'sessionId' | 'requestId'>): void {
    if (!device) {
      this.deps.send({ type: 'ui:tree:error', sessionId, requestId, message: 'No booted device' })
      return
    }
    this.readTreeWithTurn(device)
      .then(({ elements, interfaceTurn, aspect }) => this.deps.send({
        type: 'ui:tree:response', sessionId, requestId, elements,
        ...(interfaceTurn !== undefined ? { interfaceTurn } : {}), ...(aspect !== undefined ? { aspect } : {}),
      }))
      .catch((e: unknown) => {
        const message = e instanceof Error ? e.message : String(e)
        this.deps.send({ type: 'ui:tree:error', sessionId, requestId, message })
      })
  }

  answerReach(device: ScreenDevice | undefined, request: Pick<UiReachRequest, 'sessionId' | 'requestId'> & { targets?: unknown }): void {
    const { sessionId, requestId } = request
    // Checked here too, not only by the relay: a throw below is swallowed, and the caller waits out its deadline.
    const targets = Array.isArray(request.targets) ? request.targets as ReachTarget[] : []
    const answer = (results: ReachResult[]) => this.deps.send({ type: 'ui:reach:response', sessionId, requestId, results })
    if (!device) { answer(targets.map(() => ({ state: 'unknown', reason: 'no booted device' }))); return }
    void this.reachTargets(device, targets)
      .then(answer, (e: unknown) => answer(targets.map(() => ({ state: 'unknown', reason: firstLine(e) }))))
  }

  /** The answer is the field's whole contents, typed or filled in: sent to the relay and nowhere else, never logged. */
  answerField(device: ScreenDevice | undefined, { sessionId, requestId }: Pick<UiFieldRequest, 'sessionId' | 'requestId'>): void {
    if (!device) { this.deps.send({ type: 'ui:field:response', sessionId, requestId, field: null, reason: 'failed' }); return }
    Promise.all([
      this.readApp(device.deviceId).then(fieldOf),
      this.deps.simctl.keyboardLanguage(device.deviceId).catch(() => undefined),
    ])
      .then(([read, language]) => this.deps.send({
        type: 'ui:field:response', sessionId, requestId, ...read, ...(language !== undefined ? { language } : {}),
      }))
      .catch(() => this.deps.send({ type: 'ui:field:response', sessionId, requestId, field: null, reason: 'failed' }))
  }

  answerKeyboard(device: ScreenDevice | undefined, { sessionId, requestId }: Pick<UiKeyboardRequest, 'sessionId' | 'requestId'>): void {
    if (!device) { this.deps.send({ type: 'ui:keyboard:response', sessionId, requestId, keyboard: { shown: null } }); return }
    this.readApp(device.deviceId)
      .then((read) => this.deps.send({ type: 'ui:keyboard:response', sessionId, requestId, keyboard: keyboardOf(read) }))
      .catch(() => this.deps.send({ type: 'ui:keyboard:response', sessionId, requestId, keyboard: { shown: null } }))
  }

  answerScreenshot(
    device: ScreenDevice | undefined,
    request: Pick<ScreenshotRequest, 'sessionId' | 'requestId'> & Partial<Pick<ScreenshotRequest, 'format'>>,
  ): void {
    const { sessionId, requestId } = request
    const format = request.format ?? 'png'
    if (!device) {
      this.deps.send({ type: 'screenshot:error', sessionId, requestId, message: 'No booted device' })
      return
    }
    // Note for anyone widening this signature again: before the udid parameter existed this
    // read `screenshot(format ?? 'png')`, and adding a leading `udid: string` did NOT make it a
    // type error — the format string simply became the device id. The compiler cannot help
    // here; the test that scans exec arguments is what does.
    this.screenshot(device.deviceId, format)
      .then((buf) => this.deps.send({ type: 'screenshot:done', sessionId, requestId, format, data: buf.toString('base64') }))
      .catch((e: unknown) => {
        const message = e instanceof Error ? e.message : String(e)
        this.deps.send({ type: 'screenshot:error', sessionId, requestId, message })
      })
  }

  /**
   * The app observer's read for the app under test. With none named yet and one being installed, the answer is that
   * no app is in front: an app still installing cannot be, and asking nobody read as unknown, which kept Capture's
   * range on the home-screen taps a person made while the install ran (a Food Truck install took ~10 s; measured).
   */
  readApp(deviceId: string): Promise<ObserverRead> {
    const bundle = this.deps.app.current(deviceId)
    if (!bundle && this.deps.installs.isInstalling(deviceId)) return Promise.resolve({ kind: 'away' })
    const read = this.deps.appObserver.read(deviceId, bundle ?? '')
    if (bundle) {
      void read.then((r) => { if (r.kind === 'answer') this.deps.app.markAnswered(deviceId) }, () => undefined)
    }
    return read
  }

  /** The tree alone, for the agent's own callers. Of the app last launched or installed (`AppUnderTest`); no
   *  Simulator.app window is required. */
  async readTree(device: ScreenDevice): Promise<UIElement[]> {
    return (await this.readTreeWithTurn(device)).elements
  }

  /**
   * The tree and the turn of the app it was read from — what a client turns a frame by before it touches. Not for a
   * multi-panel device: its panels are drawn with their own turn and touched by another path, and turning a point by
   * the app's turn there is unmeasured (#1116), so it gets the absent value every client already handles.
   */
  private async readTreeWithTurn(device: ScreenDevice): Promise<{ elements: UIElement[]; interfaceTurn?: 0 | 90 | 180 | 270; aspect?: number }> {
    const bundleId = this.deps.app.current(device.deviceId)
    if (!bundleId) {
      throw new PlatformError('no app launched — launch an app before querying the UI tree')
    }
    if (!this.deps.devices.isMultiPanel(device.deviceId)) {
      const stale = device.boots.staleAfterRestartOrQuit()
      const fromApp = await this.deps.inApp.readTree(device.deviceId, bundleId)
      if (fromApp) return fromApp
      // The app was asked first, for up to its deadline: a shutdown meanwhile must not start a runner, whose
      // `test-without-building` would boot the device again.
      // The app is forgotten by a boot that takes the device down after this read began, which `stale` does not see.
      if (stale() || !this.deps.app.current(device.deviceId)) throw new PlatformError('the device was shut down or booted again while its UI tree was read')
    }
    const read = await this.deps.runner.readWithTurn(device.deviceId, bundleId)
    if (!this.deps.devices.isMultiPanel(device.deviceId)) return read
    // The turn only: the aspect is of the tree's own space, which a multi-panel device's turn is not (#1116, #1196).
    const { interfaceTurn: _turn, ...rest } = read
    return rest
  }

  /**
   * Where touches meant for `targets` land (#1125), for the app the tree is read for: the last launched or installed
   * (`AppUnderTest`), as `/tree` and `/field` are. Asked inside the app first (#1505 PR C) on a device whose trees it
   * answers and whose observer answers reach: it gives the runner's answer where it can be sure of it — reachable,
   * offscreen, missing — and hands back each target it cannot (`observerReach.ts`), which the runner then answers in one
   * call. Never `occluded`: XCTest's hit point search goes beyond what the app can repeat. The whole request is the
   * runner's when the app declines it (not active, turned, a web page or another window in view), is away, or is silent;
   * a silence here does not count against the app's trees, whose own requests decide that, but reach is not asked of the
   * app again until one of its tree answers says it answers reach.
   */
  private async reachTargets(device: ScreenDevice, targets: ReachTarget[]): Promise<ReachResult[]> {
    const deviceId = device.deviceId
    const bundleId = this.deps.app.current(deviceId) ?? ''
    const inApp = bundleId !== '' && targets.length > 0 && !this.deps.devices.isMultiPanel(deviceId)
      && this.deps.inApp.answersReach(deviceId, bundleId)
    if (!inApp) return this.deps.runner.reach(deviceId, bundleId, targets)
    const stale = device.boots.staleAfterRestartOrQuit()
    const read = await this.deps.appObserver.reach(deviceId, bundleId, targets).catch(() => ({ kind: 'unanswered' as const }))
    // A runner started now would boot the device again (`test-without-building`), as for a tree read.
    if (stale() || !this.deps.app.current(deviceId)) return targets.map(() => ({ state: 'unknown', reason: 'the device was shut down or booted again while it was asked' }))
    if (read.kind === 'silent') this.deps.inApp.markReachSilent(deviceId)
    const fromApp = read.kind === 'answer' ? observerReachResults(read.results, targets.length) : targets.map(() => undefined)
    const left = fromApp.flatMap((r, i) => (r === undefined ? [i] : []))
    if (left.length === 0) return fromApp as ReachResult[]
    const fromRunner = await this.deps.runner.reach(deviceId, bundleId, left.map((i) => targets[i]!))
    const out = fromApp.slice()
    left.forEach((i, n) => { out[i] = fromRunner[n] ?? { state: 'unknown', reason: 'the tree runner answered for other elements' } })
    return out as ReachResult[]
  }

  /**
   * Capture a screenshot of `deviceId`. On a multi-panel device (iPhone Duo), `simctl io screenshot`
   * without `--display` can fail or silently capture the unlit panel depending on the Xcode version,
   * so it targets the lit panel's `screenId` and fails fast when the active panel is not known yet
   * or an external panel switch is still pending (`PANEL_HOLD_MS`). Single-panel devices omit `--display`.
   */
  async screenshot(deviceId: string, format?: 'png' | 'jpeg'): Promise<Buffer> {
    if (!this.deps.devices.isMultiPanel(deviceId)) {
      return format === undefined
        ? this.deps.simctl.screenshot(deviceId)
        : this.deps.simctl.screenshot(deviceId, format)
    }
    const panel = this.deps.foldables.changing(deviceId) ? null : this.deps.foldables.litPanel(deviceId)
    if (!panel) {
      throw new PlatformError(
        `Active display for ${deviceId} is not known yet — try again once the device has settled`,
      )
    }
    return this.deps.simctl.screenshot(deviceId, format ?? 'png', panel.screenId)
  }
}
