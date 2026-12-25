import { useEffect, useRef, useState } from 'react'
import { useFollowBottom } from '@/hooks/useFollowBottom'
import {
  Copy, CornerDownLeft, Download, Eraser, FileCode, House, Keyboard, Link2, MousePointerClick, MoveHorizontal, MoveVertical, Play, Scaling,
} from 'lucide-react'
import { TraceStep, type TraceState } from '@/components/TraceStep'
import { Button } from '@/components/ui/button'
import type { ReactElement, ReactNode } from 'react'
import { actionText, type WatchedAction } from '@/lib/watchActions'
import { segments, yamlFileName, type Segment, type WatchedVerify } from '@/lib/watchVerify'
import type { WatchActionKind } from '@tapflowio/protocol'

type Action = Exclude<WatchActionKind, { kind: 'label' }>
/** A step's name and the actions the holder took under it; `label` is null for actions sent with no step before them
 *  (an MCP client tapping directly). */
interface Group { id: number; at: number; label: string | null; actions: { id: number; at: number; action: Action }[] }

/**
 * What the holder has done since this page started watching (A2), oldest first: each step a row that opens onto the
 * actions taken under it, drawn as `TraceStep` (shadcn's Trace look, shared with Flow Capture's Verify). Every step
 * starts open; one someone closed stays closed.
 * The time is a tooltip.
 *
 * `live` is false once the watch is over: the log stays to be read, and no step is shown as still running.
 */
export function AgentActivity({ actions, verifies = [], captured = false, driver, live }: {
  actions: WatchedAction[]
  /** The holder has had a Flow Capture open: its actions are Test before any Verify too. */
  captured?: boolean
  /** An MCP capture's Verifies (#1400). With any, the log is cut into the agent's own actions (Test) and each Verify. */
  verifies?: WatchedVerify[]
  driver: string
  live: boolean
}) {
  const groups = group(actions)
  const latest = groups.at(-1)?.id
  const [opened, setOpened] = useState<Record<number, boolean>>({})
  // Test and Verify rows by their own keys. A Test with a Verify after it starts closed and a Verify open, so a finished
  // Verify's result is what shows; one someone toggled stays as they left it.
  const [phaseOpen, setPhaseOpen] = useState<Record<string, boolean>>({})
  const follow = useFollowBottom<HTMLDivElement>([actions, verifies])
  const cut = segments(actions, verifies, captured)
  // `mayRun` is false inside a Verify that has ended: its last step is over even while it is still the latest one.
  const steps = (gs: Group[], mayRun = true) => gs.map((g) => g.label === null
    ? g.actions.map((a) => <li key={a.id}><ActionLine {...a} /></li>)
    : (
      <li key={g.id}>
        <Step
          group={g}
          running={mayRun && live && g.id === latest}
          open={opened[g.id] ?? true}
          onToggle={() => setOpened((prev) => ({ ...prev, [g.id]: !(prev[g.id] ?? true) }))}
        />
      </li>
    ))
  const phaseRow = (seg: Segment, i: number, all: Segment[]) => {
    const fallback = seg.kind === 'test' ? !seg.beforeVerify : true
    const open = phaseOpen[seg.key] ?? fallback
    const toggle = () => setPhaseOpen((prev) => ({ ...prev, [seg.key]: !(prev[seg.key] ?? fallback) }))
    // `group` takes the hook's newest-first order; a segment's actions are oldest first.
    const inner = steps(group([...seg.actions].reverse()), seg.kind === 'test' || seg.verify.end === undefined)
    if (seg.kind === 'test') {
      return (
        <li key={seg.key}>
          <TraceStep
            state={live && i === all.length - 1 ? 'running' : 'done'} label="Test" meta="the agent's own actions"
            open={open} onToggle={toggle} contentId={`agent-${seg.key}`}
          >
            <ol className="flex flex-col gap-2">{inner}</ol>
          </TraceStep>
        </li>
      )
    }
    const v = seg.verify
    const result = <VerifyResult verify={v} />
    return (
      <li key={seg.key}>
        <TraceStep
          state={verifyState(v, live)} label={verifyLabel(v)} meta={verifyMeta(v, live)}
          open={open} onToggle={toggle} contentId={`agent-${seg.key}`}
        >
          <div className="flex flex-col gap-2">
            {inner.length > 0 && <ol className="flex flex-col gap-2">{inner}</ol>}
            {result}
          </div>
        </TraceStep>
      </li>
    )
  }

  return (
    <section aria-labelledby="agent-activity-title" className="flex min-h-0 min-w-0 flex-1 flex-col gap-3">
      <h2 id="agent-activity-title" className="text-sm font-medium">Agent activity</h2>
      <div
        ref={follow}
        className="h-96 overflow-y-auto rounded-xl border bg-background px-5 py-4 lg:h-auto lg:min-h-48 lg:flex-1"
      >
        {groups.length === 0 && verifies.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nothing yet. What the {driver} does appears here as it happens.</p>
        ) : (
          <ol aria-label="Steps and actions" className="flex flex-col gap-2 text-sm">
            {cut === null ? steps(groups) : cut.map(phaseRow)}
          </ol>
        )}
      </div>
    </section>
  )
}

