import { createLogger, type UIElement } from '@tapflowio/agent-core'
import type { AppObserver } from './AppObserver.js'
import { observerTreeElements, turnOfOrientation } from './observerTree.js'

// The agent's own scope, not one of this module's: these lines are what a self-hoster already greps for.
const logger = createLogger('ios-agent')

/** How long an app that let a tree request pass in silence is waited for before it is taken as one that never answers. */
const TREE_ANSWER_EXPIRY_MS = 30_000
/** Times in a row an app may answer the wait and then let the next read pass in silence, before it is taken as one whose
 *  screen always takes longer than a read waits. */
const TREE_COMEBACKS = 3

/** The app side: the three `AppObserver` calls a tree read makes. */
export type InAppReaderObserver = Pick<AppObserver, 'tree' | 'awaitAnswer' | 'isAway'>

/**
 * What each device's app can be asked from inside it, and the tree read there (#1505). The caller goes to the tree
 * runner for whatever this hands back; nothing here starts one.
 *
 * **Everything here is one boot's**: the observer rides on the launchd environment that boot armed. So it all goes at
 * once, in `forget`, on every path a device goes down by and before a boot arms it again, a relay reconnect included.
 * A read still in flight may mark reach again after it, which counts for nothing: `treeInApp` is gone until a boot arms.
 * State that must outlive a reconnect (the last launched app, a paste given up on) does not belong here.
 */
export class InAppReader {
  /** Devices this agent armed and prepared at this boot: an app it launches there after carries its observer. */
  private readonly insertArmed = new Set<string>()
  /** Devices whose tree may come from inside the app: armed and prepared at this boot, on an iOS version the mapping was
   *  checked on (`treeInAppSupported`). */
  private readonly treeInApp = new Set<string>()
  /**
   * Devices whose app observer answers reach (#1505 PR C): one of its tree answers said so. Asked only of those, since
   * an observer injected before it could is silent to a `reach:` request, and silence costs the deadline.
   */
  private readonly reachInApp = new Set<string>()
  /** The app this agent launched on an armed device and the pid the launch returned, per device: when it does not answer
   *  it is still asked to insert (#1398's busy first focus) if that pid started with its observer (`startedIn`). A launch
   *  that only brought forward a process started before the app was named returns that process's pid, which has none. */
  private readonly insertHooked = new Map<string, { bundle: string; pid: number }>()
  /**
   * The app per device that let a tree request (#1505) pass in silence: its trees come from the runner until it answers
   * one (`AppObserver.awaitAnswer`, in the background), or it is launched or installed again, or the device boots again.
   * A silent observer costs a read its whole deadline, so no read asks it meanwhile. An app that is only busy comes back
   * by itself; one that never answers (an app under Rosetta, which never loads the observer) stays here, given up on
   * after `TREE_ANSWER_EXPIRY_MS`, and costs one deadline a launch. Two silences used to end it for good, and on iOS
   * 27.0 a launch alone made both: 56 of 60 flow runs read every tree from the runner (Mac mini, measured).
   */
  private readonly treeSilent = new Map<string, { bundle: string; wait: AbortController }>()
  /** Waits the app answered since it last answered a read: an answer in the background says the app is alive, not that it
   *  is fast enough for a read. */
  private readonly treeComebacks = new Map<string, { bundle: string; count: number }>()
  /** Moved by every reset of `treeSilent` (launch, install, boot, shutdown): a silence from a request asked before one
   *  is not counted after it. Only compared, so `forget` moves it too rather than clearing it. */
  private readonly treeSilenceResets = new Map<string, number>()

  constructor(private readonly observer: InAppReaderObserver) {}

  /** A boot armed the injection and prepared the observer: apps launched from now on carry it. */
  arm(udid: string): void {
    this.insertArmed.add(udid)
  }

  /** Whether this boot's trees may be read in the app. */
  allowTrees(udid: string, allowed: boolean): void {
    if (allowed) this.treeInApp.add(udid)
    else this.treeInApp.delete(udid)
  }

  /** A device shut down (by anyone) or booted again loses the launchd environment the arm set. */
  forget(udid: string): void {
    this.insertArmed.delete(udid)
    this.treeInApp.delete(udid)
    this.reachInApp.delete(udid)
    this.resetTreeSilences(udid)
    this.insertHooked.delete(udid)
  }

  /** An app was installed: whatever was silent before it may be another build now. */
  markInstalled(udid: string): void {
    this.resetTreeSilences(udid)
  }

  /** This agent launched an app; `pid` is null when the launch did not say. */
  markLaunched(udid: string, bundleId: string, pid: number | null): void {
    this.resetTreeSilences(udid)
    if (this.insertArmed.has(udid) && typeof pid === 'number') this.insertHooked.set(udid, { bundle: bundleId, pid })
    else this.insertHooked.delete(udid)
  }

