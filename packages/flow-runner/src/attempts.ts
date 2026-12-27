import type { FlowResult } from './engine.js'

/**
 * A flow with the attempts made after its first one failed (`flow run --retries`, #1212). **The fields are the first
 * attempt's**, whatever the retries did: a person fixing a flake needs the attempt that failed. How the flow ended is
 * `outcomeOf`, never `status`.
 */
export interface AttemptedFlow extends FlowResult {
  retries?: FlowResult[]
}

/** `flaky`: it failed, then passed when run again. Counted as passed, and never shown as only that. */
export function outcomeOf(flow: AttemptedFlow): 'passed' | 'flaky' | 'failed' {
  if (flow.status === 'passed') return 'passed'
  return flow.retries?.at(-1)?.status === 'passed' ? 'flaky' : 'failed'
}
