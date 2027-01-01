import type { BootAbandonReason } from '@tapflowio/agent-core'

/** One boot while it runs. `handleDeviceBoot` holds it from `begin` until it returns. */
export interface RunningBoot {
  /** Whether a newer boot, a shutdown or a relay loss has taken over from this one. */
  isStale(): boolean
  /** What this boot lost to, given once. */
  takeAbandonReason(): BootAbandonReason
  /** Called however the boot ends. */
  end(): void
}

/**
 * What a session knows of its device being up: whether it is, and which boot is the latest. Work that waits asks here
 * whether the device it started on is still the one in front of it.
 *
 * **One per session state, made and dropped with it.** A relay reconnect builds new sessions, so a boot that outlives its
 * session keeps asking the record it began in, and finds itself stale there.
 */
export class SessionBoots {
  /** The device is up as far as the session knows: set when a boot is done, cleared when one starts and when the
   *  device goes. False after a reconnect until something asks simctl once and writes the answer here. */
  booted = false
  private latest = 0
  /** Boots begun and not ended. */
  private readonly running = new Set<number>()
  /** Why each abandoned boot was abandoned, keyed by **the number it lost**. A single slot would tell the wrong story the
   *  moment two boots overlap: boot A, boot B, then a shutdown leaves one slot saying `shut-down`, which is what B lost
   *  to — A lost to B.
   *
   *  **Written only while a boot is running to read it**, which is what keeps it from growing. Every lifecycle event
   *  retires a number, but the usual one retires a boot that has already answered — an entry nothing would ever read or
   *  delete, one per boot and one per shutdown, for as long as the agent stays connected. */
  private readonly reasons = new Map<number, BootAbandonReason>()

  /** Moves with every boot, shutdown and relay loss. It starts at 0 in each session state, so an equal number does not
   *  mean the same state. `NetworkRequests.set` compares it so on purpose: a reconnect that restarted nothing does not refuse
   *  its request. Within one state, ask `staleAfterRestart`. */
  get seq(): number { return this.latest }

  /** Whether a boot has begun and not returned yet. */
  get booting(): boolean { return this.running.size > 0 }

  /** Starts a boot, which supersedes the one in flight. */
  begin(): RunningBoot {
    this.retire('superseded')
    const seq = this.latest
    this.running.add(seq)
    return {
      isStale: () => seq !== this.latest,
      takeAbandonReason: () => {
        const reason = this.reasons.get(seq) ?? 'superseded'
        this.reasons.delete(seq)
        return reason
      },
      end: () => {
        this.running.delete(seq)
        // Its own key, in the one case nothing reads it: a newer boot arriving after this boot's last checkpoint but
        // before it returns.
        this.reasons.delete(seq)
      },
    }
  }

  /** Makes stale whatever waits on the device as it is now, a running boot included, and records what that boot lost to.
   *  The reason is a parameter because forgetting one would be silent. */
  retire(reason: BootAbandonReason): void {
    if (this.running.has(this.latest)) this.reasons.set(this.latest, reason)
    this.latest++
  }

  /** Stale once the device is shut down by tapflow or booted again after this call. A simulator quit outside tapflow
   *  does not count: see `staleAfterRestartOrQuit`. */
  staleAfterRestart(): () => boolean {
    const seq = this.latest
    return () => seq !== this.latest
  }

  /** As `staleAfterRestart`, and stale too when a device that was up is no longer: a simulator quit outside tapflow leaves
   *  the number where it was (`endStreamOfQuitDevice`). */
  staleAfterRestartOrQuit(): () => boolean {
    const restarted = this.staleAfterRestart()
    const up = this.booted
    return () => restarted() || (up && !this.booted)
  }
}
