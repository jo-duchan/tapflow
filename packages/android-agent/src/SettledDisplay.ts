import { createLogger } from '@tapflowio/agent-core'
import type { AdbWrapper } from './AdbWrapper.js'
import type { DisplayMetrics } from './displayMetrics.js'

const logger = createLogger('android-agent')

/** How `SettledDisplay` decides the display has settled.
 *
 *  **Two equal readings was not enough, and the reason is worth keeping.** The rotation lags the
 *  panel by ~300ms on this machine; with a 250ms gap, the first two samples both land inside that
 *  window, agree with each other, and describe the posture the device is leaving. Measured across
 *  seven folds: six correct and one — an unfold — reading `rot 0` where it should have read 270,
 *  which is a visible quarter turn.
 *
 *  So the run has to be longer than the lag: three readings 300ms apart span 600ms, past the point
 *  where both values had caught up in every sample taken. The ceiling is generous because the cost
 *  of waiting is a spinner the viewer is already showing, while the cost of being early is a
 *  picture rotated the wrong way. */
const METRICS_STABLE_RUN = 3
const METRICS_SAMPLES = 12
const METRICS_SAMPLE_GAP_MS = 300

/** A device's display, read once it has stopped changing. Knows the serial it is given and nothing of sessions. */
export class SettledDisplay {
  constructor(
    private readonly adb: Pick<AdbWrapper, 'getDisplayMetrics'>,
    private readonly gapMs: number = Number(process.env.TAPFLOW_METRICS_GAP_MS) || METRICS_SAMPLE_GAP_MS,
    private readonly time = { now: () => Date.now(), sleep: (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms)) },
  ) {}

  /**
   * `getDisplayMetrics`, sampled until two consecutive reads agree.
   *
   * **A fold changes the panel before Android rotates onto it.** Measured on a Pixel 9 Pro Fold:
   * 300ms after unfolding, `init` was already the inner panel while `cur` and `mRotation` still
   * described the cover; by 600ms both had caught up. Reading inside that window returns the new
   * size with the old rotation, and since the viewer turns the picture by the difference between
   * the two, the error is a visible quarter turn — and it alternates, because the next fold reads
   * cleanly and the one after does not.
   *
   * Sampling rather than a fixed sleep: the lag is a few hundred milliseconds on this machine and
   * nothing says it is that everywhere. **A run of equal reads, not a pair** — a pair taken inside
   * the lag agrees with itself about the posture being left, which is how one unfold in seven came
   * out a quarter turn wrong. See `METRICS_STABLE_RUN`.
   */
  async read(serial: string): Promise<DisplayMetrics | null> {
    const same = (a: DisplayMetrics, b: DisplayMetrics) =>
      a.natural.width === b.natural.width && a.natural.height === b.natural.height
      && a.current.width === b.current.width && a.current.height === b.current.height
      && a.rotation === b.rotation
    let previous: DisplayMetrics | null = null
    let run = 1
    // Reported because the cost of this loop is **entirely** the waiting: `dumpsys window
    // displays` measures 20ms on a Pixel 9 Pro Fold, so a settle that takes seconds took them in
    // `gapMs`, once per sample the reading refused to repeat. A fold that feels slow and
    // one that feels instant differ only in this number, and nothing else says what it was.
    const started = this.time.now()
    const report = (n: number, why: string) =>
      logger.info(`display settled after ${n} sample${n === 1 ? '' : 's'} in ${this.time.now() - started}ms (${why})`)
    for (let attempt = 0; attempt < METRICS_SAMPLES; attempt++) {
      const next = await this.adb.getDisplayMetrics(serial).catch(() => null)
      const repeated = next !== null && previous !== null && same(previous, next)
      // Which field moved, when one did. A panel that keeps changing shape and a panel whose
      // rotation keeps being re-decided are different problems with the same symptom.
      if (previous && next && !repeated) {
        const moved = [
          previous.natural.width !== next.natural.width || previous.natural.height !== next.natural.height ? 'panel' : null,
          previous.current.width !== next.current.width || previous.current.height !== next.current.height ? 'screen' : null,
          previous.rotation !== next.rotation ? `rotation ${previous.rotation}→${next.rotation}` : null,
        ].filter(Boolean).join(', ')
        logger.info(`display still moving at sample ${attempt + 1}: ${moved}`)
      }
      run = repeated ? run + 1 : 1
      if (next && run >= METRICS_STABLE_RUN) { report(attempt + 1, 'stable'); return next }
      previous = next
      await this.time.sleep(this.gapMs)
    }
    report(METRICS_SAMPLES, 'gave up, using the last reading')
    // Ran out of attempts: the last reading is still better than the frame's own dimensions, which
    // are the emulator's orientation rather than Android's.
    return previous
  }
}
