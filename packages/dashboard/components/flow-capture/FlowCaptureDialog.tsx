import { useEffect, useReducer, useRef, useState, type MutableRefObject, type RefObject } from 'react'
import { useQuery } from '@tanstack/react-query'
import { isSecretName, type CapturedStep, type RawStep, type StepExpect } from '@tapflowio/flow-runner/browser'
import type { CaptureSnapshot } from '@tapflowio/protocol/capture'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Stepper } from '@/components/ui/stepper'
import { getBuild, queryKeys } from '@/lib/queries'
import { useFocusAfterSwap } from '@/hooks/useFocusAfterSwap'
import { DashboardSessionChannel } from '@/lib/flowCapture/channel'
import { copy } from '@/lib/flowCapture/copy'
import { editedCapture, exportedFlow, flowOf, numberOffers, secretRename } from '@/lib/flowCapture/flow'
import { canGoTo, initialState, reachedStep, matchEnded, reduce, stepIndex, withAsked, type CaptureState } from '@/lib/flowCapture/machine'
import { DialogRun, endReplay, keyboardOf, loadSnapshot, matchRange, networkOf, PauseLease, stepsOf, verifyFlow } from '@/lib/flowCapture/runner'
import { compareWithRecording, recordedAlike, tapDidNothing } from '@/lib/flowCapture/screenCompare'
import { Remembered } from '@/lib/flowCapture/remembered'
import type { CaptureTap } from '@/lib/flowCapture/tap'
import { mirrorMark, touchOfMark, type StepMark } from '@/lib/flowCapture/marks'
import type { MachineTouch } from '@/lib/touchMarks'
import { EditScreen, ExportScreen, MatchScreen, RangeScreen, VerifyScreen } from './screens'

/**
 * Flow Capture's dialog (#1125): the steps a person took on this device, replayed and matched, edited, verified, and
 * handed back as a flow file. Opened by state from the toolbar's Capture flow button, which is also where focus goes
 * back. Its own chunk — it brings flow-runner's engine.
 */
/** What the dialog opens on the viewer's socket and the relay: made by an effect and ended by its cleanup. */
interface DialogSession {
  channel: DashboardSessionChannel
  lease: PauseLease
  run: DialogRun
}

function openSession(tap: CaptureTap): DialogSession {
  return { channel: new DashboardSessionChannel(tap), lease: new PauseLease(tap), run: new DialogRun() }
}

/** Stop the run, give the relay back its recording if this session asked for the pause, and free what it made. */
function endSession({ channel, lease, run }: DialogSession): void {
  run.abort()
  endReplay(channel.sessionId, channel, lease)
  run.release()
}

