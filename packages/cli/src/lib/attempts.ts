import type { AttemptedFlow, FlowResult } from '@tapflowio/flow-runner'

/** Whether running a flow again could say something new: it failed on the app, on a device still fit to run it. */
function worthRetrying(last: FlowResult): boolean {
  return last.status === 'failed' && last.failureKind !== 'environment' && last.networkNotRestored === undefined
}

export interface AttemptDeps {
  /** One replay; `retry` is 0 for the first. */
  run: (retry: number) => Promise<FlowResult>
  retries: number
  cancelled: () => boolean
  /** The first attempt ended: said before any retry starts, since it is the one whose evidence is kept. */
  onFirst: (first: AttemptedFlow) => void
  onRetryStart: (retry: number) => void
  onRetryEnd: (result: FlowResult) => void
  /** The flow is settled. Also when a retry or `onFirst` threw: a failure already seen is not lost to it. */
  onSettled: (flow: AttemptedFlow) => void
}

/**
 * Runs a flow, and again while it fails on the app, up to `retries` times. Answers the last attempt, which is what the
 * device is judged by (the flow's own result is the first failure's), or `undefined` when the run was cancelled: the
 * signal handler then reports what `onFirst` was given.
 */
export async function runAttempts(deps: AttemptDeps): Promise<FlowResult | undefined> {
  const first: AttemptedFlow = { ...await deps.run(0) }
  if (deps.cancelled()) return undefined
  let last: FlowResult = first
  // Inside: writing the failure's screenshot can throw, and the failure must still be settled.
  try {
    deps.onFirst(first)
    for (let n = 1; n <= deps.retries && worthRetrying(last); n++) {
      deps.onRetryStart(n)
      const again = await deps.run(n)
      // The cancel failed it, not the app.
      if (deps.cancelled()) return undefined
      first.retries = [...(first.retries ?? []), again]
      last = again
      deps.onRetryEnd(again)
    }
  } finally {
    if (!deps.cancelled()) deps.onSettled(first)
  }
  return last
}
