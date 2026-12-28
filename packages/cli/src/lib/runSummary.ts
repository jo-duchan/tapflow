import { outcomeOf, withoutRelayAddress, type AttemptedFlow } from '@tapflowio/flow-runner'

/** One flow of the run, as far as the run got with it. */
export interface SummaryFlow {
  name: string
  result?: AttemptedFlow
  /** Why it was skipped. */
  skipped?: string
}

export interface RunSummary {
  flows: SummaryFlow[]
  runId: string | null
  /** The run's page, when the run may show its address. */
  runUrl: string | null
  /** What stopped the run, when something did. */
  error?: string
  /** Left out of every text a flow or an error brings: anyone can read a public repository's summary. */
  relayUrl: string
}

/** Enough to tell failures apart; the whole message is in the log. A job summary holds 1 MiB. */
const MAX_REASON = 300

/** `--summary`'s Markdown: what the run came to, one row a flow, failures first. */
export function runSummary(run: RunSummary): string {
  const text = (s: string) => escape(clip(withoutRelayAddress(s, run.relayUrl)))
  const rows = run.flows.map((f) => ({ ...rowOf(f), name: f.name })).sort((a, b) => a.rank - b.rank)
  const count = (...labels: Outcome[]) => rows.filter((r) => labels.includes(r.outcome)).length
  const extra = ([['flaky', 'flaky'], ['skipped', 'skipped'], ['not-run', 'not run']] as const)
    .flatMap(([outcome, word]) => (count(outcome) > 0 ? [`, ${count(outcome)} ${word}`] : [])).join('')
  return [
    `### tapflow: ${count('passed', 'flaky')}/${rows.length - count('skipped')} flows passed${extra}`,
    ...(run.error !== undefined ? [text(run.error)] : []),
    ...(rows.length > 0
      ? [[
          '| Flow | Result | Time | Reason |', '|---|---|---|---|',
          ...rows.map((r) => `| ${text(r.name)} | ${r.label} | ${r.ms === undefined ? '' : `${(r.ms / 1000).toFixed(1)}s`} | ${text(r.reason ?? '')} |`),
        ].join('\n')]
      : []),
    ...(run.runUrl !== null ? [`[Open this run in tapflow](${run.runUrl})`] : run.runId !== null ? [`Recorded as run \`${run.runId}\``] : []),
  ].join('\n\n') + '\n\n'
}

type Outcome = 'failed' | 'flaky' | 'not-run' | 'passed' | 'skipped'

function rowOf(flow: SummaryFlow): { outcome: Outcome; rank: number; label: string; ms?: number; reason?: string } {
  if (flow.skipped !== undefined) return { outcome: 'skipped', rank: 4, label: 'Skipped', reason: flow.skipped }
  if (!flow.result) return { outcome: 'not-run', rank: 2, label: 'Not run' }
  // Every attempt: what the job waited for.
  const ms = [flow.result, ...(flow.result.retries ?? [])].reduce((sum, a) => sum + a.durationMs, 0)
  const outcome = outcomeOf(flow.result)
  if (outcome === 'passed') return { outcome, rank: 3, label: '✅ Passed', ms }
  // The first attempt's failure, as the record and the JUnit report give it.
  const reason = flow.result.failureMessage
  if (outcome === 'flaky') return { outcome, rank: 1, label: '⚠️ Flaky', ms, reason }
  return { outcome, rank: 0, label: flow.result.failureKind === 'environment' ? '❌ Failed (environment)' : '❌ Failed', ms, reason }
}

function clip(text: string): string {
  const line = text.replace(/\s+/g, ' ').trim()
  const chars = [...line]
  return chars.length > MAX_REASON ? `${chars.slice(0, MAX_REASON).join('')}…` : line
}

/** Shown as it is: a flow's name and an app's text can hold a pipe, a tag or a link. */
function escape(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/[\\`*_[\]|~#!]/g, '\\$&')
}
