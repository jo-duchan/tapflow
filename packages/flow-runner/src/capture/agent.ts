import type { UIElement } from '@tapflowio/agent-core'
import type { ReachResult, TouchLanding, TouchObservation } from '@tapflowio/protocol'
import { matchSelector } from '../selector.js'
import { controlSelectors, pressedAgain } from '../controls.js'
import { firstPointStep } from '../engine.js'
import { isSecretName, type InElement, type NetworkPosition, type Selector, type Step, type Viewport } from '../schema.js'
import { keyboardArea } from '../effect.js'
import { expectedFor, type ExpectWarning } from './expected.js'
import { mentionsSecret, secretPieces, selectorHoldsSecret, stepHoldsSecret } from './secrets.js'
import { AIMED, CUT_SHORT_MS, centre, givesWay, hitTest, recordedSelector, sitsIn, switchAt, target, toFlowSteps, flowSteps, withTurn, type CapturedStep, type FragileReason, type TurnStep } from './match.js'
import { LONG_PRESS_MS, type Point, type RawStep } from './segment.js'
import { flowToYaml } from './yaml.js'
import { agreeEffects, withoutSecretAnchors } from './effects.js'
import type { StepExpect } from '../effect.js'
import { exactShape } from '../suggest.js'

/**
 * MCP Flow Capture (L6a): what an AI agent did on a device while its capture was open, as the MCP server recorded it —
 * the agent's own record, not the relay's, since only the MCP server knows which element a tap was aimed at, what was
 * typed, and which steps a `run_flow` ran. Turned into a flow here without a Match replay: each step is named by what
 * was known when it was done (the agent's selector, the agent's observation of the touch, the tree the agent had just
 * read), the agent judges the steps with a fixed set of choices, and the result is verified by a replay before anything
 * is saved (mcp-server). Plan: `.work/2026-11-25-mcp-flow-capture-plan.md`.
 *
 * Points are normalised on the screen as the app draws it — the tree's space and a flow's — as the MCP server resolved
 * them, before its driver turned them for the device.
 */
export type AgentAction = (
  | {
    kind: 'tap'
    point: Point
    /** Held this long, when it was a long press. */
    holdMs?: number
    /** The element the agent asked for (`tap` with `element`), as the engine resolved it. Absent for a point. */
    selector?: Selector
    /** What the agent observed the touch hit, and where it went down (`capture:observation`). */
    observed?: TouchObservation
    landed?: TouchLanding
    /**
     * For a point: the device's reach of the element the latest tree put under it, asked just before the touch, and
     * that tree (#1485). The tree's frames alone named a tap on an iOS picker after the tab button beneath it, which the
     * device answers is covered. Used only when `tree` is the very read the step is matched against; the result's
     * `point` and `frame` are in the device's frame space and are not read, only its state and `atCentre`.
     */
    reach?: { tree: TreeRead; result: ReachResult }
  }
  | { kind: 'swipe'; from: Point; to: Point; durationMs: number; landed?: TouchLanding }
  /**
   * Typed into the field focused just before, as a tree read then saw it: `null` when the read found none focused,
   * absent when there was no read. Only `secure: false` writes the text into the flow.
   */
  | { kind: 'type'; text: string; field?: Pick<UIElement, 'secure' | 'identifier'> | null }
  | { kind: 'key'; code: string }
  | { kind: 'button'; name: string }
  | { kind: 'launch' }
  /** `set_network`, once the device took it. */
  | { kind: 'network'; offline: boolean }
  | { kind: 'clearState'; bundleId?: string }
  | { kind: 'openUrl'; url: string }
  /**
   * A `run_flow` the agent ran: its steps as parsed, and how many of them passed (all of them when it passed). Written by
   * the agent, not observed, so a flow keeps saying so (`origin: 'agent-step'`).
   */
  | {
      kind: 'flow'; block: number; steps: Step[]; passed: number; source: { path?: string; hash: string }
      /** Where the run put the network back to when it ended (`FlowResult.networkRestored`), whether it passed or failed:
       *  the steps after the block were done there, so a flow made of them has to go there too. */
      restored?: NetworkPosition
    }
) & { at: number }

/** A UI tree the agent or its engine read, and when (`query_ui_tree`, an element tap's own read). */
export interface TreeRead {
  at: number
  elements: UIElement[]
  /** The tree's height ÷ width (`UiTreeResponse.aspect`), for the scroll rule. */
  aspect?: number
}

export interface AgentCapture {
  actions: AgentAction[]
  trees: TreeRead[]
  /** When a Verify reset the device the capture is on: a tree read after one is of another run, and says nothing of what
   *  was done before it. */
  resets?: number[]
  /** Each time the device said where its network is, asked or not: what tells a step done offline, and a device that
   *  came back online by itself. The first is where the capture began, when that was known. */
  networks?: Array<{ at: number; offline: boolean }>
}

