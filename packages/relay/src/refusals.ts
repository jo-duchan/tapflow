import type { Session } from './SessionManager.js'

/** A `device:boot` or `device:shutdown` that names a device other than its session's. */
export const DEVICE_NOT_SESSIONS = "This session is for another device: boot and shut down a device through its own session (list_devices gives each device's session id)."

/** Why a session is not this socket's to command. One reason, two prose strings — the treatment `#492`
 *  settled for `agent offline` / `Session not found`: telling a caller the session is in use when it is
 *  idle steers it off a device it could have had. Shared so the two never drift. */
export function ownershipRefusal(session: Session): string {
  return session.browserSocket ? 'session held by another client' : 'session not joined'
}
