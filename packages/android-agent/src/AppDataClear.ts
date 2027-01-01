import { PlatformError } from '@tapflowio/agent-core'
import type { AppClearStateDone, AppClearStateError, AppClearStateReplyBody } from '@tapflowio/protocol'
import type { AdbWrapper } from './AdbWrapper.js'
import { bounded } from './bounded.js'

export interface AppDataClearDeps {
  adb: Pick<AdbWrapper, 'clearAppData' | 'clearAppDataIfInstalled'>
  /** How long a run reset waits for one clear, and whoever comes after it for the clears still running. */
  waitMs: number
  send(reply: AppClearStateDone | AppClearStateError): void
}

/**
 * Clearing an app's data: for a request (`app:clear-state`), and for a run's reset.
 *
 * **A reset's clear is kept by device until it settles.** `bounded` releases the wait, not the adb child, so a `pm clear`
 * that timed out, or whose boot a newer one replaced, may still land, and wipe an app the run installed meanwhile. What
 * installs, launches or announces the device waits for those first (`lateClears`), whoever started them.
 */
export class AppDataClear {
  private readonly pending = new Map<string, Set<Promise<unknown>>>()

  constructor(private readonly deps: AppDataClearDeps) {}

  clear(serial: string | undefined, { bundleId, sessionId, requestId }: { bundleId?: string; sessionId: string; requestId: string }): void {
    const respond = (body: AppClearStateReplyBody) => this.deps.send({ ...body, sessionId, requestId })
    if (!serial || !bundleId) {
      respond({ type: 'app:clear-state-error', message: !serial ? 'No booted device' : 'bundleId missing' })
      return
    }
    this.deps.adb.clearAppData(serial, bundleId)
      .then(() => respond({ type: 'app:clear-state-done' }))
      .catch((e: unknown) => {
        const message = e instanceof Error ? e.message : String(e)
        respond({ type: 'app:clear-state-error', message })
      })
  }

  /** One app of a run's reset, cleared if it is installed. Rejects once the wait is over, with the clear still running. */
  clearForRun({ deviceId, serial, bundleId }: { deviceId: string; serial: string; bundleId: string }): Promise<void> {
    const work = this.deps.adb.clearAppDataIfInstalled(serial, bundleId)
    this.track(deviceId, work)
    return bounded(work, this.deps.waitMs, `pm clear ${bundleId}`)
  }

  /** Waits for the clears a reset left running on the device. One still running past the wait is an error, not a device
   *  that is ready: an install after it could lose its data, and nothing else orders the two. */
  async lateClears(deviceId: string): Promise<void> {
    const pending = this.pending.get(deviceId)
    if (!pending || pending.size === 0) return
    try {
      await bounded(Promise.all(pending), this.deps.waitMs, 'waiting for a late pm clear')
    } catch {
      throw new PlatformError('a pm clear from a run reset is still running on the device, so it is not ready for an install')
    }
  }

  private track(deviceId: string, work: Promise<unknown>): void {
    let pending = this.pending.get(deviceId)
    if (!pending) { pending = new Set(); this.pending.set(deviceId, pending) }
    const settled = work.catch(() => {})
    pending.add(settled)
    void settled.then(() => {
      pending.delete(settled)
      if (pending.size === 0 && this.pending.get(deviceId) === pending) this.pending.delete(deviceId)
    })
  }
}