/** Where a step's name came from: the agent's own element, its observation of the touch, the tree it had just read, a
 *  point nothing named, or a step a `run_flow` ran. */
export type StepOrigin = 'agent' | 'observed' | 'tree' | 'coordinate' | 'agent-step'

export interface AgentStep extends CapturedStep {
  origin: StepOrigin
  /** The element the observation named, where it is another than the one the agent asked for: the agent's is used. */
  mismatch?: Selector
  /** The `run_flow` this step came from, and whether it ran to it. A failed one is not offered. */
  block?: number
  failed?: true
  /** What the agent can expect after this touch: the elements of the screen read after it, with `expectedFor`'s verdict. */
  expectable?: Array<{ selector: Selector; warnings: ExpectWarning[] }>
  /** What it was before the step, for the warning on an expectation it already showed. */
  before?: UIElement[]
  /** A tap the app did not respond to (Manual's rule): offered to be left out, never left out by itself. */
  noResponse?: true
  landed?: TouchLanding
  /** A network switch the agent did not make: a reset, a boot or the device itself did, between two steps. */
  unasked?: true
  /** A name for it held a secret's value, so it was not used: named by the next way, or left a point. A step with no
   *  other way to be named (a `run_flow`'s) is left out (`step: null`). */
  withheld?: true
}

/** The relay-record half of a step, which an agent's step has none of: only its time, and a swipe's ends, are read
 *  (`toFlowSteps` reads `raw` for a typed field's `replace`, which an agent's typing never has). */
function raw(at: number, swipe?: { from: Point; to: Point; durationMs: number }): RawStep {
  const base = { at, endAt: at + (swipe?.durationMs ?? 0), outcome: 'landed' as const, messages: [] }
  return swipe ? { ...base, kind: 'swipe', ...swipe } : { ...base, kind: 'button', name: 'agent' }
}

/** Typed text written into the flow as it is: into a field read as not secure, and in one piece — a Tab or a Return
 *  in it may move to the next field, a password's, as Manual's typing is cut at every key that types no character. */
const writable = (a: Extract<AgentAction, { kind: 'type' }>): boolean => a.field?.secure === false && !/[\t\n\r]/.test(a.text)

/** The tree read last before `at` and after `after`: the screen the agent was looking at. None read in between, none. */
function treeBetween(trees: readonly TreeRead[], after: number, at: number): TreeRead | undefined {
  let best: TreeRead | undefined
  for (const t of trees) if (t.at > after && t.at <= at && (!best || t.at >= best.at)) best = t
  return best
}

/**
 * A tap seen to turn a switch, as the step that says so: the switch under it read one way before and the other after.
 * Seen, both ways: a list item already chosen reads as a switch that is on does (Compose `selectable`), and tapping it
 * again leaves it on. A screen read before the switch answered leaves the tap a tap, and so does a switch apart from the
 * element the agent asked for: the step stays the agent's (`mismatch`).
 */
function turnOf(a: Extract<AgentAction, { kind: 'tap' }>, before: UIElement[], after: UIElement[]): { turn: TurnStep; byState?: true } | null {
  const said = a.observed
  if (said?.acted === false) return null
  const on = switchAt(before, a.point, said)
  // The app's word is of the moment of the touch; a tree that says otherwise is of another.
  if (!on?.selector || (said?.checked !== undefined && said.checked !== on.control.checked)) return null
  const asked = a.selector && onlyMatch(before, a.selector)
  // Inside it, its caption: not a button drawn over a row that is a switch (a question's Allow).
  if (asked && !sitsIn(on.control, asked) && (!sitsIn(asked, on.control) || AIMED.has(asked.role))) return null
  const now = pressedAgain(after, { el: on.control, control: on.control, screen: before })
  if (now?.checked === undefined || now.checked === on.control.checked) return null
  const name = controlSelectors(before, on.control, { tree: after, control: now })
  return name && { turn: { type: now.checked ? 'turnOn' : 'turnOff', selector: name.selector }, ...(name.byState ? { byState: true as const } : {}) }
}

/** The one element a selector finds in a tree, or none. */
function onlyMatch(tree: readonly UIElement[], selector: Selector): UIElement | undefined {
  const found = matchSelector([...tree], selector)
  return found.length === 1 ? found[0] : undefined
}

