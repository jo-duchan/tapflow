import { chmodSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'fs'
import { join } from 'path'
import { createLogger } from '@tapflowio/agent-core'

const logger = createLogger('ios-agent')

export type AccessibilityReason = 'boot' | 'observe'

/** How long after a runner's end the setting is read again: past the 0.35–0.4 s its session's write took (measured). */
const AFTER_RUNNER_WAIT_MS = 1000
/** The most a launch waits for the setting to be put back (`beforeLaunch`): a write can take seconds, and an app launched
 *  without it is read by the tree runner, not refused. */
const LAUNCH_WAIT_MS = 3_000

/** The device side: `SimctlWrapper`'s two calls. */
export interface AppAccessibilityHost {
  readAppAccessibility(udid: string): Promise<boolean | null>
  writeAppAccessibility(udid: string, value: boolean | null): Promise<void>
}

/**
 * App accessibility on a simulator a person Flow Capture records, and what it was before (record-time observation,
 * `.work` plan P1). With it on, SwiftUI and React Native build the accessibility nodes the app observer names a touch
 * by; off, a SwiftUI touch names nothing (P0, measured on iOS 26.5: Food Truck, Sample SwiftUI/UIKit, a React Native
 * app). Its cost was measured as none: frames over 25 ms during flings 5.3–5.6 % off, 5.5–6.3 % on.
 *
 * **The setting persists on the device**, which is why it was left off in #1162: an agent that dies cannot restore it.
 * So turning it on writes a marker on the host first, with the value it replaces, and the marker is what puts it
 * back — at the next boot that is not recorded, at a shutdown, and for a booted device when the agent starts. A value
 * already on is someone else's: nothing is marked and nothing is restored. The same shape as `LeanStore`.
 */
export class AppAccessibility {
  constructor(
    private readonly host: AppAccessibilityHost,
    private readonly root = '/private/var/tmp/tapflow-app-accessibility',
    private readonly sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
    private readonly launchWaitMs = LAUNCH_WAIT_MS,
  ) {}

  /**
   * Why tapflow wants it on for a device, in memory: its boot (a person Flow Capture records, or an automation client:
   * the in-app UI tree reads nothing without it, #1505) and an MCP client's `capture:observe`. Each turns only its own
   * off, so an MCP holder disarming does not undo what the automation boot turned on. An agent that restarts has none:
   * its markers are restored at start and the relay arms again (design review).
   */
  private readonly reasons = new Map<string, Set<AccessibilityReason>>()

  /** A boot decides afresh: what an earlier boot or arm wanted goes with it. On, or put back. */
  boot(udid: string, on: boolean): Promise<void> {
    this.reasons.delete(udid)
    return this.want(udid, 'boot', on)
  }

  /** One reason on or off; the setting follows whether any is left. */
  want(udid: string, reason: AccessibilityReason, on: boolean): Promise<void> {
    const set = this.reasons.get(udid) ?? new Set<AccessibilityReason>()
    if (on) set.add(reason)
    else set.delete(reason)
    if (set.size > 0) this.reasons.set(udid, set)
    else this.reasons.delete(udid)
    return set.size > 0 ? this.enable(udid) : this.restore(udid)
  }

  /** The device is going down: nothing is wanted of it until it boots again. */
  forget(udid: string): void {
    this.reasons.delete(udid)
  }

  /**
   * On again if tapflow wants it on and something turned it off: the XCUITest test session writes it off whenever a
   * runner ends (measured, iOS 26.5). Run before every app launch, since a process keeps what it launched with; one read
   * when nothing is wanted is skipped.
   */
  ensure(udid: string): Promise<void> {
    if (!this.reasons.has(udid)) return Promise.resolve()
    return this.serial(udid, () => this.ensureNow(udid))
  }

  /**
   * App accessibility as tapflow wants it, before a process starts that keeps whatever it starts with: a tree runner
   * that ended since the boot turned it off (#1505). Bounded: past the wait the app launches anyway, and its tree is the
   * runner's.
   */
  async beforeLaunch(udid: string): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | undefined
    await Promise.race([
      this.ensure(udid).catch((e: unknown) => {
        logger.warn('could not check app accessibility before a launch:', (e as Error).message)
      }),
      new Promise<void>((resolve) => { timer = setTimeout(resolve, this.launchWaitMs); timer.unref?.() }),
    ])
    clearTimeout(timer)
  }

  /**
   * After a runner on a device that stays up was let go: the session's write lands 0.35–0.4 s after the end, so this
   * waits past it, puts the setting back, and checks once more (a loaded Mac may land it later). Queued with every other
   * change to the device, so a launch's `ensure` waits behind it.
   */
  afterRunner(udid: string): Promise<void> {
    if (!this.reasons.has(udid)) return Promise.resolve()
    return this.serial(udid, async () => {
      for (let i = 0; i < 2; i++) {
        // A shutdown or a boot that wants nothing may have come meanwhile: it waits behind this, so let it through.
        if (!this.reasons.has(udid)) return
        await this.sleep(AFTER_RUNNER_WAIT_MS)
        await this.ensureNow(udid)
      }
    })
  }

  private async ensureNow(udid: string): Promise<void> {
    if (!this.reasons.has(udid)) return
    // Through `enableNow`, so a device whose marker was already restored (an agent reconnecting) is marked again and
    // the next boot that wants nothing puts it back (pre-PR review).
    if ((await this.host.readAppAccessibility(udid)) !== true) await this.enableNow(udid)
  }

  // One change at a time per device: a restore that ran while an enable's write was still out would read the marker,
  // put the prior value back and drop the marker, and the late write would leave it on with nothing to undo it.
  private readonly chains = new Map<string, Promise<unknown>>()

  private serial<T>(udid: string, work: () => Promise<T>): Promise<T> {
    const next = (this.chains.get(udid) ?? Promise.resolve()).catch(() => undefined).then(work)
    this.chains.set(udid, next)
    void next.finally(() => { if (this.chains.get(udid) === next) this.chains.delete(udid) }).catch(() => undefined)
    return next
  }

  /** On for `udid`, marked so it can be put back. Before an app launches: a running app keeps what it started with. */
  enable(udid: string): Promise<void> { return this.serial(udid, () => this.enableNow(udid)) }

  /** Put back what the marker recorded, then drop the marker. Nothing marked is nothing to do. */
  restore(udid: string): Promise<void> { return this.serial(udid, () => this.restoreNow(udid)) }

  private async enableNow(udid: string): Promise<void> {
    if (!this.marked(udid)) {
      const prior = await this.host.readAppAccessibility(udid)
      if (prior === true) return
      this.ownRoot()
      atomicWrite(this.markerPath(udid), JSON.stringify({ prior }) + '\n')
    }
    await this.host.writeAppAccessibility(udid, true)
  }

  private async restoreNow(udid: string): Promise<void> {
    if (!this.marked(udid)) return
    let prior: boolean | null = null
    try {
      const v = (JSON.parse(readFileSync(this.markerPath(udid), 'utf8')) as { prior?: unknown }).prior
      prior = typeof v === 'boolean' ? v : null
    } catch { /* unreadable: the key is removed, as on a device nothing had set */ }
    await this.host.writeAppAccessibility(udid, prior)
    rmSync(this.markerPath(udid), { force: true })
  }

  /** Every device a marker names: what an agent that died left on. */
  markedDevices(): string[] {
    if (!this.rootIsOurs()) return []
    try {
      return readdirSync(this.root).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -'.json'.length))
    } catch {
      return []
    }
  }

  /**
   * The marker directory, ours and private. `/private/var/tmp` is writable by every user on the Mac: one made there by
   * someone else, or a symlink, could forge a marker's prior value or point a write elsewhere, so it is refused.
   */
  private ownRoot(): void {
    mkdirSync(this.root, { recursive: true, mode: 0o700 })
    const st = lstatSync(this.root)
    if (!st.isDirectory() || st.isSymbolicLink() || (process.getuid && st.uid !== process.getuid())) {
      throw new Error(`refusing the app accessibility marker directory ${this.root}: not a directory this user owns`)
    }
    chmodSync(this.root, 0o700)
  }

  // A marker is trusted only in a directory this user owns: one someone else made could hold a forged prior value, and
  // enable and restore read markers before `ownRoot` would refuse it (CodeRabbit, #1166).
  private marked(udid: string): boolean {
    const path = this.markerPath(udid)   // the udid refused first, whatever the directory
    return this.rootIsOurs() && existsSync(path)
  }

  private rootIsOurs(): boolean {
    try {
      const st = lstatSync(this.root)
      return st.isDirectory() && !st.isSymbolicLink() && (!process.getuid || st.uid === process.getuid())
    } catch {
      return false
    }
  }
  // A udid comes from the relay's payload and names a file here: nothing but a udid's characters gets that far.
  private markerPath(udid: string): string {
    if (!/^[A-Za-z0-9-]+$/.test(udid)) throw new Error(`not a device id: ${JSON.stringify(udid)}`)
    return join(this.root, `${udid}.json`)
  }
}

function atomicWrite(path: string, body: string): void {
  const tmp = `${path}.tmp`
  // Exclusive, so a file (or symlink) left at the temporary name is never written through.
  rmSync(tmp, { force: true })
  writeFileSync(tmp, body, { mode: 0o600, flag: 'wx' })
  renameSync(tmp, path)
}
