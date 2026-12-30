/** One paste's view of whether its app is worth waiting for: taken when the paste starts, given back when it ends. */
export interface PasteAttempt {
  /** False for an app an earlier paste gave up on. */
  waitForApp: boolean
  /** The app answered nothing, before the chord or after it: its next pastes do not wait. Ignored when the app answered
   *  another read, or was launched or installed again, since this paste started. */
  gaveUp(): void
}

/**
 * The app under test on each device: the one last installed or launched here, and what is known of it that a new launch
 * or install starts over.
 *
 * **It outlives a relay reconnect**, which rebuilds the agent's per-session state while the app keeps running in the
 * simulator, so nothing calls `forget` from a session's cleanup. A device quit while no stream is up is not noticed, and
 * keeps its last app until the next install, launch, shutdown, Full reset or change of service tier. What a boot's own
 * arming decides about the app is `InAppReader`'s, which a reconnect does drop.
 */
export class AppUnderTest {
  // Last app installed or launched per device (udid → bundleId). The XCUITest tree backend queries by bundleId.
  private readonly lastBundleIds = new Map<string, string>()
  /** An app a paste waited for in vain and the observer has not answered for since (udid → bundleId): its next
   *  pastes do not wait. An app launched before the observer was named, or with no library injected, never answers,
   *  and every type into it would otherwise wait the whole `APP_READY_WAIT_MS`. Cleared by a launch, an install, an
   *  answer, or the device going. */
  private readonly pasteGaveUp = new Map<string, string>()
  /** How many times each device's `pasteGaveUp` was cleared (an answer, a launch, an install, the device going), so a
   *  paste still running when one happened does not set the marker again after it. Only compared, never reset. */
  private readonly pasteGaveUpResets = new Map<string, number>()

  /** The app's bundle id, or undefined when none is known: none installed or launched here yet, or `forget` since. */
  current(udid: string): string | undefined {
    return this.lastBundleIds.get(udid)
  }

  markInstalled(udid: string, bundleId: string): void {
    this.lastBundleIds.set(udid, bundleId)
    this.resetPasteGaveUp(udid)
  }

  markLaunched(udid: string, bundleId: string): void {
    this.lastBundleIds.set(udid, bundleId)
    this.resetPasteGaveUp(udid)
  }

  /** The app answered a read, whoever asked: it is observed, so its pastes wait for it again. */
  markAnswered(udid: string): void {
    this.resetPasteGaveUp(udid)
  }

  /** A shutdown was asked for, or a boot takes the device down (a Full reset, another service tier, a multi-panel
   *  device it cannot use), whether or not it then goes down; or the device was found quit under its stream. */
  forget(udid: string): void {
    this.lastBundleIds.delete(udid)
    this.resetPasteGaveUp(udid)
  }

  startPaste(udid: string, bundleId: string): PasteAttempt {
    const resetsBefore = this.pasteGaveUpResets.get(udid) ?? 0
    return {
      waitForApp: this.pasteGaveUp.get(udid) !== bundleId,
      gaveUp: () => {
        if ((this.pasteGaveUpResets.get(udid) ?? 0) === resetsBefore) this.pasteGaveUp.set(udid, bundleId)
      },
    }
  }

  private resetPasteGaveUp(udid: string): void {
    this.pasteGaveUpResets.set(udid, (this.pasteGaveUpResets.get(udid) ?? 0) + 1)
    this.pasteGaveUp.delete(udid)
  }
}