/**
 * The capture as steps, each named by what was known when it was done:
 *
 * - **An element tap** is the agent's selector, named again by Verify as Manual names it (`namedByVerify`). Where its
 *   observation names another element in the tree read before it (an overlay the agent did not see), the agent's is
 *   still used and the other is kept as `mismatch`.
 * - **A point tap** is named by the observation when the tree read before it finds that element alone and its centre is
 *   that element; else by the tree read before it, as Manual's Match names a point (`target`); else it stays a point,
 *   `fragile`.
 * - **Typed text** is written into the flow only into a field the read before it saw focused and `secure: false`;
 *   anything else is a secret (fail-closed: no read, nothing focused, `secure` absent).
 * - **A tap that turned a switch**, seen in the trees around it, is also `turnOn` / `turnOff` (`turnOf`), however it was named.
 * - **A swipe** is a swipe, with the tree before it, so `toFlowSteps` turns it into `scroll { until }` as Manual's does.
 * - **A `run_flow`'s steps** are taken as written, marked as the agent's, and those past where it failed are `failed`.
 */
export function agentSteps(capture: AgentCapture): AgentStep[] {
  const out: AgentStep[] = []
  let previousAt = -Infinity
  const actions = [...capture.actions].sort((a, b) => a.at - b.at)
  // What was typed as a secret: an element showing it is never offered to expect, or named by it, or the value would be
  // written. Each piece between a Tab or a Return too, since those may have typed into two fields (CodeRabbit, #1244).
  const secrets = typedSecrets(actions)
  const leaks = (s: Selector): boolean => selectorHoldsSecret(s, secrets)
  const resets = capture.resets ?? []
  /** Where the steps so far leave the network, as `segment` keeps it for a person's. */
  let implied: boolean | undefined
  for (const [i, a] of actions.entries()) {
    const offline = capture.networks?.filter((n) => n.at <= a.at).at(-1)?.offline ?? implied ?? false
    if (implied !== undefined && implied !== offline && a.kind !== 'network') {
      out.push({ raw: { ...raw(a.at), ...(implied ? { whileOffline: true as const } : {}) }, step: { type: 'setNetwork', network: offline ? 'offline' : 'online' }, origin: 'observed', unasked: true })
    }
    implied = offline
    const first = out.length
    const nextAt = actions[i + 1]?.at ?? Infinity
    const before = treeBetween(capture.trees, Math.max(previousAt, ...resets.filter((r) => r <= a.at)), a.at)
    const after = treeBetween(capture.trees, a.at, Math.min(nextAt, ...resets.filter((r) => r > a.at)))
    const keyboard = after ? keyboardArea(after.elements) : undefined
    const expectable = after && (a.kind === 'tap' || a.kind === 'swipe' || a.kind === 'button' || a.kind === 'launch' || a.kind === 'key')
      ? after.elements.flatMap((e) => {
        const v = expectedFor(e, { secrets, before: before?.elements, keyboard })
        return 'selector' in v ? [{ selector: v.selector, warnings: v.warnings }] : []
      })
      : undefined
    // The tree before a step is also what `toFlowSteps` reads after a swipe, to tell a scroll that brought the next tap's
    // element into view.
    const common = { ...(expectable ? { expectable } : {}), ...(before ? { before: before.elements, tree: before.elements } : {}) }
    previousAt = a.at
    switch (a.kind) {
      case 'tap': {
        const long = (a.holdMs ?? 0) >= LONG_PRESS_MS
        const said = (selector: Selector, inElement?: InElement): Step => long
          ? { type: 'longPressOn', selector, durationMs: a.holdMs!, ...(inElement ? { inElement } : {}) }
          : { type: 'tapOn', selector, ...(inElement ? { inElement } : {}) }
        const point = (fragile: FragileReason): Pick<AgentStep, 'step' | 'fragile' | 'origin'> => ({
          step: long ? { type: 'longPressPoint', at: a.point, durationMs: a.holdMs! } : { type: 'tapPoint', at: a.point },
          fragile, origin: 'coordinate',
        })
        // A name holding a secret's value is passed over for the next way, down to a point, so it is never written
        // (CodeRabbit, #1244).
        const hid = { any: false }
        const usable = (s: Selector | null | undefined): Selector | undefined => {
          if (s && leaks(s)) { hid.any = true; return undefined }
          return s ?? undefined
        }
        const seen = recordedSelector(a.observed)
        const mine = usable(a.selector)
        const observed = usable(seen)
        const base = { raw: { ...raw(a.at), endAt: a.at + (a.holdMs ?? 0) }, ...common, ...(a.landed ? { landed: a.landed } : {}),
          ...(a.observed?.acted === false ? { noResponse: true as const } : {}), ...(hid.any ? { withheld: true as const } : {}) }
        if (mine) {
          const asked = before && onlyMatch(before.elements, mine)
          const theirs = before && observed && onlyMatch(before.elements, observed)
          // The title of the row whose switch the agent asked for, itself or by what is around it, is not another element.
          const row = a.observed?.rowLabel
          const itsRow = !!asked && !!row && before!.elements.some((e) => e.rowLabel === row && (e === asked || sitsIn(e, asked)))
          const mismatch = asked && theirs && asked !== theirs && !itsRow ? { mismatch: observed! } : {}
          out.push({ ...base, step: said(mine), origin: 'agent', ...mismatch })
          break
        }
        if (observed) {
          const e = before && onlyMatch(before.elements, observed)
          // The app reports the nearest button around the touch: a row around a smaller control (a Toggle's switch) is
          // named by the tree, as Manual's Match names it (`touchedElement`), or its centre would be the tap and do
          // nothing. A caption or an icon inside it is not a control, and the report stands.
          const hit = before && hitTest(before.elements, a.point)
          const around = !!e && !!hit && givesWay(hit, e)
          if (!before || (e && !around && hitTest(before.elements, centre(e)) === e)) {
            out.push({ ...base, step: said(observed), origin: 'observed' })
            break
          }
        }
        if (before && !a.observed?.surface) {
          const t = target(before.elements, a.point, a.reach?.tree === before ? a.reach.result : undefined)
          const named = 'selector' in t ? usable(t.selector) : undefined
          out.push({ ...base, ...(hid.any ? { withheld: true as const } : {}),
            ...(named ? { step: said(named, 'inElement' in t ? t.inElement : undefined), origin: 'tree' as const } : point('fragile' in t ? t.fragile : 'no-selector')) })
          break
        }
        out.push({ ...base, ...point('no-element') })
        break
      }
      case 'swipe':
        out.push({
          raw: raw(a.at, { from: a.from, to: a.to, durationMs: a.durationMs }),
          step: { type: 'swipe', from: a.from, to: a.to, durationMs: a.durationMs }, fragile: 'swipe', origin: 'coordinate',
          ...common, ...(before ? { tree: before.elements, ...(before.aspect !== undefined ? { screenAspect: before.aspect } : {}) } : {}),
          ...(a.landed ? { landed: a.landed } : {}),
        })
        break
      case 'type': {
        // Text typed as a secret elsewhere stays one here: a password shown and typed again into a plain field
        // (CodeRabbit, #1244).
        const plain = writable(a) && !mentionsSecret(a.text, secrets)
        out.push({
          raw: raw(a.at), origin: 'agent', ...common,
          step: plain ? { type: 'inputText', text: a.text } : null,
          ...(plain ? {} : { secret: { value: a.text, known: a.field?.secure === true } }),
        })
        break
      }
      case 'key': out.push({ raw: raw(a.at), step: { type: 'pressKey', code: a.code }, origin: 'agent', ...common }); break
      case 'button': out.push({ raw: raw(a.at), step: { type: 'pressButton', name: a.name }, origin: 'agent', ...common }); break
      case 'launch': out.push({ raw: raw(a.at), step: { type: 'launchApp' }, origin: 'agent', ...common }); break
      case 'clearState':
        out.push({ raw: raw(a.at), step: { type: 'clearState', ...(a.bundleId ? { appId: a.bundleId } : {}) }, origin: 'agent', ...common })
        break
      case 'openUrl': out.push({ raw: raw(a.at), step: { type: 'openUrl', url: a.url }, origin: 'agent', ...common }); break
      case 'network':
        out.push({ raw: raw(a.at), step: { type: 'setNetwork', network: a.offline ? 'offline' : 'online' }, origin: 'agent', ...common })
        implied = a.offline
        break
      case 'flow': {
        // Where each step of the block was done: its own switches count for the steps after them.
        let off = offline
        const at = (): RawStep => ({ ...raw(a.at), ...(off ? { whileOffline: true as const } : {}) })
        // A step holding a typed secret is left out by the check below: it has no other way to be named.
        a.steps.forEach((step, k) => {
          out.push({ raw: at(), step, origin: 'agent-step', block: a.block, ...(k >= a.passed ? { failed: true as const } : {}) })
          if (step.type === 'setNetwork' && k < a.passed) off = step.network === 'offline'
        })
        // Only where a switch of the block's is in the list to be undone: one that failed is refused from a flow anyway.
        if (a.restored && a.steps.slice(0, a.passed).some((s) => s.type === 'setNetwork')) {
          out.push({ raw: at(), step: { type: 'setNetwork', network: a.restored }, origin: 'agent-step', block: a.block })
        }
        implied = a.restored ? a.restored === 'offline' : off
        break
      }
    }
    if (offline && a.kind !== 'flow') for (let k = first; k < out.length; k++) out[k] = { ...out[k]!, raw: { ...out[k]!.raw, whileOffline: true } }
    const last = out.at(-1)
    if (a.kind === 'tap' && last && before && after && (last.step?.type === 'tapOn' || last.step?.type === 'tapPoint')) {
      const turn = turnOf(a, before.elements, after.elements)
      if (turn && !stepHoldsSecret(turn.turn, secrets)) out[out.length - 1] = withTurn(last, turn.turn, turn.byState)
    }
  }
  // The exit: whatever made it, no step leaves holding a typed secret. Each case above names around one where it can;
  // this is for the step none of them thought of (CodeRabbit, #1248).
  return out.map((s) => (s.step && stepHoldsSecret(s.step, secrets) ? { ...s, step: null, withheld: true as const } : s))
}

