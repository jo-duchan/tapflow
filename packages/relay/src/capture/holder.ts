import type { Session } from '../SessionManager.js'
import type { Holder } from './CaptureStore.js'

/** Who drives a session, as Flow Capture judges it: the kind the client declared and the person behind it. */
export function captureHolder(session: Session): Holder {
  return { kind: session.holderKind, user: session.ownerUser }
}
