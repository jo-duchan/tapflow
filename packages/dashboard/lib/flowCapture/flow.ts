import {
  agreedEffect, flowSteps, flowToYaml, mentionsSecret, secretPieces, selectorHoldsSecret, withoutSecretNames, type CapturedFlow, type CapturedStep, type Flow, type FlowResult, type Selector, type Step,
  type EffectAnchor, type StepExpect,
} from '@tapflowio/flow-runner/browser'
import { checkKey, type CaptureState, type CheckKind } from './machine'

/** The captured flow as Edit left it: typed text made a secret, each touch followed by what the person expects it to
 *  bring, removed steps gone (with what was expected of them), renamed secrets renamed, values of unused secrets dropped. */
export function editedCapture(state: Pick<CaptureState, 'captured' | 'removed' | 'renamed' | 'made' | 'expected' | 'droppedChecks' | 'looseChecks'>): CapturedFlow | null {
  const { captured, removed, renamed, made, expected, droppedChecks, looseChecks } = state
  if (!captured) return null
  const values: Record<string, string> = { ...captured.secrets }
  for (const [i, name] of Object.entries(made)) {
    const s = captured.steps[Number(i)]
    // A removed step's value goes with it: renamed onto a kept secret, it would be what Verify types there.
    if (!removed.includes(Number(i)) && s?.step?.type === 'inputText') values[name] = s.step.text
  }
  const hidden = secretValues(state)
  const shows = (sel: Selector) => !holdsSecret(sel, hidden)
  let launchWithheld = false
  // One pass over the captured steps, by their own indices: what is removed and what is expected are both keyed by them.
  const steps = captured.steps
    .flatMap((s, i): CapturedStep[] => {
      if (removed.includes(i)) return []
      const name = made[i]
      // Its value goes where a password's does: verified with in the dialog, never written to the file.
      // Then said without a name holding a secret (#1248's follow-up): a value made a secret here can be one Match
      // named a tap by. Unchanged steps stay the same objects, which `withEffects` pairs Match's look by.
      const named = withoutSecretNames(name !== undefined && s.step?.type === 'inputText' ? asSecret(s, name) : s, hidden)
      // Checks the person took out (#1148) leave Match's look, so Verify agreeing on them cannot write them. The `step`
      // keeps its object, which `withEffects` pairs Match's look by.
      // Checks set to ignore their numbers (#1148 B1) carry the key from here: `agreedEffect` then pairs them with Verify's
      // look by shape and writes Match's anchor, key and all.
      const changed = (droppedChecks?.[i]?.length || looseChecks?.[i]?.length) && named.observed
      const step = changed ? { ...named, observed: loosened(withoutChecks(named.observed!, droppedChecks?.[i] ?? []), looseChecks?.[i] ?? []) } : named
      if (s.step?.type === 'launchApp' && step.step === null) launchWithheld = true
      const checks = (expected[i] ?? []).filter(shows).map((selector): CapturedStep => ({ raw: s.raw, step: { type: 'assertVisible', selector } }))
      return [step, ...checks]
    })
    .map((s) => s.step?.type === 'inputSecret' && renamed[s.step.name] !== undefined
      ? { ...s, step: { ...s.step, name: renamed[s.step.name]! } }
      : s)
  const used = new Set(steps.flatMap((s) => (s.step?.type === 'inputSecret' ? [s.step.name] : [])))
  const secrets: Record<string, string> = {}
  for (const [name, value] of Object.entries(values)) {
    const to = renamed[name] ?? name
    if (used.has(to)) secrets[to] = value
  }
  // A launch left out for a secret in its arguments may be the one the flow started with: then it gets the plain launch
  // `flowSteps` adds, never a flow that clears the app and touches it unlaunched (CodeRabbit, #1253). A launch the person
  // removed is left as it was.
  const lead = steps.flatMap((s) => (s.step ? [s.step] : [])).find((s) => s.type !== 'clearState')
  return { ...captured, steps, secrets, launchAdded: captured.launchAdded || (launchWithheld && lead?.type !== 'launchApp') }
}

/** Match's look of a touch with the appear checks set to ignore their numbers marked so. */
function loosened(seen: StepExpect | null, loose: readonly string[]): StepExpect | null {
  if (!seen?.appear || loose.length === 0) return seen
  return { ...seen, appear: seen.appear.map((a) => (loose.includes(checkKey('appear', a)) ? { ...a, ignoreNumbers: true as const } : a)) }
}

/** Match's look of a touch less the checks taken out: `null` when none is left, which writes no `expect` (not
 *  `undefined`, which would let Verify's look stand alone). */
