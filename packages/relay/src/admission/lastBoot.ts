import { isAiClientKind, type Session } from '../SessionManager.js'
import type { BooterClass } from './HostBootGate.js'

// Who cold-booted a session's device (`Session.lastBoot`), which the per-Mac cap on automation's devices counts. Every
// write of it and of the two fields beside it is here; everything else only reads. It is kept on the session,
// so unlike a request waiting on an agent it stays when the agent's socket goes.

/** A cold boot is on its way to the agent. */
export function noteColdBoot(session: Session, requestId: string, booterClass: BooterClass, now: number): void {
  // A boot still out keeps the value from before it: `prev` may itself be absent, which is the answer, not a gap.
  session.lastBootPending = { requestId, prev: session.lastBootPending ? session.lastBootPending.prev : session.lastBoot }
  session.lastBoot = { booterClass, at: now }
}

/**
 * Put `lastBoot` right once the agent says what the boot was. A boot charged cold that found the device running
 * started nothing, so the record goes back; a boot let through warm that had to start the device after all is
 * the holder's.
 */
export function settleLastBoot(session: Session, requestId: string | undefined, cold: boolean | undefined, now: number): void {
  const pending = session.lastBootPending
  if (pending && pending.requestId === requestId) {
    if (cold === false) session.lastBoot = pending.prev
    session.lastBootPending = undefined
  } else if (cold === true) {
    const expired = session.lastBootExpired?.requestId === requestId ? session.lastBootExpired : undefined
    const booterClass = expired?.booterClass ?? (isAiClientKind(session.holderKind) ? 'automated' : 'interactive')
    session.lastBoot = { booterClass, at: now }
    // An earlier boot of this session brought the device up while a newer one is still out: that newer one
    // turning out warm must fall back to this, not to before either.
    if (pending) pending.prev = session.lastBoot
  }
}

/** A boot that did not bring the device up (failed, or stranded by a rebind) says nothing about who started it. */
export function undoLastBoot(session: Session, requestId: string | undefined): void {
  if (session.lastBootPending && session.lastBootPending.requestId === requestId) {
    session.lastBoot = session.lastBootPending.prev
    session.lastBootPending = undefined
  }
}

/**
 * A boot nobody has answered within `ttlMs`, the correlator's, is taken as not having happened. Checked when the cap
 * counts the Mac's devices rather than on that timer, which a leave or an end clears with the session's other state while the record stays;
 * a late ready still records the boot again (`settleLastBoot` on `cold: true`).
 */
export function expireLastBoot(session: Session, now: number, ttlMs: number): void {
  if (session.lastBootPending && session.lastBoot && now - session.lastBoot.at >= ttlMs) {
    session.lastBootExpired = { requestId: session.lastBootPending.requestId, booterClass: session.lastBoot.booterClass }
    undoLastBoot(session, session.lastBootPending.requestId)
  }
}

/** The device went down: its agent said so, or its list did, which is taken only with no boot out. */
export function forgetLastBoot(session: Session): void {
  // Unless a boot went out after the shutdown this answers: the shutdown carries no correlator, and a device
  // the relay shut down to make room can be picked up and started again before the agent reports back.
  if (session.lastBootPending === undefined) session.lastBoot = undefined
  session.lastBootExpired = undefined
}