/** What the agent decided about its steps (`capture_flow`): numbers are `agentSteps`' indexes from 1, as listed. */
export interface AgentJudgement {
  /** The flow's name, as `flow run` lists it. */
  name: string
  from?: number
  to?: number
  drop?: number[]
  /** An element from the step's `expectable`, by its index there (from 0). */
  expect?: Array<{ step: number; candidate: number }>
  /** A name for a secret step; defaults to `PASSWORD`/`SECRET`, numbered. */
  secrets?: Array<{ step: number; name: string }>
  /** Steps that failed in an earlier Verify of this capture, and which try this is (from 1). Said in the file. */
  failedBefore?: number[]
  attempt?: number
}

export type JudgementRefusal =
  | { step?: number; reason: 'out-of-range' | 'failed-block' | 'no-candidate' | 'not-secret' | 'bad-secret-name' | 'secret-name-taken' | 'bad-range' }
  | { reason: 'nothing-done' }

export interface AgentFlow {
  steps: Step[]
  /** The YAML, with the comment that says where it came from and what was left out. */
  yaml: string
  /** The secrets' values, for Verify only. Never written, never returned to the agent. */
  secrets: Record<string, string>
  /** What a person reviewing the file should know; also the comment's body. */
  notes: string[]
  /** The YAML's comment, header line and `notes`, for writing the file again (`namedByVerify`). */
  comment: string
  /** For each of `steps`, the number of the listed step it came from (an expectation, its step's); `null` for one the
   *  export added (the app's clear-state and launch). How a Verify's failed step is told to the agent in its numbers. */
  origins: Array<number | null>
  /** Indexes in `steps` of what going offline right after cuts short, for Verify not to watch (`EngineOptions.notObserved`). */
  cutShort: number[]
  /** Written only when a step touches a point. */
  viewport?: Viewport
}

