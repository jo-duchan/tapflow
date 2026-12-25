import type { CapturePhase } from '@tapflowio/protocol'
import type { WatchedAction } from '@/lib/watchActions'

type End = Extract<CapturePhase, { kind: 'verify-end' }>

/**
 * One Verify of an MCP Flow Capture as a watch page knows it (#1400). Kept apart from the action list, which holds the
 * latest 100: a passing Verify's YAML is offered for as long as the page is open, however much happens after it.
 *
 * `id` and `end.id` come from the same counter as the actions' ids, so where a Verify starts and ends among the
 * actions is a comparison of ids. A Verify whose start this page never saw (it opened mid-Verify) has no `start`.
 */
export interface WatchedVerify {
  attempt: number
  name: string
  /** The device it ran on, when that is not the one this page watches. */
  on?: string
  start?: { id: number; at: number }
  end?:
    | { id: number; at: number; kind: 'result'; phase: End }
    /** Closed by the page: the holder left, its agent went away, or another Verify started before an end came. */
    | { id: number; at: number; kind: 'interrupted' }
}

/** A Verify's start or end added to the list. A start closes any Verify still open, since two never run at once. */
export function applyPhase(list: WatchedVerify[], phase: CapturePhase, id: number, at: number): WatchedVerify[] {
  if (phase.kind === 'verify-start') {
    return [...interrupt(list, id, at), {
      attempt: phase.attempt, name: phase.name, ...(phase.on !== undefined ? { on: phase.on } : {}), start: { id, at },
    }]
  }
  // An end that comes after the page gave up on its Verify (the agent was away, then came back and finished) is still
  // that Verify's: its result replaces "ended without a result" rather than standing as a second, nameless row.
  // Matched by `attempt`, which a reset failure does not advance: a page that missed one Verify's end and the next's
  // start would put the second's result on the first's row. Both are a retry of one capture, so the row reads the
  // same; an id to tell them apart would be a protocol field for a gap of two lost messages (CodeRabbit, #1403).
  let open = list.findLastIndex((v) => v.end === undefined && v.attempt === phase.attempt)
  if (open === -1) open = list.findLastIndex((v) => v.end?.kind === 'interrupted' && v.attempt === phase.attempt)
  if (open === -1) {
    return [...list, { attempt: phase.attempt, name: '', ...(phase.on !== undefined ? { on: phase.on } : {}), end: { id, at, kind: 'result', phase } }]
  }
  return list.map((v, i) => (i === open ? { ...v, end: { id, at, kind: 'result', phase } } : v))
}

/** Every Verify still open, closed as interrupted at `id`: nothing will end it now. */
export function interrupt(list: WatchedVerify[], id: number, at: number): WatchedVerify[] {
  return list.some((v) => v.end === undefined) ? list.map((v) => (v.end === undefined ? { ...v, end: { id, at, kind: 'interrupted' } } : v)) : list
}

/** What a stretch of the log is: the agent's own actions, or one Verify. */
export type Segment =
  | { kind: 'test'; key: string; actions: WatchedAction[]; beforeVerify: boolean }
  | { kind: 'verify'; key: string; verify: WatchedVerify; actions: WatchedAction[] }

/**
 * The log cut into Test and Verify stretches, oldest first. `null` when no capture is known (`captured` false and no
 * Verify): the page then shows the actions as it always has, which is also what a session with no capture gets. An
 * older relay sends no `captured`, so its page groups from the first Verify.
 *
 * An action belongs to the Verify whose start and end it falls between; any other is the agent's own. A Verify seen
 * only by its end holds no actions, since where it began is not known.
 */
export function segments(actions: WatchedAction[], verifies: WatchedVerify[], captured = false): Segment[] | null {
  if (verifies.length === 0 && !captured) return null
  const oldestFirst = [...actions].reverse()
  const inside = (v: WatchedVerify, id: number) => v.start !== undefined && id > v.start.id && (v.end === undefined || id < v.end.id)
  const out: Segment[] = []
  let pending: WatchedAction[] = []
  // A Test is keyed by the Verify before it, which never changes, so the latest Test keeps its row (and the focus and
  // open state in it) when a Verify arrives after it.
  let after: WatchedVerify | undefined
  const flushTest = (before: WatchedVerify | undefined) => {
    if (pending.length > 0) out.push({ kind: 'test', key: after ? `test-after-${keyOf(after)}` : 'test-first', actions: pending, beforeVerify: before !== undefined })
    pending = []
  }
  let next = 0
  const sorted = [...verifies].sort((a, b) => firstId(a) - firstId(b))
  for (const a of oldestFirst) {
    while (next < sorted.length && firstId(sorted[next]!) < a.id) {
      const v = sorted[next]!
      flushTest(v)
      const own = oldestFirst.filter((x) => inside(v, x.id))
      out.push({ kind: 'verify', key: keyOf(v), verify: v, actions: own })
      after = v
      next++
    }
    if (!sorted.some((v) => inside(v, a.id))) pending.push(a)
  }
  while (next < sorted.length) {
    const v = sorted[next]!
    flushTest(v)
    out.push({ kind: 'verify', key: keyOf(v), verify: v, actions: oldestFirst.filter((x) => inside(v, x.id)) })
    after = v
    next++
  }
  flushTest(undefined)
  return out
}

const firstId = (v: WatchedVerify) => v.start?.id ?? v.end!.id
const keyOf = (v: WatchedVerify) => `verify-${firstId(v)}`

/** The file a Verify's YAML is saved as: its name in lowercase words joined by hyphens, as Flow Capture names one. */
export function yamlFileName(name: string): string {
  const slug = name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
  return `${slug || 'captured-flow'}.yaml`
}
