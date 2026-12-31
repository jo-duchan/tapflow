import type { AppClearStateDone, AppClearStateError, AppClearStateReplyBody } from '@tapflowio/protocol'
import type { CaptureRunners } from './CaptureRunners.js'
import type { SessionBoots } from './SessionBoots.js'
import type { SimctlWrapper } from './SimctlWrapper.js'

// A data clear's whole preparation, the capture changes it waits behind included: past it, the clear is refused rather
// than run after its client gave up at 30 s and maybe started a run the late clear would wipe (CodeRabbit, #1425).
const CLEAR_PREP_BUDGET_MS = 25_000

export interface ClearTarget {
  deviceId: string
  boots: Pick<SessionBoots, 'staleAfterRestartOrQuit'>
}

export interface AppDataClearDeps {
  simctl: Pick<SimctlWrapper, 'clearAppData'>
  captures: Pick<CaptureRunners, 'reinstallWaits' | 'freshRunner'>
  /** How long a tree runner left from a capture is waited for. */
  runnerWaitMs: number
  /** `CLEAR_PREP_BUDGET_MS` when not given. */
  budgetMs?: number
  send(reply: AppClearStateDone | AppClearStateError): void
}

/** Clearing an app's data (`app:clear-state`), after a wait of at most `runnerWaitMs` for the tree runner of an ended
 *  capture to be replaced. It keeps nothing between clears. */
export class AppDataClear {
  constructor(private readonly deps: AppDataClearDeps) {}

  clear(device: ClearTarget | undefined, { bundleId, sessionId, requestId }: { bundleId?: string; sessionId: string; requestId: string }): void {
    const respond = (body: AppClearStateReplyBody) => this.deps.send({ ...body, sessionId, requestId })
    if (!device || !bundleId) {
      respond({ type: 'app:clear-state-error', message: !device ? 'No booted device' : 'bundleId missing' })
      return
    }
    const clear = () => this.deps.simctl.clearAppData(device.deviceId, bundleId)
    ;(this.deps.captures.reinstallWaits(device.deviceId) ? this.afterRunner(device, clear) : clear())
      .then(() => respond({ type: 'app:clear-state-done' }))
      .catch((e: unknown) => {
        const message = e instanceof Error ? e.message : String(e)
        respond({ type: 'app:clear-state-error', message })
      })
  }

  /** A data clear behind `CaptureRunners.freshRunner`, inside a budget its clients still wait for: past it, refused,
   *  not run late. */
  private async afterRunner(device: ClearTarget, clear: () => Promise<void>): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | undefined
    const late = new Promise<'late'>((r) => { timer = setTimeout(() => r('late'), this.deps.budgetMs ?? CLEAR_PREP_BUDGET_MS) })
    const fresh = await Promise.race([this.deps.captures.freshRunner(device.deviceId, device.boots.staleAfterRestartOrQuit(), this.deps.runnerWaitMs), late])
    clearTimeout(timer)
    if (fresh === 'late') throw new Error('The device took too long to finish its capture change; the data was not cleared')
    if (!fresh) throw new Error('The device was shut down or booted again while the clear waited')
    await clear()
  }
}