/** What was typed as a secret in the whole capture, and each piece of it between a Tab or a Return. */
function typedSecrets(actions: readonly AgentAction[]): string[] {
  return secretPieces(actions.flatMap((a) => (a.kind === 'type' && !writable(a) ? [a.text] : [])))
}

/** The steps Verify names again by what it saw them touch. */
const isNamed = (s: Step): s is Extract<Step, { type: 'tapOn' | 'longPressOn' | 'turnOn' | 'turnOff' }> =>
  s.type === 'tapOn' || s.type === 'longPressOn' || s.type === 'turnOn' || s.type === 'turnOff'

/**
 * The flow a passed Verify ran (`runFlow` with `nameTouches`), with each tap and long press named as Manual's capture
 * names a person's: by `selectorFor`, on the screen the step found its element in on the reset device — the screen
 * Manual's Match names from, where a label holds no state the agent's session had built up ("Cart (3)"). A
 * `scroll { until }` made from a tap's selector (`toFlowSteps`) takes the tap's new name. A step the agent wrote itself
 * (`run_flow`, `agent-step`) keeps what it wrote, a scroll included, and a name holding anything typed as a secret anywhere in the capture is
 * not used. The names were not what Verify replayed: `scroll { until }` and a label's partial match stop at the first
 * screen they fit, which a name chosen on one screen cannot vouch for, so the caller replays the renamed flow before it
 * keeps it (`renamed > 0`).
 */
export function namedByVerify(
  capture: AgentCapture, flow: AgentFlow, ran: readonly { index: number; status: string; named?: Selector; namedUntil?: Selector }[],
  doc: { name: string; appId?: string },
): { flow: AgentFlow; renamed: number } {
  const listed = agentSteps(capture)
  const secrets = typedSecrets(capture.actions)
  const steps = [...flow.steps]
  let renamed = 0
  const same = (a: Selector, b: Selector) => JSON.stringify(a) === JSON.stringify(b)
  for (const r of ran) {
    const step = steps[r.index]
    if (r.status !== 'passed' || !r.named || !step || !isNamed(step)) continue
    const k = flow.origins[r.index]
    if (k == null || listed[k - 1]?.origin === 'agent-step') continue
    if (selectorHoldsSecret(r.named, secrets) || same(r.named, step.selector)) continue
    const was = step.selector
    steps[r.index] = { ...step, selector: r.named }
    renamed++
    // The scroll that brought it into view, past the expectations put in after that scroll.
    for (let j = r.index - 1; j >= 0; j--) {
      const before = steps[j]!
      if (before.type === 'assertVisible' || before.type === 'assertField') continue
      const mine = flow.origins[j]
      const wrote = mine != null && listed[mine - 1]?.origin === 'agent-step'
      // `toFlowSteps` may have made it exact (`exactUntil`); the new one is exact on the reset screen where it can be.
      const was2 = exactShape(was)
      if (before.type === 'scroll' && before.until && !wrote && (same(before.until, was) || (was2 && same(before.until, was2)))) {
        steps[j] = { ...before, until: r.namedUntil ?? r.named }
      }
      break
    }
  }
  if (renamed === 0) return { flow, renamed }
  const out = { name: doc.name, ...(doc.appId ? { appId: doc.appId } : {}), ...(flow.viewport ? { viewport: flow.viewport } : {}), steps }
  return { flow: { ...flow, steps, yaml: flowToYaml(out, { comment: flow.comment }) }, renamed }
}