  /** The pid this agent's launch of `bundleId` returned, when that was the last launch on an armed device. */
  launchedPid(udid: string, bundleId: string): number | undefined {
    const launched = this.insertHooked.get(udid)
    return launched?.bundle === bundleId ? launched.pid : undefined
  }

  /** Whether the app may be asked where touches land: its trees are read inside it and its observer said it answers. */
  answersReach(udid: string, bundleId: string): boolean {
    return this.treeInApp.has(udid) && this.reachInApp.has(udid) && this.treeSilent.get(udid)?.bundle !== bundleId
  }

  /** A silence costs the read its deadline before the runner is asked: not again until a tree answer says reach again. */
  markReachSilent(udid: string): void {
    this.reachInApp.delete(udid)
  }

  /**
   * The tree from inside the app (#1505), or undefined when this read is the runner's. The app observer answers
   * XCUITest's own snapshot in 4–100 ms where the runner takes 0.2–0.7 s and, attached, slows the app; `observerTree.ts`
   * maps it to the runner's elements. The runner reads whatever this cannot answer exactly as it would:
   * - **the app says so**: not active (a system alert over it, Control Center — SpringBoard draws those, and the
   *   runner's read is what lists the alert), no snapshot (app accessibility was off when the process started), content
   *   in another process (a web view's page), or more nodes than a screen holds;
   * - **a turned interface**: where an accessibility frame lands in a landscape app is not measured against the runner;
   * - **an iOS version the mapping was not checked on** (`treeInAppSupported`);
   * - **an observer not armed at this boot**, or one that let a request pass in silence, until it answers (`treeSilent`);
   * - **away**: the app is not in front, and the runner's read is what says "not readable yet".
   */
  async readTree(udid: string, bundleId: string): Promise<{ elements: UIElement[]; interfaceTurn: 0; aspect: number } | undefined> {
    if (!this.treeInApp.has(udid) || this.treeSilent.get(udid)?.bundle === bundleId) return undefined
    const resets = this.treeSilenceResets.get(udid) ?? 0
    const read = await this.observer.tree(udid, bundleId, this.launchedPid(udid, bundleId))
      .catch(() => ({ kind: 'unanswered' as const }))
    if (read.kind === 'silent') {
      if ((this.treeSilenceResets.get(udid) ?? 0) !== resets) return undefined   // asked before a relaunch
      this.awaitTreeAnswer(udid, bundleId)
      return undefined
    }
    if (read.kind !== 'unanswered') this.treeComebacks.delete(udid)
    if (read.kind !== 'answer') return undefined
    // The process answering now says whether it answers reach: one injected before it did not, and stays silent to it.
    if (read.reach) this.reachInApp.add(udid)
    else this.reachInApp.delete(udid)
    if (turnOfOrientation(read.orientation) !== 0) return undefined
    const tree = observerTreeElements(read.nodes)
    return tree ? { elements: tree.elements, interfaceTurn: 0, aspect: tree.aspect } : undefined
  }

  /** Ask the app no more until it answers: see `treeSilent`. */
  private awaitTreeAnswer(udid: string, bundleId: string): void {
    const now = this.treeSilent.get(udid)
    if (now?.bundle === bundleId) return   // another read's silence got here first
    now?.wait.abort()
    const entry = { bundle: bundleId, wait: new AbortController() }
    this.treeSilent.set(udid, entry)
    const back = this.treeComebacks.get(udid)
    if (back?.bundle === bundleId && back.count >= TREE_COMEBACKS) {
      logger.info(`${bundleId} answers tree requests too late to be read inside it: its trees come from the tree runner until it is launched again`)
      return
    }
    void this.observer.awaitAnswer(udid, bundleId, entry.wait.signal, TREE_ANSWER_EXPIRY_MS)
      .then(async (end) => {
        // Behind the home screen it could not answer, which says nothing of whether it can.
        const again = end === 'answered' || (end === 'expired' && await this.observer.isAway(udid, bundleId).catch(() => false))
        if (this.treeSilent.get(udid) !== entry) return
        if (end === 'answered') {
          // Counted from the map as it is now: a read asked before the silence may have been answered since.
          const at = this.treeComebacks.get(udid)
          this.treeComebacks.set(udid, { bundle: bundleId, count: (at?.bundle === bundleId ? at.count : 0) + 1 })
        }
        if (again) this.treeSilent.delete(udid)
        else logger.info(`${bundleId} did not answer a tree request in ${TREE_ANSWER_EXPIRY_MS / 1000} s: its trees come from the tree runner until it is launched again`)
      })
      .catch((e: unknown) => logger.error('waiting for the app\'s tree failed:', e))
  }

  private resetTreeSilences(udid: string): void {
    this.treeSilent.get(udid)?.wait.abort()
    this.treeSilent.delete(udid)
    this.treeComebacks.delete(udid)
    this.treeSilenceResets.set(udid, (this.treeSilenceResets.get(udid) ?? 0) + 1)
  }
}
