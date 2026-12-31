import type { DevicePostures } from '@tapflowio/protocol'
import type { FoldableDevices } from './FoldableDevices.js'

/** A session, for the postures its viewer is told. */
export interface PostureSession {
  deviceId: string
  sessionId: string
}

export interface FoldPosturesDeps {
  foldables: Pick<FoldableDevices, 'fold' | 'postureReport'>
  sessions(): Iterable<PostureSession>
  send(message: DevicePostures): void
}

/**
 * A viewer's folds, and what viewers are told of a device's postures. The folding itself, and which posture a device is
 * in, are `FoldableDevices`'s, which knows no sessions.
 */
export class FoldPostures {
  constructor(private readonly deps: FoldPosturesDeps) {}

  /** Tell the viewer which postures exist and which one the device is in — read from the device, so a fold
   *  made outside tapflow shows too. Sent at boot, after a change (failed or not), and when the
   *  helper dies or comes back. */
  async report(session: PostureSession): Promise<void> {
    const payload = await this.deps.foldables.postureReport(session.deviceId)
    this.deps.send({ type: 'device:postures', sessionId: session.sessionId, payload })
  }

  /** The device's posture, or whether it can fold at all, may have changed: every session on it is told. */
  changed(deviceId: string): void {
    for (const session of this.deps.sessions()) if (session.deviceId === deviceId) void this.report(session)
  }

  /** No ack by declaration (like `input:rotate`): a fold that fails is reported by the posture list that
   *  follows saying where the device really is. One at a time per device, like Android's. */
  fold(session: PostureSession, postureId: string): void {
    this.deps.foldables.fold(session.deviceId, postureId, () => this.report(session))
  }
}