/**
 * The flow with what its two Verify replays saw each touch do, as Manual's capture writes it (`agreeEffects`, #1125):
 * the anchors both looks agree on become the touch's `expect`, so the same actions captured by a person or by an agent
 * carry the same checks. Both replays start from a reset, as Manual's Match and Verify do; `first` ran `flow` (or the
 * flow it was renamed from, whose steps are the same by position), `second` is the replay after it, and a step it did
 * not watch — past where it failed, or every step when it never ran — keeps the first look. A step that already has an
 * `expect` keeps it, and a step the agent wrote itself (`run_flow`, `agent-step`) gets none: it says what it was
 * written to say. No anchor holding anything typed as a secret anywhere in the capture is written. The file's comment
 * stops warning that nothing is expected once an effect is checked.
 */
export function effectsByVerify(
  capture: AgentCapture, flow: AgentFlow,
  first: readonly { observed?: StepExpect | null }[], second: readonly { observed?: StepExpect | null }[],
  doc: { name: string; appId?: string },
): AgentFlow {
  const listed = agentSteps(capture)
  const own = flow.steps.map((step, i) => {
    const k = flow.origins[i]
    return !('expect' in step && step.expect) && !(k != null && listed[k - 1]?.origin === 'agent-step')
  })
  const looks = (ran: readonly { observed?: StepExpect | null }[]) => flow.steps.map((_, i) => (own[i] ? ran[i]?.observed : undefined))
  const seen = withoutSecretAnchors(agreeEffects({ steps: flow.steps }, looks(first), looks(second)), typedSecrets(capture.actions))
  const steps = seen.steps
  // Any `expect` counts, one a `run_flow` step was written with too: the flow then checks more than that each step was done.
  const checks = steps.some((s) => 'expect' in s && s.expect !== undefined)
  const notes = checks ? flow.notes.filter((n) => n !== NO_EXPECTATION) : flow.notes
  const comment = [flow.comment.split('\n')[0]!, ...notes].join('\n')
  const out = { name: doc.name, ...(doc.appId ? { appId: doc.appId } : {}), ...(flow.viewport ? { viewport: flow.viewport } : {}), steps }
  return { ...flow, steps, notes, comment, yaml: flowToYaml(out, { comment }) }
}

/** The file's warning when nothing is checked beyond each step being done. */
const NO_EXPECTATION = 'Warning: no expectation — the flow checks only that each step could be done'

/** Steps that do something, beyond starting the app. */
const ACTING = new Set<Step['type']>(['tapOn', 'turnOn', 'turnOff', 'tapPoint', 'longPressOn', 'longPressPoint', 'inputText', 'inputSecret', 'pressKey',
  'imeAction', 'swipe', 'scroll', 'openUrl', 'pressButton', 'pinch', 'setOrientation', 'setPosture', 'setNetwork'])

/** What can begin a request a switch right after it cuts off, as `cutsShort` counts a person's. */
const BEGINS_A_REQUEST = new Set<Step['type']>(['tapOn', 'turnOn', 'turnOff', 'tapPoint', 'longPressOn', 'longPressPoint', 'pressKey', 'imeAction', 'swipe', 'scroll', 'pressButton', 'pinch'])

/** Whether going offline, from online, came right after `action`, within the time a person's counts. The steps of one `run_flow` share
 *  its time, so two in a row always did. */
function cutOff(action: AgentStep, next: AgentStep): boolean {
  return !next.unasked && !next.raw.whileOffline && next.raw.at - action.raw.endAt <= CUT_SHORT_MS
}

/** As many steps left out as this, or half of those that act, is called out in the file. */
const MANY_DROPPED = 3

/**
 * The flow the agent's judgement makes of its steps, or why the judgement cannot stand. Only these choices exist — a
 * range, steps left out, an element expected from those offered, a secret's name — so every step is still one the agent
 * did or the device saw (D4). What was left out is never hidden (D5): it is in the file's comment and in `notes`.
 * Refused: a step number out of the list, a step past where its `run_flow` failed, an expectation not offered, and a flow
 * that does nothing but start the app.
 */