function Step({ group: g, running, open, onToggle }: { group: Group; running: boolean; open: boolean; onToggle: () => void }) {
  const contentId = `agent-step-${g.id}`
  // A step that took no action (an assertion) has nothing to open.
  return (
    <TraceStep
      state={running ? 'running' : 'done'} label={g.label} title={time(g.at)}
      open={open} contentId={contentId} {...(g.actions.length > 0 ? { onToggle } : {})}
    >
      {g.actions.length > 0 && (
        <ul className="flex flex-col gap-1.5">
          {g.actions.map((a) => <li key={a.id}><ActionLine {...a} /></li>)}
        </ul>
      )}
    </TraceStep>
  )
}

function ActionLine({ at, action }: { at: number; action: Action }) {
  return (
    <span title={time(at)} className="flex min-w-0 items-center gap-2.5">
      {iconFor(action)}
      <span className="truncate">{actionText(action)}</span>
    </span>
  )
}

function verifyLabel(v: WatchedVerify): string {
  return `Verify · try ${v.attempt}${v.name ? ` · ${v.name}` : ''}`
}

function verifyState(v: WatchedVerify, live: boolean): TraceState {
  if (v.end === undefined) return live ? 'running' : 'skipped'
  if (v.end.kind === 'interrupted') return 'skipped'
  return v.end.phase.result === 'passed' ? 'done' : 'failed'
}

/** The result in words beside the name, so it is read, not only shown by the icon. */
function verifyMeta(v: WatchedVerify, live: boolean): string {
  const where = v.on ? ` on ${v.on}` : ''
  if (v.end === undefined) return (live ? 'Running' : 'Ended without a result') + where
  if (v.end.kind === 'interrupted') return 'Ended without a result' + where
  const p = v.end.phase
  if (p.result === 'passed') return 'Passed' + where
  return (p.stage === 'step' && p.step !== undefined ? `Failed at step ${p.step}` : p.stage === 'reset' ? 'Reset failed' : 'Failed') + where
}

function VerifyResult({ verify: v }: { verify: WatchedVerify }): ReactNode {
  const note = 'text-xs text-muted-foreground'
  if (v.end === undefined) return null
  if (v.end.kind === 'interrupted') {
    return <p className={note}>Ended without a result: the agent left or was disconnected before this Verify finished.</p>
  }
  const p = v.end.phase
  if (p.result === 'passed') {
    if (p.yaml !== undefined) return <YamlFile name={v.name} yaml={p.yaml} />
    return <p className={note}>The YAML is too large to show here. Ask the agent for the file.</p>
  }
  return (
    <div className="flex flex-col gap-1">
      {p.reason && <p className="text-destructive">{p.stage === 'step' && p.step !== undefined ? `Step ${p.step}: ${p.reason}` : p.reason}</p>}
      <p className={note}>No YAML: a flow that did not replay is never handed out.</p>
    </div>
  )
}

