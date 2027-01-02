import { WebSocket } from 'ws'
import type { ChromePayload, DeviceDetails, PosturesPayload } from '@tapflowio/protocol'
import type { CaptureStore } from './capture/CaptureStore.js'
import { captureHolder } from './capture/holder.js'
import type { SessionManager } from './SessionManager.js'
import type { Watchers } from './Watchers.js'
import type { Inbound } from './wire.js'

/** What an agent says a session's device looks like: kept for whoever joins later, and passed on to who is there. */
export class DeviceDescription {
  constructor(
    private readonly sessions: Pick<SessionManager, 'get' | 'setChromeData' | 'setPostures' | 'setDeviceInfo'>,
    private readonly captures: Pick<CaptureStore, 'recordChrome'>,
    private readonly watchers: Pick<Watchers, 'forward'>,
  ) {}

  /** The screen's shape and its bezel. */
  chrome(msg: Inbound<'session:chrome'>, raw: Readonly<Record<string, unknown>>): void {
    const session = this.sessions.get(msg.sessionId)
    if (!session) return
    // A turn or a fold: the points before and after it are in different frames.
    this.captures.recordChrome(session.id, captureHolder(session), raw['payload'])
    // **Off `raw`, and still a cast — deliberately both.**
    //
    // `session:chrome` is Envelope tier, so the parser proved `type` and `sessionId` and nothing
    // about this value; reading it from `raw` is what makes that visible at the line rather than
    // in a header. The old comment here promised a validator would replace the cast. It did not,
    // and the reason is worth having instead of the promise: `ChromePayload` is a **closed
    // two-member union** while `AgentRegister.platform` is `string`, open so that a third-party
    // platform can register through `AgentRegistry.register()` (root AGENTS.md, OCP). Validating
    // this would refuse a platform the repo promises to support — and refusing costs more than a
    // dropped frame: skipping `setChromeData` also
    // empties what the re-join replay reads. It is no longer true that this arrives once per boot,
    // either — a foldable re-sends it when the screen changes under the session — so the cost of
    // a refusal is a viewer stuck with the previous screen's bezel rather than one frame.
    // The relay never looks inside; the viewer does, and it is where the variants are already
    // told apart.
    this.sessions.setChromeData(session.id, raw['payload'] as ChromePayload)
    if (session.browserSocket?.readyState === WebSocket.OPEN) {
      session.browserSocket.send(JSON.stringify(raw))
    }
    this.watchers.forward(session.id, raw)
  }

  /** How the device can be folded, and how it is now. */
  postures(msg: Inbound<'device:postures'>, raw: Readonly<Record<string, unknown>>): void {
    const session = this.sessions.get(msg.sessionId)
    if (!session) return
    // Cached for the same reason `session:chrome` is: a viewer that re-joins (a tab reload, a
    // socket blip) gets the session's state replayed, and without this the posture control would
    // simply be missing until the device was rebooted — with the picture still fine, which is
    // the hardest kind of gap to diagnose.
    this.sessions.setPostures(session.id, raw['payload'] as PosturesPayload)
    if (session.browserSocket?.readyState === WebSocket.OPEN) {
      session.browserSocket.send(JSON.stringify(raw))
    }
    this.watchers.forward(session.id, raw)
  }

  /** Its model and OS. */
  deviceInfo(msg: Inbound<'session:deviceInfo'>, raw: Readonly<Record<string, unknown>>): void {
    const session = this.sessions.get(msg.sessionId)
    if (!session) return
    // See `chrome` for why this one is a cast off `raw` too.
    this.sessions.setDeviceInfo(session.id, raw['payload'] as DeviceDetails)
    if (session.browserSocket?.readyState === WebSocket.OPEN) {
      session.browserSocket.send(JSON.stringify(raw))
    }
    this.watchers.forward(session.id, raw)
  }
}