export function agentFlow(steps: readonly AgentStep[], j: AgentJudgement, opts: { appId?: string; viewport?: Viewport } = {}): { ok: true; flow: AgentFlow } | { ok: false; refusals: JudgementRefusal[] } {
  const refusals: JudgementRefusal[] = []
  const n = steps.length
  const inList = (k: number) => Number.isInteger(k) && k >= 1 && k <= n
  const from = j.from ?? 1
  const to = j.to ?? n
  // Before anything walks the range: `to` is the agent's number, and a huge one would be walked (CodeRabbit, #1244).
  if (!inList(from) || !inList(to) || from > to) return { ok: false, refusals: [{ reason: 'bad-range' }] }
  for (const k of j.drop ?? []) if (!inList(k)) refusals.push({ step: k, reason: 'out-of-range' })
  const dropped = new Set(j.drop ?? [])
  const kept = (k: number) => k >= from && k <= to && !dropped.has(k)
  for (let k = from; k <= to; k++) if (kept(k) && steps[k - 1]?.failed) refusals.push({ step: k, reason: 'failed-block' })
  const expectAfter = new Map<number, Selector[]>()
  for (const e of j.expect ?? []) {
    const c = inList(e.step) ? steps[e.step - 1]!.expectable?.[e.candidate] : undefined
    if (!c || !kept(e.step)) { refusals.push({ step: e.step, reason: 'no-candidate' }); continue }
    expectAfter.set(e.step, [...(expectAfter.get(e.step) ?? []), c.selector])
  }
  const names = new Map<number, string>()
  for (const s of j.secrets ?? []) {
    if (!inList(s.step) || !steps[s.step - 1]!.secret) refusals.push({ step: s.step, reason: 'not-secret' })
    else if (!isSecretName(s.name)) refusals.push({ step: s.step, reason: 'bad-secret-name' })
    else names.set(s.step, s.name)
  }
  if (refusals.length) return { ok: false, refusals }

  const chosen: Array<{ k: number; s: CapturedStep }> = []
  for (let k = from; k <= to; k++) if (kept(k)) chosen.push({ k, s: steps[k - 1]! })
  // Manual's export first, on the steps alone: an expectation between a swipe and the tap after it would stop the swipe
  // from becoming the scroll it was for (pre-PR review).
  const captured = toFlowSteps(chosen.map((c) => c.s))
  // The agent's names for its secrets, over the ones `toFlowSteps` numbered. One name, one value: two fields given the
  // same name would be typed the same thing, so a name already holding another value is refused (pre-PR review).
  const secrets: Record<string, string> = {}
  const taken: JudgementRefusal[] = []
  captured.steps.forEach((s, i) => {
    if (s.step?.type !== 'inputSecret') return
    const own = names.get(chosen[i]!.k)
    const value = captured.secrets[s.step.name]!
    const name = own ?? s.step.name
    if (name in secrets && secrets[name] !== value) taken.push({ step: chosen[i]!.k, reason: 'secret-name-taken' })
    secrets[name] = value
    if (own) captured.steps[i] = { ...s, step: { ...s.step, name } }
  })
  if (taken.length) return { ok: false, refusals: taken }
  const withExpects = captured.steps.flatMap((s, i) => [s, ...(expectAfter.get(chosen[i]!.k) ?? [])
    .map((selector): CapturedStep => ({ raw: s.raw, step: { type: 'assertVisible', selector } }))])
  const withExpectsFrom = captured.steps.flatMap((_, i) => [chosen[i]!.k, ...(expectAfter.get(chosen[i]!.k) ?? []).map(() => chosen[i]!.k)])
  const flowStepsOut = flowSteps({ ...captured, steps: withExpects }, opts)
  // `flowSteps` drops the steps that say nothing and adds the clear-state and launch right after a leading clear-state,
  // or first: so the added ones are the gap between what was said and what came out.
  const saidFrom = withExpectsFrom.filter((_, i) => withExpects[i]!.step !== null)
  const added = Array<null>(flowStepsOut.length - saidFrom.length).fill(null)
  const origins = withExpects.find((s) => s.step !== null)?.step?.type === 'clearState'
    ? [saidFrom[0]!, ...added, ...saidFrom.slice(1)]
    : [...added, ...saidFrom]
  // Before the switch added below, which is no more something done than the launch is.
  if (!flowStepsOut.some((s) => ACTING.has(s.type))) return { ok: false, refusals: [{ reason: 'nothing-done' }] }
  // A range that begins offline says so, where Manual's does: before the flow's own launch, so the app starts offline, or
  // after the one the flow adds. By where the range begins, not by the first step kept: a switch the agent left out of it
  // was left out on purpose.
  const begins = steps[from - 1]!
  const startsOffline = begins.raw.whileOffline === true && begins.step?.type !== 'setNetwork'
  if (startsOffline) {
    const start = flowStepsOut.findIndex((s) => s.type !== 'clearState')
    const at = captured.launchAdded ? start + 1 : start
    flowStepsOut.splice(at, 0, { type: 'setNetwork', network: 'offline' })
    origins.splice(at, 0, null)
  }
  const cutShort = flowStepsOut.flatMap((s, i) => {
    const next = flowStepsOut[i + 1]
    const [k, n] = [origins[i], origins[i + 1]]
    return BEGINS_A_REQUEST.has(s.type) && next?.type === 'setNetwork' && next.network === 'offline' && k != null && n != null && cutOff(steps[k - 1]!, steps[n - 1]!) ? [i] : []
  })

  const notes: string[] = []
  const failedBefore = new Set(j.failedBefore ?? [])
  const label = (k: number) => `#${k}`
  const outOfRange = steps.map((_, i) => i + 1).filter((k) => k < from || k > to)
  if (outOfRange.length) notes.push(`Outside the range (${from}–${to}): ${outOfRange.map(label).join(', ')}`)
  const droppedList = [...dropped].sort((a, b) => a - b)
  const afterFailure = droppedList.filter((k) => failedBefore.has(k))
  const byAgent = droppedList.filter((k) => !failedBefore.has(k))
  if (byAgent.length) notes.push(`Left out by the agent: ${byAgent.map(label).join(', ')}`)
  if (afterFailure.length) notes.push(`Left out after they failed in an earlier Verify (dropped-after-verify-failure): ${afterFailure.map(label).join(', ')}`)
  // As exported: a swipe that became `scroll { until }` is not fragile any more.
  const fragile = chosen.flatMap((c, i) => (captured.steps[i]!.fragile && captured.steps[i]!.step?.type !== 'scroll' ? [`${label(c.k)} ${captured.steps[i]!.fragile}`] : []))
  if (startsOffline) notes.push(`Starts offline, as the device was at ${label(from)}`)
  const itself = chosen.filter((c) => (c.s as AgentStep).unasked).map((c) => label(c.k))
  if (itself.length) notes.push(`The network changed without a switch by the agent (a reset, a boot or the device itself): ${itself.join(', ')}`)
  if (fragile.length) notes.push(`Fragile: ${fragile.join(', ')}`)
  const mismatched = chosen.filter((c) => (c.s as AgentStep).mismatch).map((c) => label(c.k))
  const withheld = chosen.filter((c) => (c.s as AgentStep).withheld)
  const renamed = withheld.filter((c) => c.s.step !== null).map((c) => label(c.k))
  const hidden = withheld.filter((c) => c.s.step === null).map((c) => label(c.k))
  if (renamed.length) notes.push(`Not named by an element whose name holds a typed secret: ${renamed.join(', ')}`)
  if (hidden.length) notes.push(`Left out, a step holding a typed secret: ${hidden.join(', ')}`)
  if (mismatched.length) notes.push(`The touch was seen to hit another element than the agent named: ${mismatched.join(', ')}`)
  const blocks = [...new Set(chosen.flatMap((c) => ((c.s as AgentStep).origin === 'agent-step' ? [(c.s as AgentStep).block!] : [])))]
  if (blocks.length) notes.push(`Written by the agent (run_flow), not observed: ${blocks.length} block${blocks.length === 1 ? '' : 's'}`)
  // An expectation it already showed proves nothing about the touch, so it is not counted (`expectedFor`'s `before`).
  const realExpects = (j.expect ?? []).filter((e) => !steps[e.step - 1]!.expectable![e.candidate]!.warnings.includes('before'))
  if (realExpects.length === 0) notes.push(NO_EXPECTATION)
  const acting = steps.filter((s) => s.step && ACTING.has(s.step.type)).length
  if (dropped.size >= MANY_DROPPED || (acting > 0 && dropped.size * 2 >= acting)) notes.push(`Warning: ${dropped.size} of ${n} steps left out`)
  const header = [`Captured from an AI agent's session over MCP${j.attempt ? `, verified on try ${j.attempt}` : ''}: ${n} steps recorded.`, ...notes]
  // The screen the points were made on, only where a step touches one: a selector finds its element on any screen.
  const viewport = opts.viewport && firstPointStep({ steps: flowStepsOut }) >= 0 ? { viewport: opts.viewport } : {}
  const yaml = flowToYaml({ name: j.name, ...(opts.appId ? { appId: opts.appId } : {}), ...viewport, steps: flowStepsOut }, { comment: header.join('\n') })
  return { ok: true, flow: { steps: flowStepsOut, yaml, secrets, notes, comment: header.join('\n'), origins, cutShort, ...viewport } }
}