function withoutChecks(seen: StepExpect | null, dropped: readonly string[]): StepExpect | null {
  if (!seen) return seen
  const keep = (kind: CheckKind) => (seen[kind] ?? []).filter((a) => !dropped.includes(checkKey(kind, a)))
  const appear = keep('appear')
  const gone = keep('gone')
  return appear.length || gone.length ? { ...(appear.length ? { appear } : {}), ...(gone.length ? { gone } : {}) } : null
}

/** A check Edit offers on a touch (#1148): one side of what it changed in Match. */
export interface EditCheck {
  kind: CheckKind
  anchor: EffectAnchor
  /** Set to ignore its numbers (#1148 B1). Only an appear check whose text has a digit can be. */
  loose?: boolean
}

/**
 * The checks Edit shows on captured step `index` (#1148): what Match saw the touch change, less those taken out and those
 * holding a secret's value. Candidates: Export writes only those Verify sees too. `watched` is false where Match could
 * not read the screen after the touch, which leaves its checks to Verify alone.
 */
export function editChecks(state: Pick<CaptureState, 'captured' | 'made' | 'droppedChecks' | 'looseChecks'>, index: number): { checks: EditCheck[]; dropped: number; watched: boolean } {
  const seen = state.captured?.steps[index]?.observed
  if (seen === undefined) return { checks: [], dropped: 0, watched: false }
  const dropped = state.droppedChecks?.[index] ?? []
  const hidden = secretValues(state)
  const all = (['appear', 'gone'] as const).flatMap((kind) => (seen?.[kind] ?? []).map((anchor): EditCheck => ({ kind, anchor })))
    .filter(({ anchor }) => ![anchor.id, anchor.text].some((v) => v !== undefined && mentionsSecret(v, hidden)))
  const loose = state.looseChecks?.[index] ?? []
  const checks = all.filter((c) => !dropped.includes(checkKey(c.kind, c.anchor)))
    .map((c) => (c.kind === 'appear' && loose.includes(checkKey(c.kind, c.anchor)) ? { ...c, loose: true } : c))
  return { checks, dropped: all.length - checks.length, watched: true }
}

/** Every value the file must not hold (1b-3c): the passwords, and the text of every step made a secret — removed ones
 *  too. A removed step's value is out of what Verify types, but an element picked while it was there can still show it. */
export function secretValues(state: Pick<CaptureState, 'captured' | 'made'>): string[] {
  const made = Object.keys(state.made).flatMap((i) => {
    const s = state.captured?.steps[Number(i)]
    return s?.step?.type === 'inputText' ? [s.step.text] : []
  })
  // The rule MCP's capture keeps too (flow-runner `capture/secrets.ts`).
  return secretPieces([...Object.values(state.captured?.secrets ?? {}), ...made])
}

/** Whether an expected element's selector holds one of `values`: it is left out of the file, whenever the secret was
 *  made — before or after the element was picked. */
export function holdsSecret(sel: Selector, values: readonly string[]): boolean {
  // Every string of it, a bare one and a role too: the rule MCP's capture keeps (flow-runner `capture/secrets.ts`).
  return selectorHoldsSecret(sel, values)
}

/** A typed step made the secret `name` (1b-3c): what Edit draws and what the file gets. */
export function asSecret(step: CapturedStep, name: string): CapturedStep {
  if (step.step?.type !== 'inputText') return step
  return { ...step, step: step.step.replace ? { type: 'inputSecret', name, replace: true } : { type: 'inputSecret', name } }
}

/** Renaming the secret now called `current` to a name another secret has: `'joins'` when the two values are the same,
 *  which makes them one (1b-3c: a password and its confirmation), `'taken'` when they differ. `null` for a free name. */
export function secretRename(edited: CapturedFlow, current: string, to: string): 'joins' | 'taken' | null {
  if (to === current || edited.secrets[to] === undefined) return null
  return edited.secrets[to] === edited.secrets[current] ? 'joins' : 'taken'
}

/** The flow file's content. `appId` is the build's bundle id: the flow clears and runs that app, and only that app. */
export function flowOf(state: Pick<CaptureState, 'captured' | 'removed' | 'renamed' | 'made' | 'expected' | 'droppedChecks' | 'looseChecks' | 'name' | 'tags'>, appId: string | null): Omit<Flow, 'file'> | null {
  const edited = editedCapture(state)
  return edited ? flowFrom(edited, state, appId) : null
}

