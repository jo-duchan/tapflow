import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { toast } from 'sonner'
import { Link, useParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { Eye, ExternalLink } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { TechLabel } from '@/components/ui/tech-label'
import { useBreadcrumb } from '@/hooks/useBreadcrumb'
import { getRun, queryKeys, runScreenshotUrl } from '@/lib/queries'
import {
  SKIP_REASON_LABEL, UNREPORTED_FLOW_LABEL, failureBadge, formatAgo, formatStepTime, runBuildLabel,
  pollWhileRunning, runDuration, runFlakyText, runSourceLabel, shortCommit,
} from '@/lib/runs'
import type { RunDetail as Run, RunDevice, RunFlow, RunStep, ScreenshotNote, ServiceTier } from '@/lib/types'
import { RunVideo } from '@/components/runs/RunVideo'
import { TraceStep, type TraceState } from '@/components/TraceStep'
import { anchorsToYaml, describeAnchor, describeLoad, type AnchorFailure, type EffectAnchor, type StepExpect } from '@tapflowio/flow-runner/browser'

/**
 * One run: what each flow did, why it failed, and — while it is running — a link to watch it. The watch link is
 * the session the runner holds **now**, from the relay; a stored one would open whoever took the device next.
 */
export function RunDetail() {
  const { runId = '' } = useParams()
  const runQuery = useQuery({
    queryKey: queryKeys.run(runId),
    queryFn: ({ signal }) => getRun(runId, signal),
    refetchInterval: (query) => pollWhileRunning(query.state.data ? [query.state.data.status] : undefined),
  })
  const run = runQuery.data

  // The label, not the run: a run in progress is a new object on every poll, and the crumb would be torn down and
  // set again each time for the same words.
  const crumb = run ? runBuildLabel(run.build) : 'Run'
  const { setNode: setBreadcrumb } = useBreadcrumb()
  useEffect(() => {
    setBreadcrumb(
      <span className="flex items-center gap-1.5 text-sm">
        <Link to="/automation/runs" className="text-muted-foreground hover:text-foreground">Flow Runs</Link>
        <span className="text-muted-foreground">/</span>
        <span className="font-medium">{crumb}</span>
      </span>,
    )
    return () => setBreadcrumb(null)
  }, [setBreadcrumb, crumb])

  return (
    <div className="flex flex-col gap-5 p-6">
      {run ? <RunBody run={run} />
        : run === null ? <p className="text-sm text-muted-foreground">This run is gone. A run is deleted with its build, or after 7 days when it has none.</p>
        : runQuery.isError ? (
          <p className="text-sm text-muted-foreground">
            Couldn&apos;t load this run.
            <Button variant="outline" size="sm" className="ml-3" onClick={() => void runQuery.refetch()}>Try again</Button>
          </p>
        )
        : <p className="text-sm text-muted-foreground">Loading…</p>}
    </div>
  )
}

function RunBody({ run }: { run: Run }) {
  const outcome = runFlakyText(run, run.flows)
  const badge = failureBadge(run.status, run.failureKind)
  // A run on several devices says each one's reset and watch link in a list of its own, as a CI page lists its jobs;
  // one device keeps them in the header, where a run has always said them.
  const devices = run.deviceReset?.devices ?? []
  const several = devices.length > 1
  return (
    <>
      {/* Grouped by what each part answers: which run and how it ended, where it came from, why, what to do. */}
      <div className="flex flex-col gap-4">
        <div className="flex flex-col gap-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-xl font-semibold tracking-tight">{runBuildLabel(run.build)}</h1>
            <Badge tone={badge.tone} className="text-xs">{badge.label}</Badge>
          </div>
          <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground">
            <span>{runSourceLabel(run)}</span>
            {run.ci?.commit && <TechLabel>{shortCommit(run.ci.commit)}</TechLabel>}
            {/* A flow failing under slim for want of a service is not the app's regression: say what it ran on. */}
            {run.serviceTier && <span>Services <TechLabel>{serviceTierLabel(run.serviceTier)}</TechLabel></span>}
            {/* A run on a device that kept an earlier run's state is not the run it claims to be. */}
            {/* A run that never reached a device has nothing to say about it. */}
            {!several && run.deviceReset?.booted && <span>Device <TechLabel>{deviceResetLabel(run.deviceReset)}</TechLabel></span>}
            <span>Started {formatAgo(run.createdAt)}</span>
            <span>{run.finishedAt ? 'Took' : 'Running for'} <TechLabel>{runDuration(run)}</TechLabel></span>
            {run.exitCode !== null && <span>Exit code <TechLabel>{run.exitCode}</TechLabel></span>}
          </p>
        </div>
        {/* Announced: on a running run this is where the outcome appears when the poll brings it. */}
        <p role="status" className="text-sm">{outcome ?? (run.status === 'running' ? 'Running. This page follows the run.' : '')}</p>
        <div className="flex flex-wrap gap-2">
          {!several && run.watchSessionId && (
            <Button asChild size="sm">
              <Link to={`/automation/sessions/${encodeURIComponent(run.watchSessionId)}`}>
                <Eye className="mr-1.5 h-3.5 w-3.5" aria-hidden />Watch the device
              </Link>
            </Button>
          )}
          {run.ci?.jobUrl && (
            <Button asChild size="sm" variant="outline">
              <a href={run.ci.jobUrl} target="_blank" rel="noreferrer noopener">
                Open the CI run<ExternalLink className="ml-1.5 h-3.5 w-3.5" aria-hidden />
              </a>
            </Button>
          )}
          {run.build && (
            <Button asChild size="sm" variant="outline">
              <Link to={`/automation/runs?source=all&build=${run.build.id}`}>Other runs of this build</Link>
            </Button>
          )}
        </div>
      </div>

      {several && <RunDevices run={run} devices={devices} />}

      <ol className="flex flex-col gap-3" aria-label="Flows">
        {run.flows.map((flow) => <FlowItem key={flow.idx} runId={run.id} flow={flow} />)}
      </ol>
    </>
  )
}

/** Each device of a parallel run: what was reset on it, the flow it is on now, and a link to watch it while it runs. */
function RunDevices({ run, devices }: { run: Run; devices: RunDevice[] }) {
  const watchable = new Set(run.watchSessionIds ?? [])
  return (
    <ul className="flex flex-col divide-y rounded-md border bg-card" aria-label="Devices">
      {devices.map((d, i) => {
        // Numbered when the runner named nothing, so two such devices are not two links read as the same "Watch Device".
        const name = d.deviceName ?? d.deviceId ?? `Device ${i + 1}`
        const on = run.flows.find((f) => f.status === 'running' && f.device?.sessionId === d.sessionId)
        return (
          <li key={d.sessionId} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5 text-sm">
            <span className="font-medium">{name}</span>
            <TechLabel className="text-muted-foreground">
              {deviceResetLabel({ requested: run.deviceReset?.requested ?? false, cold: d.cold, report: d.report })}
            </TechLabel>
            {on && <span className="text-muted-foreground">Running {on.name}</span>}
            {watchable.has(d.sessionId) && (
              <Button asChild size="sm" variant="outline" className="ml-auto h-7">
                <Link to={`/automation/sessions/${encodeURIComponent(d.sessionId)}`} aria-label={`Watch ${name}`}>
                  <Eye className="mr-1.5 h-3.5 w-3.5" aria-hidden />Watch
                </Link>
              </Button>
            )}
          </li>
        )
      })}
    </ul>
  )
}

type ReportedFlow = Extract<RunFlow, { status: 'passed' | 'failed' }>

function isReported(flow: RunFlow): flow is ReportedFlow {
  return flow.status === 'passed' || flow.status === 'failed'
}

function FlowItem({ runId, flow }: { runId: string; flow: RunFlow }) {
  const badge = isReported(flow) ? failureBadge(flow.status, flow.failureKind) : null
  return (
    // Each kind of content is its own group — what the flow is, why it failed, its steps, its screen, its video — with
    // more room between groups than inside one, so the card reads as those parts.
    <li className="flex flex-col gap-6 rounded-md border bg-card p-4">
      <div className="flex flex-col gap-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm font-medium">{flow.name}</span>
          {flow.status === 'skipped' ? (
            <Badge tone="backlog" className="text-xs">{SKIP_REASON_LABEL[flow.skipReason] ?? 'Skipped'}</Badge>
          ) : isReported(flow) ? (
            <>
              <Badge tone={flow.flaky ? 'warning' : badge?.tone} className="text-xs">{flow.flaky ? 'Flaky' : badge?.label}</Badge>
              <TechLabel className="text-muted-foreground">{formatStepTime(totalMs(flow))}</TechLabel>
              {flow.device?.name && <span className="text-xs text-muted-foreground">{flow.device.name}</span>}
            </>
          ) : (
            <Badge tone={flow.status === 'running' ? 'progress' : 'backlog'} className="text-xs">
              {flow.status === 'running' && flow.device?.name ? `Running on ${flow.device.name}` : UNREPORTED_FLOW_LABEL[flow.status]}
            </Badge>
          )}
        </div>
        {flow.file && <TechLabel className="block text-muted-foreground">{flow.file}</TechLabel>}
      </div>
      {flow.status === 'skipped' && flow.failureMessage && <p className="text-sm text-muted-foreground">{flow.failureMessage}</p>}
      {isReported(flow) && (flow.retries?.length
        ? <Attempts flow={flow} first={<><Evidence runId={runId} flow={flow} /><FlowVideo runId={runId} flow={flow} /></>} />
        : <Evidence runId={runId} flow={flow} />)}
      {/* The whole flow, passed or failed: the screenshot shows where it ended, the video how it got there. One place for
          a flow still running and a finished one, so a video being watched goes on when the flow ends. */}
      {!(isReported(flow) && flow.retries?.length) && <FlowVideo runId={runId} flow={flow} />}
    </li>
  )
}

/** Every attempt of it, as the JUnit report counts a flow's time. */
function totalMs(flow: ReportedFlow): number {
  return flow.durationMs + (flow.retries ?? []).reduce((sum, r) => sum + r.durationMs, 0)
}

/**
 * A flow run again after it failed (#1212): each attempt in order. All that was kept is the first one's, the failure to
 * look into, so its steps, screen and video are inside it and cannot read as the attempt that passed. A retry has its
 * result alone, closed, with what it failed on where it did.
 */
function Attempts({ flow, first }: { flow: ReportedFlow; first: ReactNode }) {
  const [toggled, setToggled] = useState<Record<number, boolean>>({})
  const id = useId()
  const rows = [
    { label: 'First attempt', status: 'failed' as const, durationMs: flow.durationMs, body: <div className="flex flex-col gap-4 text-foreground">{first}</div> },
    ...flow.retries!.map((r, i) => ({ label: `Retry ${i + 1}`, status: r.status, durationMs: r.durationMs, body: r.status === 'failed' ? retryFailure(r, flow) : null })),
  ]
  return (
    <ol className="flex flex-col gap-2 text-sm" aria-label={`Attempts of ${flow.name}`}>
      {rows.map((r, i) => {
        const open = toggled[i] ?? i === 0
        return (
          <li key={i}>
            <TraceStep
              state={r.status === 'passed' ? 'done' : 'failed'}
              label={<>{r.label}<span className="sr-only">, {r.status}</span></>}
              meta={formatStepTime(r.durationMs)}
              open={open} onToggle={() => setToggled((t) => ({ ...t, [i]: !open }))} contentId={`${id}-${i}`}
            >
              {r.body}
            </TraceStep>
          </li>
        )
      })}
    </ol>
  )
}

function retryFailure(r: NonNullable<ReportedFlow['retries']>[number], flow: ReportedFlow): ReactNode {
  if (!r.failureMessage && r.failureKind !== 'environment') return null
  const what = r.failureMessage && r.failureMessage === flow.failureMessage ? 'Same failure as the first attempt.' : r.failureMessage
  return <p className="text-foreground">{r.failureKind === 'environment' ? `Environment problem${what ? `: ${what}` : ''}` : what}</p>
}

/** What was kept of a flow's run, or of its first attempt: why it failed, its steps, its last screen. */
function Evidence({ runId, flow }: { runId: string; flow: ReportedFlow }) {
  const failed = flow.status === 'failed' || flow.flaky === true
  // The runner writes a flow's failure as its step's name and message, which the open step below says already.
  const said = flow.steps.some((s) => s.status === 'failed' && !s.anchorFailure && s.message !== undefined && flow.failureMessage === `${s.name}: ${s.message}`)
  return (
    <>
      {failed && flow.failureMessage && !said && <p className="text-sm text-destructive">{flow.failureMessage}</p>}
      {failed && flow.steps.length > 0 && <Steps flow={flow} />}
      <UncheckedTouches steps={flow.steps} />
      {/* A passed flow's last screen is the evidence that it passed — what the login landed on. */}
      {flow.hasScreenshot ? <LastScreen runId={runId} flow={flow} /> : <ScreenshotMissing note={flow.screenshotNote} />}
    </>
  )
}

function FlowVideo({ runId, flow }: { runId: string; flow: RunFlow }) {
  if (!flow.video) return null
  return <RunVideo runId={runId} idx={flow.idx} flowName={flow.name} summary={flow.video} running={!flow.video.ended} />
}

const STEP_STATE = { passed: 'done', failed: 'failed', skipped: 'skipped' } as const satisfies Record<RunStep['status'], TraceState>

/** A failed flow's steps, drawn as Flow Capture's Verify draws them. A step with something to say starts open. */
function Steps({ flow }: { flow: ReportedFlow }) {
  const [closed, setClosed] = useState<Record<number, boolean>>({})
  const id = useId()
  return (
    <ol className="flex flex-col gap-2 text-sm" aria-label={`Steps of ${flow.name}`}>
      {flow.steps.map((step) => {
        const says = Boolean(step.anchorFailure || step.message || step.load || step.suggestions?.length)
        return (
          <li key={step.index}>
            <TraceStep
              state={STEP_STATE[step.status]} wrap
              label={<>{step.name}<span className="sr-only">, {step.status}</span></>}
              // A step that never ran took no time.
              {...(step.status === 'skipped' ? {} : { meta: formatStepTime(step.durationMs) })}
              open={!closed[step.index]} onToggle={() => setClosed((c) => ({ ...c, [step.index]: !c[step.index] }))} contentId={`${id}-${step.index}`}
            >
              {says && (
                <div className="flex flex-col gap-1.5 text-foreground">
                  {step.anchorFailure
                    ? <AnchorFailureNote step={step} failure={step.anchorFailure} />
                    : step.message && <p>{step.message}</p>}
                  {step.load && <p className="text-muted-foreground">{describeLoad(step.load)}</p>}
                  {step.suggestions && step.suggestions.length > 0 && <StepSuggestions step={step} />}
                </div>
              )}
            </TraceStep>
          </li>
        )
      })}
    </ol>
  )
}

const SCREENSHOT_NOTE_TEXT: Record<ScreenshotNote, string> = {
  'too-large': 'Screenshot not kept: it was larger than the relay\'s 5 MB limit.',
  'not-image': 'Screenshot not kept: what the device sent was not an image.',
  'storage-full': 'Screenshot not kept: the relay\'s disk was full.',
  'not-taken': 'No screenshot: the device did not return one.',
}

/**
 * Where a flow's screenshot would be, the reason it is not (2026-11-22): the runner's warning reached only its terminal,
 * and the card showed nothing. Nothing when no reason is known — a run recorded without screenshots, or an older relay.
 */
function ScreenshotMissing({ note }: { note: ScreenshotNote | null | undefined }) {
  return note ? <p className="text-sm text-muted-foreground">{SCREENSHOT_NOTE_TEXT[note]}</p> : null
}

/**
 * Touches the device could not judge (#1125), for a flow that passed as well as one that failed: such a step touched its
 * element's centre, which is how a covered row once passed as tapped, so a green flow says it has them.
 */
function UncheckedTouches({ steps }: { steps: RunStep[] }) {
  const unchecked = steps.filter((s) => s.reach === 'unchecked')
  if (unchecked.length === 0) return null
  const why = [...new Set(unchecked.map((s) => s.reachNote).filter((n): n is string => !!n))]
  return (
    <p className="text-sm text-muted-foreground">
      {unchecked.length === 1 ? `1 touch was` : `${unchecked.length} touches were`} not checked to land on {unchecked.length === 1 ? 'its element' : 'their elements'} and
      went to the centre, which something on screen may cover ({unchecked.map((s) => s.name).join(', ')}){why.length > 0 ? `: ${why.join('; ')}` : ''}.
    </p>
  )
}

/**
 * A failed `tapOn`'s lines to try instead (B2), from the screen it failed on. Fields rather than text, so a keyboard
 * user can select one where there is no clipboard (a plain-HTTP page).
 */
function StepSuggestions({ step }: { step: RunStep }) {
  return (
    <span className="flex flex-col gap-1">
      <span className="text-muted-foreground">Try instead, from the screen it failed on:</span>
      {step.suggestions!.map((s, i) => <SuggestionLine key={s.yaml} yaml={s.yaml} n={i + 1} stepName={step.name} />)}
    </span>
  )
}

/** "A", "A and B", "A, B and C", each name in bold. */
function anchorNames(anchors: EffectAnchor[]) {
  return anchors.map((a, i) => (
    <span key={i}>
      {i === 0 ? '' : i === anchors.length - 1 ? ' and ' : ', '}
      <b className="font-medium">{describeAnchor(a)}</b>
    </span>
  ))
}

/** One block of lines a person removes from the flow: under which key of the step (none for the step itself), and the
 *  key removed whole when the block is one. */
interface AnchorRemoval { at?: string; yaml: string; whole?: 'expect' | 'appear' | 'gone' }

/**
 * What to remove for the anchors that failed, in the lines `flowToYaml` writes. An anchor list left empty does not load
 * (`parseFlow`), so a side whose anchors all failed is removed whole, and the whole `expect` when nothing is left in it.
 */
function anchorRemovals(missing: StepExpect, expect: StepExpect): AnchorRemoval[] {
  const sides = (['appear', 'gone'] as const).filter((side) => (missing[side]?.length ?? 0) > 0)
  const emptied = (side: 'appear' | 'gone') => missing[side]!.length >= (expect[side]?.length ?? 0)
  const kept = (['appear', 'gone'] as const).filter((side) => (expect[side]?.length ?? 0) > 0 && !(sides.includes(side) && emptied(side)))
  if (kept.length === 0) {
    return [{ yaml: anchorsToYaml({ expect }), whole: 'expect' }]
  }
  return sides.map((side) => emptied(side)
    ? { at: 'expect', yaml: anchorsToYaml({ [side]: expect[side]! }), whole: side }
    : { at: `expect.${side}`, yaml: anchorsToYaml(missing[side]!) })
}

/**
 * A step that failed on its `expect` (#1148): which anchors and why, then what to do. That the app changed comes first:
 * removing an anchor a regression broke would hide it. A touch not checked to land may simply have missed, so it gets
 * no removal. A screen that already looked that way points at how the flow starts, since no anchor is wrong there.
 */
function AnchorFailureNote({ step, failure }: { step: RunStep; failure: AnchorFailure }) {
  if (failure.reason === 'already') {
    const { appear = [], gone = [] } = failure.expect
    return (
      <span className="flex flex-col gap-1.5">
        <span className="block text-foreground">
          Before this touch the screen already
          {appear.length > 0 && <> showed {anchorNames(appear)}</>}
          {appear.length > 0 && gone.length > 0 && ' and'}
          {gone.length > 0 && <> no longer showed {anchorNames(gone)}</>}
          , so the run cannot tell the touch did anything.
        </span>
        <span className="block text-muted-foreground">
          The run likely started from another screen than the flow was made on. Check how the flow starts, such
          as <code className="font-mono">clearState</code> before <code className="font-mono">launchApp</code>, or the steps before this one.
        </span>
      </span>
    )
  }
  const { appear = [], gone = [] } = failure.missing
  const count = appear.length + gone.length
  const doing = gone.length === 0 ? 'bring' : appear.length === 0 ? 'remove' : 'do'
  const what = doing === 'do' ? 'this' : count === 1 ? 'it' : 'them'
  const removals = anchorRemovals(failure.missing, failure.expect)
  // A check holding a number can keep checking the touch with its numbers ignored (#1148 B1) — a count kept on a server
  // differs every run. Offered before removing, which loses the check. Not on a gone check: "Cart 2" going leaves
  // "Cart 3", which has its shape.
  const numbered = appear.filter((a) => !a.ignoreNumbers && a.text !== undefined && /\d/.test(a.text))
  const loose = numbered.length > 0 ? anchorsToYaml(numbered.map((a) => ({ ...a, ignoreNumbers: true as const }))) : null
  return (
    <span className="flex flex-col gap-1.5">
      <span className="block text-foreground">
        {appear.length > 0 && <>{anchorNames(appear)} did not appear after this touch.</>}
        {appear.length > 0 && gone.length > 0 && ' '}
        {gone.length > 0 && <>{anchorNames(gone)} {gone.length === 1 ? 'was' : 'were'} still on screen after this touch.</>}
      </span>
      <span className="block text-muted-foreground">
        If this touch should still {doing === 'bring' ? `bring ${what} up` : `${doing} ${what}`}, the app changed: compare with the screen below.
      </span>
      {step.reach === 'unchecked'
        ? <span className="block text-muted-foreground">This touch was not checked to land on its element, so it may have missed: check the screen below before removing anything.</span>
        : <>
        {loose && (
          <span className="flex flex-col gap-1.5">
            <span className="block text-muted-foreground">
              If only {numbered.length === 1 ? 'its number differs' : 'their numbers differ'} from run to run, such as a count kept on a server,
              keep {numbered.length === 1 ? 'the check' : 'the checks'} and ignore the numbers: replace {numbered.length === 1 ? 'it' : 'them'} in this
              step's <code className="font-mono">expect.appear</code> with:
            </span>
            <AnchorLines yaml={loose} label={`Lines that ignore numbers for ${step.name}`} />
          </span>
        )}
        {removals.map((r, i) => (
          <span key={r.yaml} className="flex flex-col gap-1.5">
            <span className="block text-muted-foreground">
              {i === 0 ? 'If ' : 'And if '}{count === 1 ? `it changes${loose ? ' entirely' : ''} by itself` : `they change${loose ? ' entirely' : ''} by themselves`}, such as a status, remove {what === 'this' ? 'them' : what} from this step{r.at && <>'s <code className="font-mono">{r.at}</code></>} in the flow file:
            </span>
            <AnchorLines yaml={r.yaml} label={`Lines to remove${removals.length > 1 ? ` (${i + 1})` : ''} for ${step.name}`} />
            {r.whole && (
              <span className="block text-muted-foreground">
                Nothing else is left {r.whole === 'expect' ? 'in this step\'s expect' : <>under <code className="font-mono">{r.whole}</code></>}, so
                remove the whole <code className="font-mono">{r.whole}</code>: an empty list does not load.
              </span>
            )}
          </span>
        ))}
        </>}
    </span>
  )
}

/** Lines to remove, in a field (selectable where there is no clipboard) with a copy button, like a suggested line. */
function AnchorLines({ yaml, label }: { yaml: string; label: string }) {
  const field = useRef<HTMLTextAreaElement>(null)
  return (
    <span className="flex items-start gap-2">
      <Textarea
        ref={field} readOnly value={yaml} aria-label={label} rows={yaml.split('\n').length}
        onFocus={(e) => e.currentTarget.select()} className="min-h-0 min-w-0 resize-none px-2 py-1.5 font-mono text-xs md:text-xs"
      />
      <Button
        type="button" size="sm" variant="outline" className="h-7" aria-label={`Copy ${label[0]!.toLowerCase()}${label.slice(1)}`}
        onClick={() => {
          void (navigator.clipboard ? navigator.clipboard.writeText(yaml) : Promise.reject(new Error('no clipboard')))
            .then(() => toast.success('Copied'))
            .catch(() => { toast.error('Could not copy — select the lines and copy them by hand'); field.current?.focus() })
        }}
      >
        Copy
      </Button>
    </span>
  )
}

function SuggestionLine({ yaml, n, stepName }: { yaml: string; n: number; stepName: string }) {
  const field = useRef<HTMLInputElement>(null)
  return (
    <span className="flex items-center gap-2">
      <Input
        ref={field} readOnly value={yaml} aria-label={`Suggested line ${n} for ${stepName}`}
        onFocus={(e) => e.currentTarget.select()} className="h-7 min-w-0 font-mono"
      />
      <Button
        type="button" size="sm" variant="outline" className="h-7" aria-label={`Copy suggested line ${n}`}
        onClick={() => {
          // Absent on a plain-HTTP page; unchecked, the click throws before .catch is attached.
          void (navigator.clipboard ? navigator.clipboard.writeText(yaml) : Promise.reject(new Error('no clipboard')))
            .then(() => toast.success('Copied'))
            .catch(() => { toast.error('Could not copy — select the line and copy it by hand'); field.current?.focus() })
        }}
      >
        Copy
      </Button>
    </span>
  )
}

function LastScreen({ runId, flow }: { runId: string; flow: ReportedFlow }) {
  const url = runScreenshotUrl(runId, flow.idx)
  return (
    <a href={url} target="_blank" rel="noreferrer" className="block w-fit">
      <img
        src={url}
        alt={flow.status === 'failed' || flow.flaky ? `The screen when ${flow.name} failed` : `The screen ${flow.name} ended on`}
        loading="lazy"
        className={`${flow.status === 'failed' ? 'max-h-96' : 'max-h-64'} rounded-md border`}
      />
    </a>
  )
}

/** `reset`, `reset except location`, `reset failed: keychain`, `nothing reset`, `reset not confirmed` or `not reset`, then `, already running`
 *  for a device the run found up. */
function deviceResetLabel(reset: Pick<NonNullable<Run['deviceReset']>, 'requested' | 'cold' | 'report'>): string {
  const failed = reset.report?.failed ?? []
  const state = !reset.requested ? 'not reset'
    : !reset.report ? 'reset not confirmed'
    : reset.report.done.length === 0 ? (failed.length > 0 ? `reset failed: ${failed.join(', ')}` : 'nothing reset')
    : failed.length > 0 ? `reset except ${failed.join(', ')}` : 'reset'
  return reset.cold === false ? `${state}, already running` : state
}

/** `slim`, or `slim, keeping push, photos`. */
function serviceTierLabel(tier: ServiceTier): string {
  return tier.keep.length > 0 ? `${tier.name}, keeping ${tier.keep.join(', ')}` : tier.name
}
