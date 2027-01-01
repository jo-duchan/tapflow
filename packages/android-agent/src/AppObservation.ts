import type { CaptureLanded, CaptureMissed, CaptureTouched } from '@tapflowio/protocol'
import type { AdbWrapper } from './AdbWrapper.js'
import type { AppUnderTest } from './AppUnderTest.js'
import { TouchWatch } from './TouchWatch.js'

export interface AppObservationDeps {
  adb: Pick<AdbWrapper, 'getSerial' | 'hitTest' | 'framestats' | 'pingFocusedServer' | 'holdConnection' | 'homePackage'>
  app: Pick<AppUnderTest, 'current'>
  send: (message: CaptureTouched | CaptureLanded | CaptureMissed) => void
  /** What the connected relay takes besides `capture:touched`, read as a watch starts. */
  relayTakes: () => { landings: boolean; missed: boolean }
}

/**
 * Turning record-time observation (Flow Capture P4) on and off for a device: one `TouchWatch` while it is on. Only
 * touches on the control channel are observed. What one hit is reported for the app under test alone; where one landed
 * (`capture:landed`) is said for any app.
 *
 * **One per agent.** The stream's teardown stops a device's watch, so none outlives its session.
 */
export class AppObservation {
  private readonly watches = new Map<string, TouchWatch>()

  constructor(private readonly deps: AppObservationDeps) {}

  /** The device's watch, for its touches, or undefined while it is not observed. */
  watchOf(deviceId: string): TouchWatch | undefined {
    return this.watches.get(deviceId)
  }

  /** A boot decides afresh: on always starts a new watch. */
  boot(deviceId: string, observed: boolean): void {
    this.stop(deviceId)
    if (observed) this.start(deviceId)
  }

  /** On or off with no boot (`capture:observe`, MCP Flow Capture, L6a), on a device that may be running already. On
   *  keeps a watch already there, so a gesture in flight keeps its report. */
  arm(deviceId: string, on: boolean): void {
    if (!on) this.stop(deviceId)
    else if (!this.watches.has(deviceId)) this.start(deviceId)
  }

  stop(deviceId: string): void {
    this.watches.get(deviceId)?.stop()
    this.watches.delete(deviceId)
  }

  private start(deviceId: string): void {
    const { adb, app, send } = this.deps
    const serial = adb.getSerial(deviceId)
    if (!serial) return
    const takes = this.deps.relayTakes()
    this.watches.set(deviceId, new TouchWatch({
      hit: (sr, x, y) => adb.hitTest(sr, x, y),
      framestats: (sr, pkg) => adb.framestats(sr, pkg),
      ping: (sr) => adb.pingFocusedServer(sr),
      hold: (sr, on) => adb.holdConnection(sr, on),
      send,
      ...(takes.landings ? { landings: { send, home: (sr) => adb.homePackage(sr) } } : {}),
      ...(takes.missed ? { missed: send } : {}),
    }, serial, () => app.current(deviceId)))
  }
}
