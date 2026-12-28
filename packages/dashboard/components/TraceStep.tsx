import type { ReactNode } from 'react'
import { ChevronRight, CircleCheck, CircleDashed, CircleX, LoaderCircle } from 'lucide-react'
import { cn } from '@/lib/utils'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'

export type TraceState = 'running' | 'done' | 'failed' | 'skipped'

/**
 * One step of a trace: an icon for how it went, its name, and what it holds when opened — the look of shadcn's Trace
 * ("Thought for 5s"), rebuilt as a disclosure (Radix Collapsible) because Trace is Base UI and this package is Radix on Tailwind 3.
 * MCP's Agent activity and Flow Capture's Verify draw their steps with it, so a step looks the same wherever a run is
 * watched, and a run's page draws its attempts and steps with it too. With no `children` there is nothing to open, and the row is not a button.
 *
 * Sizes are shadcn's (user's Figma, 2026-12-28): 16px icon, 8 to the name and to `meta`, 4 to the chevron; the panel 8 below
 * the row, its line under the icon's middle and its text under the name.
 */
export function TraceStep({ state, label, meta, note, wrap = false, title, open = false, onToggle, contentId, children }: {
  state: TraceState
  label: ReactNode
  /** Beside the name, in its size and colour: how long it took, or how it ended. */
  meta?: ReactNode
  /** Beside the name, smaller and grey: what the name alone does not say. Not a time or a result, which are `meta`. */
  note?: ReactNode
  /** Show a long name whole, over several lines, where the page has nowhere else that says it. Cut short otherwise. */
  wrap?: boolean
  /** A tooltip on the row, such as when it happened. */
  title?: string
  open?: boolean
  onToggle?: () => void
  contentId?: string
  children?: ReactNode
}) {
  const head = (
    <span className={cn('flex min-w-0 gap-2', wrap ? 'items-start [&>svg]:mt-0.5' : 'items-center')}>
      <TraceIcon state={state} />
      <span className={wrap ? 'min-w-0 [overflow-wrap:anywhere]' : 'truncate'}>{label}</span>
      {meta !== undefined && <span className="shrink-0 tabular-nums">{meta}</span>}
      {note !== undefined && <span className="shrink-0 text-xs text-muted-foreground">{note}</span>}
    </span>
  )
  const tone = state === 'failed' ? 'text-destructive' : 'text-muted-foreground'
  if (!children || !onToggle) {
    return <div title={title} className={cn('flex min-w-0 items-center', tone)}>{head}</div>
  }
  // A Collapsible, so the panel grows and shrinks rather than appearing; no heading, as each step is a row of a list.
  return (
    <Collapsible open={open} onOpenChange={onToggle} className="flex flex-col">
      <CollapsibleTrigger
        title={title} aria-controls={open ? contentId : undefined}
        className={cn(
          'flex w-fit min-w-0 max-w-full gap-1 rounded-sm text-left hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
          wrap ? 'items-start [&>svg]:mt-0.5' : 'items-center', tone,
        )}
      >
        {head}
        <ChevronRight aria-hidden="true" className={cn('size-4 shrink-0 transition-transform motion-reduce:transition-none', open && 'rotate-90')} />
      </CollapsibleTrigger>
      <CollapsibleContent id={contentId}><div className="pb-1 pl-[7px] pt-2"><div className="border-l pl-4 pr-1">{children}</div></div></CollapsibleContent>
    </Collapsible>
  )
}

function TraceIcon({ state }: { state: TraceState }) {
  const c = 'size-4 shrink-0'
  switch (state) {
    case 'running': return <LoaderCircle aria-hidden="true" className={cn(c, 'motion-safe:animate-spin')} />
    case 'done': return <CircleCheck aria-hidden="true" className={c} />
    case 'failed': return <CircleX aria-hidden="true" className={c} />
    case 'skipped': return <CircleDashed aria-hidden="true" className={c} />
  }
}