export default function FlowCaptureDialog({ tap, returnFocusRef, onClose }: {
  tap: CaptureTap
  returnFocusRef: MutableRefObject<HTMLButtonElement | null>
  onClose: () => void
}) {
  const [openedAt] = useState(() => Date.now())
  const [busy, setBusy] = useState(false)

  const build = useQuery({ queryKey: queryKeys.build(tap.buildId), queryFn: () => getBuild(tap.buildId) })
  // Read when the dialog opens, which a person asked for by opening it; each opening takes a new copy.
  const snapshot = useQuery({
    queryKey: queryKeys.captureSnapshot(tap.sessionId, openedAt),
    queryFn: () => loadSnapshot(tap),
    staleTime: Infinity, gcTime: 0, refetchOnWindowFocus: false,
  })

  // Made in the effect and ended in its cleanup, so they pair. Built during render instead, StrictMode's mount-time
  // cleanup ended a session the dialog went on using, and the channel subscribed to the viewer from render. Every way
  // out goes through the cleanup: Escape, the ✕, Cancel and Done close the dialog, and the viewer unmounts it, as it
  // does when the session ends under it (review of #1125: left, the lease renewed the pause from this tab). The copy
  // of the steps is the opening's, not this component's: the viewer drops it.
  const session = useRef<DialogSession | null>(null)
  useEffect(() => {
    const opened = openSession(tap)
    session.current = opened
    return () => {
      endSession(opened)
      if (session.current === opened) session.current = null
    }
  }, [tap])

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogContent
        size="xl"
        // One height for every step, so moving between them does not resize the dialog; each step scrolls inside it and
        // keeps its buttons in view. Capped, so a tall screen does not make it a column. `--picture-max` is what is left
        // for a device picture once the title, the stepper and the buttons are drawn (16rem, measured at this size).
        className="h-[min(calc(100dvh-4rem),56rem)] max-h-[min(calc(100dvh-4rem),56rem)] grid-rows-[auto_minmax(0,1fr)] overflow-hidden [--picture-max:calc(min(100dvh-4rem,56rem)-16rem)]"
        // A click beside a running replay would end it by accident; Escape and Stop still do, on purpose.
        onInteractOutside={(e) => { if (busy) e.preventDefault() }}
        // Escape closes the innermost thing open: Edit's offer of an element (`data-escape-local`) before the dialog.
        // Radix hears it first, on the document, so the offer's own handler alone would close everything.
        onEscapeKeyDown={(e) => { if ((e.target as Element | null)?.closest?.('[data-escape-local]')) e.preventDefault() }}
        onCloseAutoFocus={(e) => { e.preventDefault(); returnFocusRef.current?.focus() }}
      >
        <DialogHeader>
          <DialogTitle>{copy.title}</DialogTitle>
          <DialogDescription className="sr-only">{copy.description}</DialogDescription>
        </DialogHeader>
        {snapshot.isPending ? (
          <p role="status" className="text-sm text-muted-foreground">{copy.loading}</p>
        ) : snapshot.isError ? (
          <p role="status" className="text-sm">{snapshot.error.message}</p>
        // No steps at all (a capture of the frame only, before any input) is nothing captured too: the strip had no step
        // to put its handles on.
        ) : snapshot.data === null || stepsOf(snapshot.data).steps.length === 0 ? (
          <p role="status" className="text-sm">{copy.nothingCaptured}</p>
        ) : (
          <CaptureSession
            tap={tap} session={session} snapshot={snapshot.data}
            bundleId={build.data?.bundle_id ?? null} setBusy={setBusy} close={onClose}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}

/** The picture of the screen `step` began on, read from the snapshot the dialog took (1b-3b); `null` when there is none. */
function thumbnailUrl(sessionId: string, snapshot: CaptureSnapshot, step: RawStep): string | null {
  const key = step.thumbnailKey
  if (!key || !snapshot.thumbnails?.includes(key)) return null
  return `/api/v1/sessions/${sessionId}/capture/snapshot/thumbnails/${encodeURIComponent(key)}`
}

/** Why `step` has no picture: the relay's reason, else a plain "none kept". Nothing from a relay that keeps none. */
function noPictureWhy(snapshot: CaptureSnapshot, step: RawStep): string | null {
  if (!snapshot.thumbnails) return null
  const key = step.thumbnailKey
  if (key && snapshot.thumbnails.includes(key)) return null
  const refused = key ? snapshot.thumbnailRefusals?.[key] : undefined
  return refused ? copy.noPicture[refused] : copy.noPicture.none
}

/** What the file will check after each step, once Verify has a result (#1148): Export's flow, by the run's steps. */
function verifiedChecks(state: CaptureState, appId: string | null): Array<StepExpect | undefined> | undefined {
  if (!state.verify?.result) return undefined
  return exportedFlow(state, appId)?.steps.map((s) => ('expect' in s ? s.expect : undefined))
}

function initFrom(snapshot: CaptureSnapshot): CaptureState {
  const { steps, range } = stepsOf(snapshot)
  return reduce(initialState, { type: 'loaded', steps, range, name: '' })
}

function CaptureSession({ tap, session, snapshot, bundleId, setBusy, close }: {
  tap: CaptureTap
  /** Read in handlers only: it is set by the dialog's effect, after the first render. */
  session: RefObject<DialogSession | null>
  snapshot: CaptureSnapshot
  bundleId: string | null
  setBusy: (busy: boolean) => void
  close: () => void
}) {
  const [state, dispatch] = useReducer(reduce, snapshot, initFrom)
  // What Continue anyway accepted, for every Match of this capture (R6).
  const [remembered] = useState(() => new Remembered(recordedAlike))
  const fallback = useRef<HTMLButtonElement>(null)
  // A stop at a step that looked different is a view of its own: its buttons replace Stop, and the focus on Stop with them.
  const swapFocus = useFocusAfterSwap<HTMLDivElement>(state.phase === 'matching' && state.diverged ? 'diverged' : state.phase === 'matching' && state.review ? 'review' : state.phase, fallback)
  // Where the replay is touching, drawn over the device on Match and Verify; each run starts with none.
  const [touch, setTouch] = useState<MachineTouch | null>(null)
  const markId = useRef(0)
  // The mirror copies the video frame: a mark in the screen's points is carried into it, or left out (`mirrorMark`).
  const onTouch = (touched: StepMark) => {
    const mark = mirrorMark(touched, tap.chrome())
    if (!mark) return
    // The id is taken here, not in the updater, which React may run twice.
    const id = ++markId.current
    setTouch(touchOfMark(id, mark, performance.now()))
  }

  // The keyboard language the range was recorded in, which both replays start from (#1135).
  const keyboard = keyboardOf(snapshot, state.steps, state.range)
  // Where the person had the device's network as they opened the dialog: every replay leaves it there.
  const network = networkOf(snapshot)

  // Match's end: to Edit, unless some taps the app did not respond to wait for the person's review there (P2c).
  const finishMatch = (matched: CapturedStep[]) => dispatch(matchEnded(state.steps, matched, state.putBack))
  const continueToEdit = () => dispatch({ type: 'review-continued' })

  // From `from`, not the render's `state`, when a change dispatched just now has not rendered yet (Put back, #1170).
  const startMatch = (from: CaptureState = state) => {
    const opened = session.current
    if (!opened) return
    const { channel, lease, run } = opened
    const signal = run.begin()
    remembered.begin(from.range.start)
    dispatch({ type: 'match-started', total: from.range.end - from.range.start })
    setTouch(null)
    setBusy(true)
    matchRange(tap, channel, lease, withAsked(from), from.range, bundleId, {
      signal,
      onTouch,
      putBack: new Set(Object.keys(from.putBack).map(Number)),
      onReset: (report) => dispatch({ type: 'device-reset', report }),
      onNetworkLeft: (why) => dispatch({ type: 'network-left', why }),
      onStep: (step, screenshot, inserted) => {
        if (screenshot) run.keep(screenshot)
        dispatch({ type: 'step-matched', step, ...(screenshot ? { screenshot } : {}), ...(inserted ? { inserted } : {}) })
      },
      compare: (step, masks) => {
        const recorded = thumbnailUrl(tap.sessionId, snapshot, step)
        return recorded ? compareWithRecording(recorded, tap.surface(), masks, signal) : Promise.resolve(null)
      },
      onObserved: (index, observed) => { if (run.isCurrent(signal)) dispatch({ type: 'step-observed', index, observed }) },
      onAfter: (index, after) => {
        if (!run.isCurrent(signal)) return
        if (after.screenshot) run.keep(after.screenshot)
        dispatch({ type: 'step-after', index, after })
      },
      tapDidNothing: (prev, next, before, now, masks, stop) =>
        tapDidNothing(thumbnailUrl(tap.sessionId, snapshot, prev), thumbnailUrl(tap.sessionId, snapshot, next), before, now, masks, stop),
      carried: (index, step, masks, turn) => remembered.carried(index, step, thumbnailUrl(tap.sessionId, snapshot, step), masks, turn, signal),
      onDiverged: (index, { cells: _, ...divergence }) => {
        run.keep(divergence.nowUrl)
        const step = from.steps[index]
        dispatch({ type: 'diverged', index, ...divergence, recordedUrl: step ? thumbnailUrl(tap.sessionId, snapshot, step) : null })
        return run.decide(signal)
      },
    }, keyboard, network)
      // A run a later one replaced answers into nothing: its failure would be shown on the new one, its end would end it.
      .then((matched) => { if (run.isCurrent(signal)) dispatch(matchEnded(from.steps, matched, from.putBack)) })
      .catch((e: unknown) => { if (run.isCurrent(signal)) dispatch({ type: 'match-failed', error: signal.aborted ? copy.matchStopped : (e as Error).message }) })
      .finally(() => { if (run.isCurrent(signal)) setBusy(false) })
  }

  const putBackAndMatch = (indices: number[]) => {
    let next = state
    for (const index of indices) {
      dispatch({ type: 'replay-dropped', index })
      next = reduce(next, { type: 'replay-dropped', index })
    }
    startMatch(next)
  }

  // Without the steps the replay added at the end (a tap on the field the next, unmatched step types into): on their own
  // they are a flow nobody made. Stops the run first when it is waiting at a step that looked different.
  const takeWhatMatched = () => {
    if (state.diverged) session.current?.run.abort()
    finishMatch(state.matched.slice(0, state.matched.length - state.insertedTail))
  }
  const continueAnyway = () => {
    // Remembered for every Match of this capture: the next one does not stop on what the person said does not matter.
    const d = state.diverged
    if (d?.recordedUrl) remembered.accept({ index: d.index, recordedUrl: d.recordedUrl, areas: d.areas, mostly: d.mostly })
    dispatch({ type: 'went-on' })
    session.current?.run.goOn()
  }
  const backToRange = () => {
    session.current?.run.abort()
    dispatch({ type: 'back-to-range' })
  }

  const flow = flowOf(state, bundleId)
  const startVerify = () => {
    const edited = editedCapture(state)
    const opened = session.current
    if (!flow || !edited || !opened) return
    const { channel, lease, run } = opened
    // A Match stopped just before may still be putting the network back: its failure is not this run's.
    const signal = run.begin()
    dispatch({ type: 'verify-started' })
    setTouch(null)
    setBusy(true)
    verifyFlow(
      tap, channel, lease, flow, edited.secrets, (mark) => dispatch({ type: 'verify-step', mark, at: Date.now() }), keyboard, onTouch,
      (report) => dispatch({ type: 'device-reset', report }), { after: network, captured: edited.steps, onNetworkLeft: (why) => dispatch({ type: 'network-left', why }) },
    )
      .then((result) => { if (run.isCurrent(signal)) dispatch({ type: 'verify-finished', result }) })
      .catch((e: unknown) => { if (run.isCurrent(signal)) dispatch({ type: 'match-failed', error: (e as Error).message }) })
      .finally(() => { if (run.isCurrent(signal)) setBusy(false) })
  }

  // A rename is refused, with the reason, rather than written: a name that is not one, or one another secret has with
  // another value. Another secret's name with the same value is taken, and makes the two one (1b-3c).
  const renameCheck = (current: string, to: string): { error?: string; note?: string } => {
    if (!isSecretName(to)) return { error: copy.secretInvalid }
    const edited = editedCapture(state)
    const verdict = edited ? secretRename(edited, current, to) : null
    return verdict === 'taken' ? { error: copy.secretTaken } : verdict === 'joins' ? { note: copy.secretJoins(to) } : {}
  }

  return (
    <div className="grid min-h-0 grid-rows-[auto_minmax(0,1fr)] gap-4">
      <Stepper
        steps={copy.steps.map((title) => ({ title }))}
        current={stepIndex(state.phase)}
        label={copy.progressLabel}
        reached={reachedStep(state)}
        canGoTo={(i) => canGoTo(state, i)}
        onGoTo={(step) => dispatch({ type: 'go-to', step })}
        fill
        className="border-b pb-3"
      />
      <div {...swapFocus} className="h-full min-h-0">
        {state.phase === 'range' && (
          <RangeScreen state={state} dispatch={dispatch} bundleId={bundleId} platform={tap.platform} onContinue={() => startMatch()} onCancel={close} continueRef={fallback}
            thumbnailOf={(step) => thumbnailUrl(tap.sessionId, snapshot, step)} noPictureWhy={(step) => noPictureWhy(snapshot, step)} />
        )}
        {state.phase === 'matching' && (
          <MatchScreen
            state={state} tap={tap} touch={touch}
            onStop={() => session.current?.run.abort()} onRestart={() => startMatch()} onTakeWhatMatched={takeWhatMatched} onPutBackAndMatch={putBackAndMatch}
            onBackToRange={backToRange} onContinueAnyway={continueAnyway} stopRef={fallback}
            onContinueToEdit={continueToEdit} onKeep={(step, kept) => dispatch({ type: 'set-kept', step, kept })}
            thumbnailOf={(step) => thumbnailUrl(tap.sessionId, snapshot, step)}
          />
        )}
        {state.phase === 'edit' && (
          <EditScreen
            state={state} dispatch={dispatch} flow={flow} renameCheck={renameCheck}
            onVerify={startVerify} onBackToRange={() => dispatch({ type: 'go-to', step: 0 })} verifyRef={fallback}
          />
        )}
        {state.phase === 'verifying' && (
          <VerifyScreen state={state} tap={tap} touch={touch} total={flow?.steps.length ?? 0} written={verifiedChecks(state, bundleId)} offers={numberOffers(state, bundleId)}
            onKeepNumber={(o) => dispatch({ type: 'keep-number', index: o.index, anchor: o.anchor })} onExport={() => dispatch({ type: 'to-export' })} onBack={() => dispatch({ type: 'go-to', step: 2 })} primaryRef={fallback} />
        )}
        {state.phase === 'export' && flow && <ExportScreen flow={exportedFlow(state, bundleId) ?? flow} bundleId={bundleId} onDone={close} doneRef={fallback} />}
      </div>
    </div>
  )
}
