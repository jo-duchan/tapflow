import {
  agreeEffects, flowSteps, flowToYaml, mentionsSecret, sameButNumbers, secretPieces, selectorHoldsSecret, startsWithLaunch, tellsTime, withoutSecretAnchors, withoutSecretNames, type CapturedFlow, type CapturedStep, type Flow, type FlowResult, type Selector, type Step,
  type EffectAnchor, type StepExpect,
} from '@tapflowio/flow-runner/browser'
import { checkKey, type CaptureState, type CheckKind } from './machine'

/** The captured flow as Edit left it: typed text made a secret, each touch followed by what the person expects it to
 *  bring, removed steps gone (with what was expected of them), renamed secrets renamed, values of unused secrets dropped. */
export function editedCapture(state: Pick<CaptureState, 'captured' | 'removed' | 'renamed' | 'made' | 'expected' | 'droppedChecks' | 'looseChecks'>): CapturedFlow | null {
  return editedSteps(state)?.edited ?? null
}

/** `editedCapture`, with the captured step each of its steps came from: `from[i]` is `edited.steps[i]`'s index into
 *  `captured.steps`, which removed steps, expectations and steps said another way keep from being told by place. */
function editedSteps(state: Parameters<typeof editedCapture>[0]): { edited: CapturedFlow; from: number[] } | null {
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
  const from: number[] = []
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
      from.push(i, ...checks.map(() => i))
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
  return { from, edited: { ...captured, steps, secrets, launchAdded: captured.launchAdded || (launchWithheld && !startsWithLaunch(steps)) } }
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
  // Paired by identity here, then by position in the rule MCP's capture writes by too (flow-runner `agreeEffects`).
  const { steps } = agreeEffects(flow, flow.steps.map((_, i) => verified.steps[i]?.observed ?? null), flow.steps.map((step) => byMatch.get(step)),
    flow.steps.map((_, i) => verified.steps[i]?.byShape?.map((l) => l.anchor)))
  return { ...flow, ...(verified.viewport ? { viewport: verified.viewport } : {}), steps }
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
  return withoutSecretAnchors(flow, secretValues(state))
}

/** A check left out because its number differed between Match and Verify (#1460), which the person can keep. */
export interface NumberOffer {
  /** Into `captured.steps`, with Match's anchor: what `keep-number` takes. */
  index: number
  anchor: EffectAnchor
  /** The label Verify saw in its place. */
  seen: string
  kept: boolean
}

export interface StepOffers {
  /** The touch has no check at all, the person's own expectation included: worth saying before it is asked for. */
  bare: boolean
  offers: NumberOffer[]
}

/**
 * What Verify's screen offers on each step of the flow it ran. Not one Verify saw change by itself, one that reads as a
 * time, or one whose new label another check already holds: kept, that one would check nothing more. On a touch with no
 * other check, one is enough to notice it breaking, so one is offered: a number the touch changed in place first, as a
 * count it sets is; of those, the one that moved on the fewest touches, which a ticker usually is not; then Match's own order.
 */
export function numberOffers(state: Parameters<typeof exportedFlow>[0], appId: string | null): Array<StepOffers | undefined> {
  const result = state.verify?.result
  const edited = editedSteps(state)
  const flow = exportedFlow(state, appId)
  if (!result || !edited || !flow) return []
  // By the flow Verify ran: `exportedFlow` makes new objects of the steps it writes an `expect` on.
  const ran = flowFrom(edited.edited, state, appId).steps
  if (result.steps.length !== ran.length) return []
  const cameFrom = new Map(edited.edited.steps.flatMap((s, i) => (s.step ? [[s.step, edited.from[i]!] as const] : [])))
  const hidden = secretValues(state)
  return ran.map((step, i): StepOffers | undefined => {
    const index = cameFrom.get(step)
    const looks = result.steps[i]?.byShape
    if (index === undefined || !looks?.length) return undefined
    const written = flow.steps[i]!
    const expect = 'expect' in written ? written.expect : undefined
    const exact = (expect?.appear ?? []).filter((a) => !a.ignoreNumbers)
    const loose = state.looseChecks?.[index] ?? []
    const all: Array<NumberOffer & { inPlace: boolean; movedOn: number }> = []
    for (const { anchor: given, labels, byItself, inPlace, movedOn, ticks } of looks) {
      const { ignoreNumbers: _set, ...anchor } = given
      const claimed = exact.filter((a) => sameButNumbers(a, anchor)).map((a) => a.text)
      const seen = labels.find((l) => !claimed.includes(l))
      if (byItself || ticks || seen === undefined || anchor.text === undefined || labels.includes(anchor.text) || tellsTime(seen)) continue
      if ([anchor.id, anchor.text, ...labels].some((v) => v !== undefined && mentionsSecret(v, hidden))) continue
      const offer = { index, anchor, seen, kept: loose.includes(checkKey('appear', anchor)), inPlace, movedOn }
      const twin = all.findIndex((o) => sameButNumbers(o.anchor, anchor))
      if (twin < 0) all.push(offer)
      else if (offer.kept && !all[twin]!.kept) all[twin] = offer
    }
    if (all.length === 0) return undefined
    const plain = ({ inPlace: _, movedOn: __, ...o }: (typeof all)[number]): NumberOffer => o
    const isOffer = (a: EffectAnchor) => a.ignoreNumbers === true && all.some((o) => sameButNumbers(o.anchor, a))
    const others = (expect?.appear ?? []).some((a) => !isOffer(a)) || Boolean(expect?.gone?.length) || flow.steps[i + 1]?.type === 'assertVisible'
    if (others) return { bare: false, offers: all.map(plain) }
    const kept = all.filter((o) => o.kept)
    const first = [...all].sort((a, b) => Number(b.inPlace) - Number(a.inPlace) || a.movedOn - b.movedOn)[0]!
    return kept.length > 0 ? { bare: false, offers: kept.map(plain) } : { bare: true, offers: [plain(first)] }
  })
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