function flowFrom(edited: CapturedFlow, state: Pick<CaptureState, 'name' | 'tags'>, appId: string | null): Omit<Flow, 'file'> {
  const tags = state.tags.split(',').map((t) => t.trim()).filter(Boolean)
  return {
    name: state.name.trim() || 'Captured flow',
    ...(appId ? { appId } : {}),
    ...(tags.length ? { tags } : {}),
    steps: flowSteps(edited, appId ? { appId } : {}),
  }
}

/**
 * The flow with what Verify saw (#1125): each touch's effect beside it as its `expect`, so a run fails when a touch stops
 * doing it — a tap on a row an overlay covers sends fine and changes nothing — and the screen it ran on as `viewport`
 * when the flow touches points, so a run on another size is refused. Only from a Verify of this very flow (Edit drops
 * the result, so the steps line up), and only what it saw: a touch that changed nothing gets no `expect`.
 *
 * Where Match's replay watched the same touch (`matched`, the captured steps the flow was made from), only what both saw
 * is written (`agreedEffect`): two looks minutes apart are what tells a number that changes by itself from the touch's
 * effect, which no pattern can. A touch Match could not watch keeps what Verify saw.
 */
export function withEffects(flow: Omit<Flow, 'file'>, verified: FlowResult | undefined, matched: readonly CapturedStep[] = []): Omit<Flow, 'file'> {
  if (!verified || verified.steps.length !== flow.steps.length) return flow
  const byMatch = new Map<Step, StepExpect | null>()
  for (const m of matched) if (m.step && m.observed !== undefined) byMatch.set(m.step, m.observed)
  return {
    ...flow,
    ...(verified.viewport ? { viewport: verified.viewport } : {}),
    steps: flow.steps.map((step, i): Step => {
      const verifySaw = verified.steps[i]?.observed ?? null
      const seen = byMatch.has(step) ? agreedEffect(verifySaw, byMatch.get(step)!) : verifySaw
      if (!seen) return step
      return step.type === 'tapOn' || step.type === 'tapPoint' || step.type === 'longPressOn' || step.type === 'longPressPoint'
        ? { ...step, expect: seen }
        : step
    }),
  }
}

/** The flow Export shows and writes: Edit's flow with what Verify and Match both saw beside each touch. */
export function exportedFlow(state: Pick<CaptureState, 'captured' | 'removed' | 'renamed' | 'made' | 'expected' | 'droppedChecks' | 'looseChecks' | 'name' | 'tags' | 'verify'>, appId: string | null): Omit<Flow, 'file'> | null {
  const edited = editedCapture(state)
  if (!edited) return null
  // Match's look is paired by the very steps the flow was made from: a step said by its point instead of a name holding
  // a secret is a new object, and against the captured ones it would have lost Match's look (review of #1248's follow-up).
  const flow = withEffects(flowFrom(edited, state, appId), state.verify?.result, edited.steps)
  // The exit for what Verify saw: its engine hides only the secrets this flow types, not a removed step's made value nor
  // a piece of one, which the file must not hold either.
  const hidden = secretValues(state)
  if (hidden.length === 0) return flow
  const shown = (a: EffectAnchor) => ![a.id, a.text].some((v) => v !== undefined && mentionsSecret(v, hidden))
  return { ...flow, steps: flow.steps.map((step) => ('expect' in step && step.expect ? withExpect(step, keptExpect(step.expect, shown)) : step)) }
}

function keptExpect(e: StepExpect, shown: (a: EffectAnchor) => boolean): StepExpect | undefined {
  const appear = e.appear?.filter(shown) ?? []
  const gone = e.gone?.filter(shown) ?? []
  return appear.length || gone.length ? { ...(appear.length ? { appear } : {}), ...(gone.length ? { gone } : {}) } : undefined
}

function withExpect(step: Step & { expect?: StepExpect }, expect: StepExpect | undefined): Step {
  const { expect: _was, ...rest } = step
  return (expect ? { ...rest, expect } : rest) as Step
}

export function yamlOf(flow: Omit<Flow, 'file'>): string {
  return flowToYaml(flow)
}

/** `flows/<slug>.yaml`: the name in lowercase words joined by hyphens. */
export function fileNameOf(name: string): string {
  const slug = name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
  return `flows/${slug || 'captured-flow'}.yaml`
}

export type Edge = 'start' | 'end'

/**
 * The range with one handle moved to the boundary `at` (0 = before the first step, `total` = after the last). A handle
 * stops one step short of the other, so the range never runs empty or turns inside out.
 */
export function moveEdge(range: { start: number; end: number }, edge: Edge, at: number, total: number): { start: number; end: number } {
  return edge === 'start'
    ? { start: Math.max(0, Math.min(at, range.end - 1)), end: range.end }
    : { start: range.start, end: Math.min(total, Math.max(at, range.start + 1)) }
}
