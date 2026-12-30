import { createLogger } from '@tapflowio/agent-core'
import type { XCUITreeReader } from './XCUITreeReader.js'

// The agent's own scope, not one of this module's: these lines are what a self-hoster already greps for.
const logger = createLogger('ios-agent')

/** The tree runner side: the one `XCUITreeReader` call a replacement makes. */
export type CaptureRunnersReader = Pick<XCUITreeReader, 'recycle'>

/**
 * Whether each device is observed for a capture now, and the tree runner a capture that ended leaves behind (#1297): on
 * iOS 27 it cannot read an app past that app's reinstall, so it is replaced before the next one.
 *
 * **It outlives a relay reconnect and a shutdown, and has no `forget`.** The runner goes on across a reconnect, so a
 * mark dropped there would leave it reading nothing after the next reinstall. After a shutdown a cold boot decides
 * afresh (`markBooted`). A replacement asked for before that finds no runner and starts none, except where the shutdown
 * cancelled a runner's launch that has not ended yet: `XCUITreeReader.recycle` still counts that one. What the agent
 * does to the device while observing (app accessibility, the touch watch) is not here: a reconnect ends it.
 */
export class CaptureRunners {
  // Devices observed now (record-time observation on, by a boot or by `capture:observe`), and those whose observation has
  // since ended: their tree runner may have started while observed, and is replaced before the next reinstall or data
  // clear, which such a runner could not read past on iOS 27 (#1297). An `off` for a device not observed marks nothing,
  // so a disarm that found nothing armed cannot make the next install wait.
  private readonly observedNow = new Set<string>()
  private readonly runnerFromCapture = new Set<string>()
  /** `capture:observe` changes per device, run in order (L6a). */
  private readonly observeChains = new Map<string, Promise<void>>()
  // A replacement started and not yet answered, per device: a request that comes after it waits for it too, though the
  // mark that started it is gone (an abandoned clear's preparation may have taken it; CodeRabbit, #1425).
  private readonly runnerReplacing = new Map<string, Promise<void>>()

  constructor(private readonly runner: CaptureRunnersReader) {}

  /** A capture ended on a device that stays up, before anything has been turned off on it. */
  markEnded(udid: string): void {
    if (this.observedNow.has(udid)) this.runnerFromCapture.add(udid)
  }

  /** A boot set the device. A cold one's runner is a new one (the shutdown or erase stopped the last): nothing left from
   *  a capture to replace. A warm one keeps its runner, and the mark with it. */
  markBooted(udid: string, { cold, observed }: { cold: boolean; observed: boolean }): void {
    if (cold) this.runnerFromCapture.delete(udid)
    if (observed) this.observedNow.add(udid)
    else this.observedNow.delete(udid)
  }

  /**
   * Observation on or off with no boot. `apply` does it to the device and answers whether it held.
   *
   * One at a time per device, in arrival order: an `off` right after an `on` must not finish first and leave the
   * later-finishing `on` to turn it all back on (each writes app accessibility, up to 5 s; pre-PR review).
   */
  change(udid: string, on: boolean, isStale: () => boolean, apply: () => Promise<boolean>): void {
    let wasObserved = false
    const next = (this.observeChains.get(udid) ?? Promise.resolve())
      .then(() => { wasObserved = this.observedNow.has(udid) })
      .then(apply)
      // A capture's end marks the tree runner for replacing before the next reinstall or data clear (#1297); a
      // capture starting again unmarks it. Not when stale: the newer boot set the device and its runner.
      .then((applied) => {
        // `applied` can be true for an off overtaken in its last write (the touch watch's): checked here too.
        if (!applied || isStale()) return
        if (on) {
          this.observedNow.add(udid)
          this.runnerFromCapture.delete(udid)
        } else {
          this.observedNow.delete(udid)
          if (wasObserved) this.runnerFromCapture.add(udid)
        }
      })
      .then(() => undefined, (e: unknown) => logger.warn('could not change touch observation:', (e as Error).message))
    this.observeChains.set(udid, next)
    void next.finally(() => { if (this.observeChains.get(udid) === next) this.observeChains.delete(udid) })
  }

  /** Whether `freshRunner` has anything to wait for: otherwise an install starts at once, as it always did. */
  reinstallWaits(udid: string): boolean {
    return this.runnerFromCapture.has(udid) || this.observeChains.has(udid) || this.runnerReplacing.has(udid)
  }

  /**
   * Before a reinstall or a data clear of an app on `udid`: a tree runner that served a capture now ended is
   * replaced, and this waits up to `waitMs` for the new one to answer (#1297). On iOS 27 such a runner could not read
   * the app past that reinstall (5/5 "not readable yet"); a plain relaunch it still read, so a launch does not come here.
   * Paid here rather than at the capture's end, where a flow's 10 s steps right after could not wait out a new runner's
   * start (10–21 s measured). The wait is capped for the request's own deadline (a data clear's clients give it 30 s):
   * past it the work goes ahead with the new runner still starting, which reads a reinstalled app as any new one does.
   * The device's capture changes are awaited first: the relay acknowledges one before this agent has applied it. A
   * device shut down or booted again meanwhile is left alone: starting a runner would power a shut-down one back up.
   * Resolves `false` then, and the caller refuses its work rather than doing it to the newer device life.
   */
  async freshRunner(udid: string, isStale: () => boolean, waitMs: number): Promise<boolean> {
    await this.observeChains.get(udid)?.catch(() => undefined)
    // Stale: the mark stays for what comes after (a warm boot keeps the runner, a cold one clears the mark itself), and
    // the caller does not do its work: it belongs to a device life that has ended (CodeRabbit, #1425).
    if (isStale()) return false
    let replaced = this.runnerReplacing.get(udid)
    if (this.runnerFromCapture.delete(udid)) {
      const started: Promise<void> = this.runner.recycle(udid).catch((e: unknown) => {
        // Best-effort: the reinstall goes ahead, and a read that cannot reach the app says so as it always has.
        logger.warn('could not replace the tree runner left from a capture:', (e as Error).message)
      }).finally(() => { if (this.runnerReplacing.get(udid) === started) this.runnerReplacing.delete(udid) })
      this.runnerReplacing.set(udid, started)
      replaced = started
    }
    if (!replaced) return true
    let timer: ReturnType<typeof setTimeout> | undefined
    await Promise.race([replaced, new Promise<void>((r) => { timer = setTimeout(r, waitMs) })])
    clearTimeout(timer)
    return !isStale()
  }
}
