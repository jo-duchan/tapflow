import { execFile } from 'child_process'
import { ensureHelperApp, launchMuteOnlyTap } from '@tapflowio/audiotap-helper'

/**
 * The helpers that silence emulators on the agent Mac (#341), by the qemu pid each holds: one mute-only Core Audio process
 * tap per emulator, so its host output is silenced while gRPC keeps capturing for the browser.
 *
 * **One per agent, and it outlives the sessions**: a re-boot of the same emulator keeps its qemu pid, and `pkill` matches
 * by it, so a new mute must wait for the old stop (`pendingStop`) or the stop would kill it.
 */
export class HostMute {
  private readonly stopping = new Map<number, Promise<void>>()

  /** Throws when the helper cannot be built or launched. */
  launch(qemuPid: number): void {
    launchMuteOnlyTap(ensureHelperApp(), [qemuPid])
  }

  /** The stop still running for that emulator, if there is one. */
  pendingStop(qemuPid: number): Promise<void> | undefined {
    return this.stopping.get(qemuPid)
  }

  // Async: this runs on device cleanup and on every relay loss, and a synchronous `pkill` held the event
  // loop each time. A start for the same qemu pid waits for it (`pendingStop`).
  stop(qemuPid: number): void {
    const stop = new Promise<void>((resolve) => {
      execFile('pkill', ['-f', `audiotap-helper.*--mute-only ${qemuPid}$`], () => resolve()) // non-zero: already gone
    }).finally(() => { if (this.stopping.get(qemuPid) === stop) this.stopping.delete(qemuPid) })
    this.stopping.set(qemuPid, stop)
  }
}