/**
 * A passing Verify's file: its name, Copy and Download. Kept by this page only, which stores nothing (#1400). A plain-
 * HTTP page has no clipboard, so Copy then shows the YAML selected, ready for ⌘C, as Flow Capture's Export does.
 */
function YamlFile({ name, yaml }: { name: string; yaml: string }) {
  const file = yamlFileName(name)
  const [copied, setCopied] = useState<boolean | null>(null)
  // Counts the copies that fell back, so a second click selects the YAML again after the selection was lost.
  const [fallbacks, setFallbacks] = useState(0)
  const area = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    if (fallbacks === 0) return
    area.current?.focus()
    area.current?.select()
  }, [fallbacks])
  const copy = () => {
    const write = navigator.clipboard ? navigator.clipboard.writeText(yaml) : Promise.reject(new Error('no clipboard'))
    void write.then(() => setCopied(true), () => { setCopied(false); setFallbacks((n) => n + 1) })
  }
  const download = () => {
    const url = URL.createObjectURL(new Blob([yaml], { type: 'application/yaml' }))
    const a = document.createElement('a')
    a.href = url
    a.download = file
    a.click()
    URL.revokeObjectURL(url)
  }
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex min-w-0 items-center gap-2.5">
        <FileCode aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
        <span className="min-w-0 truncate font-mono" title={file}>{file}</span>
      </div>
      <p className="text-xs text-muted-foreground">Available while this page is open.</p>
      {/* Below the note rather than beside the name: a narrow panel then never squeezes the two, and the note is read
          before the buttons. Outline, because a secondary fill is the card's own grey and the buttons vanished into it; one width, so the pair reads as a set. */}
      <div className="mt-1 flex gap-2">
        <Button size="nav" variant="outline" className="w-[120px]" onClick={copy}>
          <Copy aria-hidden="true" className="size-4" />Copy YAML
        </Button>
        <Button size="nav" variant="outline" className="w-[120px]" onClick={download}>
          <Download aria-hidden="true" className="size-4" />Download
        </Button>
      </div>
      <p role="status" className="text-xs text-muted-foreground">
        {copied === true ? 'Copied.' : copied === false ? 'This page cannot reach the clipboard. The YAML is selected below: copy it with ⌘C or Ctrl+C.' : ''}
      </p>
      {copied === false && (
        <textarea
          ref={area} readOnly value={yaml} rows={8} aria-label={`${file} contents`}
          className="w-full rounded-md border bg-muted/40 p-2 font-mono text-xs"
        />
      )}
    </div>
  )
}

/** Oldest first, each action under the step label before it. */
function group(actions: WatchedAction[]): Group[] {
  const out: Group[] = []
  for (const { id, at, action } of [...actions].reverse()) {
    if (action.kind === 'label') out.push({ id, at, label: action.label, actions: [] })
    else {
      const last = out.at(-1)
      if (last) last.actions.push({ id, at, action })
      else out.push({ id, at, label: null, actions: [{ id, at, action }] })
    }
  }
  return out
}

const time = (at: number) => new Date(at).toLocaleTimeString()

function iconFor(a: Action): ReactElement {
  const c = { 'aria-hidden': true, className: 'size-4 shrink-0 text-muted-foreground' } as const
  switch (a.kind) {
    case 'tap': return <MousePointerClick {...c} />
    case 'swipe': return Math.abs(a.to[0] - a.from[0]) > Math.abs(a.to[1] - a.from[1]) ? <MoveHorizontal {...c} /> : <MoveVertical {...c} />
    case 'key': return <CornerDownLeft {...c} />
    case 'button': return <House {...c} />
    case 'type': return <Keyboard {...c} />
    case 'pinch': return <Scaling {...c} />
    case 'launch': return <Play {...c} />
    case 'install': return <Download {...c} />
    case 'clear-state': return <Eraser {...c} />
    case 'open-url': return <Link2 {...c} />
  }
}
