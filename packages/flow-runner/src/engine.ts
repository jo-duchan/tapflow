import { Pace, positions, TRANSITION_MS, type LastAction } from './pace.js'
import type { UIElement } from '@tapflowio/agent-core'
import type { ChromePayload, LaunchApplied, LaunchOptions, NetworkStatePayload, ReachResult } from '@tapflowio/protocol'
import { EXPECTING_STEPS, type Flow, type InElement, type KeyModifier, type NetworkPosition, type Selector, type Step, type ScrollDirection, type Viewport } from './schema.js'
import {
  cameLate, describeAnchor, elementAt, effectPending, EffectWatch, judgeEffect, looksByShape, NumberMoves, observeEffect, unmetAnchors,
  type EffectAnchor, type EffectVerdict, type ShapeLook, type StepExpect, type TouchReads,
} from './effect.js'
import { matchSelector } from './selector.js'
import { AIMED, contains, holds, sameBox, sitsIn } from './capture/match.js'
import { controlIn, controlSelectors, onOff, pressedAgain, REACH_AGREE, sameFrame, type Pressed } from './controls.js'
import { FlowNetwork, LOST } from './network.js'
import { HOST_CPU_TIMEOUT_MS, type StepLoad } from './stepLoad.js'
import { exactUntil, selectorFor, suggestSelectors, type SelectorSuggestion } from './suggest.js'
import { DeviceLacksError, EnvironmentStepError, isEnvironmentStepFailure, markEnvironmentFailure, TransientQueryError } from './errors.js'
import {
  InputRefusedError, InputUnconfirmedError, RelayClosedError, RelayUnavailableError, RequestTimeoutError, SessionEndedError,
  SessionLeftError, SessionUnavailableError,
} from './sessionErrors.js'

/** Failures the session channel builds from what the relay said, which never quote what was typed. */
const SESSION_FAILURES = [
  SessionEndedError, SessionLeftError, SessionUnavailableError, RelayClosedError, RelayUnavailableError, RequestTimeoutError,
]
import { buttonAvailability } from '@tapflowio/protocol/buttons'
import { IME_ACTION, SELECT_ALL, SELECT_ALL_REFUSED, selectAllRefused, unavailableButton, unavailableButtonMessage } from './platformCheck.js'
import { changedTwice, progress, selfChange, type Progress } from './scrollProgress.js'
import type { FieldRead } from './uiTreeRead.js'

/** Two fingers, each `[x, y]` normalized 0-1. */
export type PinchFingers = [[number, number], [number, number]]

// Transport-agnostic device surface the engine drives (DIP): the relay-backed
// implementation lives in RelayDriver, tests use fakes, and mcp-server adapts
// its own client. All coordinates are normalized 0-1.
export interface FlowDriver {
  // Optional AbortSignal so a stalled query can't block the poll loop past the step deadline.
  queryUITree(signal?: AbortSignal): Promise<UIElement[]>
  tap(x: number, y: number): Promise<void>
  /** `holdMs`: the finger stays at `to` before it lifts, so the content stops there instead of gliding on (a drag).
   *  A driver that ignores it swipes as before. */
  swipe(from: [number, number], to: [number, number], durationMs: number, holdMs?: number): Promise<void>
  /** `replace`: the step replaces what the field holds; the engine has already sent its select-all (#1404). */
  inputText(text: string, replace?: boolean): Promise<void>
  /** `modifiers` are held while the key is pressed; absent for a plain press. */
  pressKey(code: string, modifiers?: KeyModifier[]): Promise<void>
  openUrl(url: string): Promise<void>
  /**
   * With options, the app is started fresh with them, or the launch fails; they are never dropped (#1047). Resolves to
   * the names applied, which can include the relay's per-app defaults; `void` keeps a driver that predates it valid.
   */
  launchApp(options?: LaunchOptions): Promise<LaunchApplied | void>
  clearState(appId: string): Promise<void>
  /** The screen as image bytes. `Uint8Array` so a browser host can implement it; a Node one returns a `Buffer`. */
  screenshot(signal?: AbortSignal): Promise<Uint8Array>
  pressButton(name: string): Promise<void>
  /** Press at a point, hold it for `durationMs`, release. */
  longPress(x: number, y: number, durationMs: number): Promise<void>
  /** Two fingers from `start` to `end` over `durationMs`, moving in steps rather than jumping. */
  pinch(start: PinchFingers, end: PinchFingers, durationMs: number): Promise<void>
  /**
   * The device's chrome, waiting up to `timeoutMs` for one to arrive; `null` when none did. Optional: only an iOS
   * `pressButton` other than home needs it, and a driver without it runs those flows unchecked, as before.
   */
  chrome?(timeoutMs: number): Promise<ChromePayload | null>
  /**
   * Turn the device to `orientation` and resolve once its chrome says so, sending nothing when it already does.
   * Rejects with a `DeviceLacksError` when the device does not report which way it is held.
   */
  setOrientation(orientation: 'portrait' | 'landscape', timeoutMs: number): Promise<void>
  /**
   * Put the device in its most closed (`folded`) or most open (`unfolded`) posture and resolve once it reports being
   * there. Rejects with a `DeviceLacksError` when the device has no postures.
   */
  setPosture(posture: 'folded' | 'unfolded', timeoutMs: number): Promise<void>
  /**
   * Take the device offline or bring it back, and resolve to what it answers. The driver judges nothing: `available:
   * false` is an answer, and `FlowNetwork` reads it. Optional, for a driver written before it: a flow with a
   * `setNetwork` then fails as the environment's.
   */
  setNetwork?(offline: boolean): Promise<NetworkStatePayload>
  /** How many times this device has been reported back online by itself (`enforcement-lost`). It is told unasked, and
   *  the next answer hides it, so it is counted rather than read from the latest state. */
  networkLost?(): number
  /**
   * Where touches meant for elements land, judged by the device rather than by a frame's centre (#1125). Points are in
   * the app's interface, as a selector's centre is. Optional: a driver without it taps the centre, and the step says
   * the tap was not checked.
   */
  reach?(targets: UIElement[], signal?: AbortSignal): Promise<ReachResult[]>
  /** The focused field, for `assertField` (#1486); `undefined` when this host cannot ask. Optional: a driver written
   *  before it runs every other step, and an `assertField` fails as the environment's. */
  readField?(signal?: AbortSignal): Promise<FieldRead | undefined>
  /** The CPU use of the machine the device runs on, 0-100, or `undefined` when nothing says. Asked once, of a step that
   *  failed, and waited for `HOST_CPU_TIMEOUT_MS` at most. Optional. */
  hostCpu?(): Promise<number | undefined>
}

export interface EngineOptions {
  defaultTimeoutMs?: number
  /**
   * The last action an earlier run on the same session sent (its `FlowResult.lastAction`, or the time a client's own
   * input was answered), on `clock`'s base: a touch made right after it waits out the screen it may have opened, as one
   * in the same run does (#1524). An MCP `tap` is a run of its own on every call.
   */
  lastAction?: LastAction
  /**
   * The most a step waits between two reads of the screen (default 500 ms). A check of a condition — an element shown or
   * gone, a field's value, a touch's effect — is asked again sooner when reads are fast: twice the last read that
   * succeeded, never under 100 ms (`Pace`, #1505 E). A wait that compares reads to learn the screen held still uses the
   * whole interval.
   */
  pollIntervalMs?: number
  /**
   * Capture the screen a passed flow ends on (`lastScreenshot`): the evidence that "passed" means what it says — a
   * login flow that passed shows the screen it logged in to. Off by default, because it costs a screenshot per flow;
   * the CLI turns it on while it is recording the run.
   */
  captureLastScreen?: boolean
  /** Told as each step starts and ends — the run's video marks its timeline with them. Must not throw. */
  /** `label`, on a step's start, is its name as watchers may see it (`activityLabel`). */
  onStep?: (mark: { index: number; name: string; phase: 'start' | 'end'; status?: 'passed' | 'failed'; label?: string }) => void
  /**
   * The device's platform (`ios`, `android`). With it, a flow pressing a button the device lacks is refused before its
   * first step instead of answered with a press that did nothing (`failedBeforeRun`). Without it, nothing is checked.
   */
  platform?: string
  /**
   * Name each element a `tapOn`, a `longPressOn`, or a `turnOn` / `turnOff` that pressed touched the way Flow Capture names a person's touch (`selectorFor`), on
   * the screen the step found it in (`StepResult.named`). For MCP Flow Capture's Verify, which names an agent's taps from
   * a reset device as Manual's Match does; the names are replayed before a flow is saved with them.
   */
  nameTouches?: boolean
  /**
   * The values `inputText: { secret: NAME }` types, by name. Only what the caller chose to give: the CLI the names its
   * `--secret` flags declare, `run_flow` none — a server's own environment holds its relay token, and a flow an agent
   * wrote must not be able to type that into a field it can read back. A flow naming a secret it was not given is
   * refused before its first step. A value is read only when its step runs and appears in no name, label or log.
   */
  secrets?: Readonly<Record<string, string>>
  /**
   * Watch what each touch does (`StepResult.observed`), for Flow Capture's Verify to write into the flow as its `expect`
   * (#1125). Costs a settled read and a confirming read after every touch, so it is for a check a person waits on, not a
   * run.
   */
  observeEffects?: boolean
  /** With `observeEffects`, touches not to watch, as the flow holds them: watching one waits its screen out, and the
   *  request a `setNetwork` right after it is there to cut would be over (`cutShort`). */
  notObserved?: ReadonlySet<Step>
  /** With `observeEffects`, anchors to look for with any number after a touch, by its step as the flow holds it
   *  (`StepResult.byShape`): what another look saw the touch bring, whose number may differ here (#1460). Costs one more
   *  read, and only where one of them came late. */
  judgeByShape?: ReadonlyMap<Step, readonly EffectAnchor[]>
  /**
   * Where the network is left when a flow that switched it ends (default online). `offline` for a host whose caller had
   * the device offline before the flow: `run_flow`.
   */
  networkAfter?: NetworkPosition
  /**
   * The clock the engine's waits read and sleep by: `launchApp`'s wait for the first screen, the wait for a still screen
   * before a point touch or swipe, with `observeEffects` the settled read after each touch and the confirming one after
   * it, and a selector's, an assert's, a field's and an effect's checks, which also time each read by it (#1505 E). A
   * scroll's search keeps the real clock.
   * The real one by default; a test passes one whose `sleep` returns at once, so it never waits in real time.
   */
  clock?: EngineClock
}

/** Time as the engine's waits read it: `now` in milliseconds, and a sleep that moves `now` on by `ms`, or a wait never ends. */
export interface EngineClock {
  now(): number
  sleep(ms: number): Promise<void>
}

export interface StepResult {
  index: number
  name: string
  status: 'passed' | 'failed' | 'skipped'
  durationMs: number
  message?: string
  /** A `tapOn` that matched nothing or several: lines to try instead, from the screen it failed on (B2). Each taps
   *  exactly the element it names on that screen. Absent when nothing on it was close. */
  suggestions?: SelectorSuggestion[]
  /**
   * Whether a touch this step made was checked to reach what it meant to (#1125), on the steps that touch:
   * `verified`, the device said the point reaches the element; `delivered`, a point the flow wrote, which nothing can
   * check; `unchecked`, the device could not judge (`reachNote` says why) and the step touched the element's centre,
   * which something may cover. Absent on a step that touches nothing.
   */
  reach?: 'verified' | 'delivered' | 'unchecked'
  reachNote?: string
  /** On a step with an `expect`: `confirmed`, the screen changed as it did when the flow was made; `failed`, it did not,
   *  and the step failed on it. */
  effect?: 'confirmed' | 'failed'
  /** With `nameTouches`, on a passed `tapOn` or `longPressOn`, or a `turnOn` / `turnOff` that pressed: the element it touched, named as Flow Capture names one on
   *  the screen the step found it in. Absent when no form selects that element alone there. */
  named?: Selector
  /** With `named`, on a `turnOn` / `turnOff`: the name says the control's state, and no other finds it in both. */
  namedByState?: true
  /** With `named`: what a `scroll { until }` before this step searches by, `exactUntil` of the name on the same screen. */
  namedUntil?: Selector
  /** With `observeEffects`, on a touch step: what the touch was seen to do, `null` when nothing that may be an anchor
   *  changed. Absent when the screen could not be read around it. */
  observed?: StepExpect | null
  /** With `judgeByShape`, on its step: the anchors the touch brought with any number. Absent when it brought none. */
  byShape?: ShapeLook[]
  /** On a `turnOn` / `turnOff` whose press reached the device, passed or failed: one that fails after it must not be
   *  touched again by a host with another way to make the touch (Flow Capture's Match). */
  pressed?: true
  /** On a step that failed on its `expect` (#1148): which anchors, and why, for a page to name them and say what to
   *  remove from the flow. Absent on any other failure, an environment one included. */
  anchorFailure?: AnchorFailure
  /** On a failed step: how busy the machine was (`StepLoad`). */
  load?: StepLoad
}

/**
 * Why a step failed on its `expect`. `not-shown`: by the timeout the last screen read still lacked `missing` — every
 * anchor that did not appear and every one that did not go, not only the first the message names. `already`: the
 * screen before the touch looked as the touch leaves it, so the start is wrong rather than an anchor. `expect` is the
 * step's whole, so a page can tell when removing what failed would leave an empty list, which does not load.
 */
export type AnchorFailure =
  | { reason: 'not-shown'; missing: StepExpect; expect: StepExpect }
  | { reason: 'already'; expect: StepExpect }

/** What a step that touches learned about its touch, for its `StepResult`. */
interface StepReport {
  reach?: StepResult['reach']
  reachNote?: string
  /** The screen read just before the touch: what its effect is judged against. */
  screen?: UIElement[]
  /** The element a selector touch went to: what tells a dialog it closed from a toast that went on its own. */
  touched?: UIElement
  /** How long the touch waited for the screen to stop sliding in (`TRANSITION_MS`): not the selector's to spend. */
  transitionWaitMs?: number
  /** A `turnOn` / `turnOff` that found it so already, and pressed nothing. */
  already?: true
  /** A `turnOn` / `turnOff` that pressed its control, whatever came of it. */
  pressed?: true
  /** The screen that showed it turned, and the control on it: what tells a name that says the state. */
  turned?: { tree: UIElement[]; control: UIElement }
  effect?: StepResult['effect']
  observed?: StepExpect | null
  byShape?: ShapeLook[]
}

export type { SelectorSuggestion }

export interface FlowResult {
  name: string
  file?: string
  status: 'passed' | 'failed'
  steps: StepResult[]
  durationMs: number
  failureMessage?: string
  failureScreenshot?: Uint8Array
  /** The screen a passed flow ended on, when `captureLastScreen` asked for it and it could be taken. */
  lastScreenshot?: Uint8Array
  /**
   * A screenshot was tried — at the failure, or the last screen asked for — and none came (it timed out or the read
   * failed). Absent when none was tried (a flow refused before its first step), so a record never says "the device
   * did not take one" of a flow that never asked.
   */
  screenshotMissed?: true
  /** With `observeEffects`, on a flow that touches points: the screen it ran on, for Flow Capture to pin them to. */
  viewport?: Viewport
  /**
   * Which side failed: 'environment' for relay/agent/session-level causes (the CLI
   * exits 2), 'product' for selector, assertion and other failures (exit 1). Present
   * exactly when status is 'failed'. The engine is what classifies, so consumers
   * (CLI, MCP) never branch on prose.
   */
  failureKind?: 'environment' | 'product'
  /**
   * The flow was refused before any step reached the device, because of what the flow asks for — a button this
   * device lacks. Environmental for the exit code, but **the device is not suspect**: a `--parallel` worker leaves a
   * device after an environment failure, and must not leave a healthy one over a flow that could never run on it.
   */
  failedBeforeRun?: true
  /**
   * A step asked for something this device cannot do (`DeviceLacksError`) — a posture on a device that does not
   * fold. Environmental, and like `failedBeforeRun` it does not make the device suspect.
   */
  deviceLacks?: true
  /** The flow switched the network, and this is where the run put it back to. Absent when there was nothing to put back. */
  networkRestored?: NetworkPosition
  /**
   * The flow switched the network and it could not be put back: why. **The flow's own status stands** — what it checked
   * was checked — but the device may still be offline, so nothing else should be run on it.
   */
  networkNotRestored?: string
  /**
   * The last action this run sent and the last move it saw, or the ones it was given (`EngineOptions.lastAction`), for
   * the next run on the session to pick up. Not for a report: it holds a whole screen.
   */
  lastAction?: LastAction
}

/** Steps that only read the device: not an action a touch after them waits out (`Pace.acted`). */
const CHECK_STEPS: ReadonlySet<Step['type']> = new Set(['assertVisible', 'assertNotVisible', 'assertField'])
/** Steps that call `Pace.acted` and judge their `expect` themselves: they read the screen again after their touch, or make none. */
const SELF_PACED: ReadonlySet<Step['type']> = new Set(['turnOn', 'turnOff'])

const DEFAULT_TIMEOUT_MS = 10_000
const DEFAULT_POLL_INTERVAL_MS = 500
const FAILURE_SCREENSHOT_TIMEOUT_MS = 10_000
/** Shorter than a failure's: a passed flow is waited on by the next one, and this is evidence, not diagnosis. */
const LAST_SCREEN_TIMEOUT_MS = 5_000
const MAX_TIMER_MS = 2_147_483_647

// scroll direction = where the user wants to reveal more content, so the
// finger gesture goes the opposite way (scroll down → swipe up).
const SCROLL_GESTURES: Record<ScrollDirection, { from: [number, number]; to: [number, number] }> = {
  down: { from: [0.5, 0.7], to: [0.5, 0.3] },
  up: { from: [0.5, 0.3], to: [0.5, 0.7] },
  right: { from: [0.8, 0.5], to: [0.2, 0.5] },
  left: { from: [0.2, 0.5], to: [0.8, 0.5] },
}

const delay = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))
const REAL_CLOCK: EngineClock = { now: () => Date.now(), sleep: delay }
const round4 = (n: number): number => Math.round(n * 10000) / 10000

/** Never rejects and never outlasts its limit: the flow's network is put back only after this. */
async function askHostCpu(driver: FlowDriver): Promise<number | undefined> {
  if (!driver.hostCpu) return undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      driver.hostCpu(),
      new Promise<undefined>((resolve) => { timer = setTimeout(() => resolve(undefined), HOST_CPU_TIMEOUT_MS) }),
    ])
  } catch {
    return undefined
  } finally {
    clearTimeout(timer)
  }
}

async function captureScreenshot(driver: FlowDriver, timeoutMs: number): Promise<Uint8Array | undefined> {
  const controller = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      driver.screenshot(controller.signal),
      new Promise<undefined>((resolve) => {
        timer = setTimeout(() => {
          controller.abort()
          resolve(undefined)
        }, timeoutMs)
      }),
    ])
  } catch {
    return undefined
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}

function describeSelector(sel: Selector): string {
  if (sel.text !== undefined) return `"${sel.text}"`
  const parts: string[] = []
  if (sel.id !== undefined) parts.push(`id="${sel.id}"`)
  if (sel.label !== undefined) parts.push(`label="${sel.label}"`)
  if (sel.role !== undefined) parts.push(`role=${sel.role}`)
  if (sel.index !== undefined) parts.push(`index=${sel.index}`)
  if (sel.exact) parts.push('exact')
  return parts.join(', ')
}

// What a run record and a failure message show. Argument values are shown, since they are what makes this launch
// differ from a plain one; env values never are, because env is where a flow is told to put a secret.
function describeLaunchOptions(opts: LaunchOptions): string {
  const args = Object.entries(opts.arguments ?? {}).map(([k, v]) => `${k}=${JSON.stringify(v)}`)
  const env = Object.keys(opts.env ?? {}).map((k) => `${k}=***`)
  return [...(opts.restart ? ['restart'] : []), ...args, ...(env.length > 0 ? [`env ${env.join(', ')}`] : [])].join(', ')
}

// The step's own options, then the keys the relay's per-app defaults added (names only: their values are not sent
// back, and a run record must not depend on reading the relay's config to be understood). The relay keeps a step name
// to 500 characters, so a launch with dozens of long keys loses the last of them there.
function describeLaunch(options: LaunchOptions | undefined, applied: LaunchApplied | void): string {
  const own = options ? describeLaunchOptions(options) : ''
  const args = applied ? applied.arguments.filter((k) => !Object.hasOwn(options?.arguments ?? {}, k)) : []
  const env = applied ? applied.env.filter((k) => !Object.hasOwn(options?.env ?? {}, k)) : []
  const config = [...args, ...(env.length > 0 ? [`env ${env.join(', ')}`] : [])].join(', ')
  const parts = [own, config ? `config: ${config}` : ''].filter(Boolean).join('; ')
  return parts ? `launchApp(${parts})` : 'launchApp'
}

function describeStep(step: Step): string {
  switch (step.type) {
    case 'clearState': return step.appId ? `clearState(${step.appId})` : 'clearState'
    case 'launchApp': return describeLaunch(step.options, undefined)
    case 'tapOn': return `tapOn(${describeSelector(step.selector)}${describeInside(step.inElement)})`
    case 'turnOn': case 'turnOff': return `${step.type}(${describeSelector(step.selector)})`
    case 'tapPoint': return `tapOn([${step.at.join(',')}])`
    case 'inputText': return `inputText("${step.text}"${step.replace ? ', replace' : ''})`
    case 'inputSecret': return `inputText(secret ${step.name}${step.replace ? ', replace' : ''})`
    case 'pressKey': return `pressKey(${withModifiers(step.modifiers, step.code)})`
    case 'imeAction': return 'imeAction'
    case 'swipe': return `swipe(${step.from} → ${step.to})`
    case 'scroll': return step.until ? `scroll(${step.direction} until ${describeSelector(step.until)})` : `scroll(${step.direction})`
    case 'openUrl': return `openUrl(${step.url})`
    case 'assertVisible': return `assertVisible(${describeSelector(step.selector)}${step.checked === undefined ? '' : `, ${onOff(step.checked)}`})`
    case 'assertNotVisible': return `assertNotVisible(${describeSelector(step.selector)})`
    case 'assertField': return `assertField(${JSON.stringify(step.value)}${step.exact === false ? ', part' : ''}${step.id !== undefined ? `, id ${step.id}` : ''})`
    case 'pressButton': return `pressButton(${step.name})`
    case 'longPressOn': return `longPressOn(${describeSelector(step.selector)}${describeInside(step.inElement)}, ${step.durationMs}ms)`
    case 'longPressPoint': return `longPressOn([${step.at.join(',')}], ${step.durationMs}ms)`
    case 'pinch': return `pinch(${Array.isArray(step.on) ? `[${step.on.join(',')}]` : describeSelector(step.on)}, ×${step.scale})`
    case 'setOrientation': return `setOrientation(${step.orientation})`
    case 'setPosture': return `setPosture(${step.posture})`
    case 'setNetwork': return `setNetwork(${step.network})`
  }
}

/**
 * A step's name as the watchers of a session may see it (A2) — the whole team, live. Unlike `describeStep`, which
 * JUnit, video marks and `run_flow`'s results keep using, it drops what a flow types (`inputText`), the URL it opens
 * (a deep link can carry a token) and a key that types a character. Keep the key rule in step with the relay's
 * `keyForWatchers`.
 */
export function activityLabel(step: Step): string {
  switch (step.type) {
    case 'inputText': return `inputText (${[...step.text].length} chars)`
    case 'inputSecret': return 'inputText (secret)'
    case 'openUrl': return 'openUrl'
    // What a field should hold is what the flow typed into it, so it is hidden as `inputText`'s text is.
    case 'assertField': return `assertField (${[...step.value].length} chars)`
    // The modifiers stay: a shortcut names no secret, and the character under it is hidden as before.
    case 'pressKey': return `pressKey(${withModifiers(step.modifiers, typesCharacter(step.code) ? 'character' : step.code)})`
    default: return describeStep(step)
  }
}

function withModifiers(modifiers: readonly string[] | undefined, key: string): string {
  return modifiers?.length ? `${modifiers.join('+')}+${key}` : key
}

function typesCharacter(code: string): boolean {
  return /^(Key[A-Z]|Digit\d|Numpad\d|Numpad(Add|Subtract|Multiply|Divide|Decimal|Comma|Equal|ParenLeft|ParenRight|Hash|Star)|Space|Minus|Equal|Bracket(Left|Right)|Backslash|Semicolon|Quote|Backquote|Comma|Period|Slash|IntlBackslash|IntlRo|IntlYen)$/.test(code)
    || code.length === 1
}

function normalizeTimeoutMs(value: number, label: string): number {
  if (!Number.isFinite(value) || value <= 0 || value > MAX_TIMER_MS) {
    throw new EnvironmentStepError(`${label} must be a positive finite duration no greater than ${MAX_TIMER_MS}ms`)
  }
  const rounded = Math.round(value)
  if (rounded <= 0) {
    throw new EnvironmentStepError(`${label} must be at least 1ms (got ${value}ms, which rounds to 0ms)`)
  }
  return rounded
}

export { matchSelector } from './selector.js'

class StepFailure extends Error {
  suggestions?: SelectorSuggestion[]
  anchorFailure?: AnchorFailure
}

// Query the tree, surfacing a transient failure (foreground race, idle timeout, agent/network blip)
// so the polling caller keeps waiting until its deadline. Permanent failures propagate and fail now.
// The query is bounded by an AbortSignal set to the remaining deadline so a stalled response can't
// block the loop past the step's timeout.
async function queryOrRetry(
  driver: FlowDriver,
  deadline: number,
  clock: EngineClock = REAL_CLOCK,
): Promise<{ tree: UIElement[] } | { transient: TransientQueryError }> {
  const signal = AbortSignal.timeout(Math.max(1, deadline - clock.now()))
  try {
    return { tree: await driver.queryUITree(signal) }
  } catch (e) {
    if (e instanceof TransientQueryError) {
      if (signal.aborted) cutAtDeadline.add(e)
      return { transient: e }
    }
    throw e
  }
}

/** Queries this runner cut off itself because the step's deadline came, not because anything failed. */
const cutAtDeadline = new WeakSet<TransientQueryError>()

/** A query cut off at the deadline does not replace a real error seen before it. */
function latestError(prev: TransientQueryError | undefined, next: TransientQueryError): TransientQueryError {
  return prev && cutAtDeadline.has(next) ? prev : next
}

function withLastError(base: string, lastError: TransientQueryError | undefined): string {
  return lastError ? `${base} (last query error: ${lastError.message})` : base
}

function queryDeadlineFailure(base: string, lastError: TransientQueryError | undefined): Error {
  const message = withLastError(base, lastError)
  return lastError
    ? new EnvironmentStepError(message, { cause: lastError })
    : new StepFailure(message)
}

// The single place a poll loop gives up at its deadline. A trailing transient
// blip must not turn a product miss into an environment failure: when a tree
// was seen, the element genuinely never matched, so the deadline stays a
// StepFailure (product). Both exits — the direct check and the wait below —
// go through here, since timing decides which one fires and they must agree.
//
// A query this runner cut off at the deadline is left out of a product failure's message: it names nothing that went
// wrong, and read as `last query error: … aborted due to timeout` it sent people after the agent when the selector
// simply never matched. With no tree seen it stays: then the query never answering is the finding.
function deadlineError(base: string, lastError: TransientQueryError | undefined, sawTree: boolean): Error {
  if (!sawTree) return queryDeadlineFailure(base, lastError)
  return new StepFailure(withLastError(base, lastError && cutAtDeadline.has(lastError) ? undefined : lastError))
}

async function waitForNextPoll(
  deadline: number, gapMs: number, base: string, lastError: TransientQueryError | undefined, sawTree: boolean,
  clock: EngineClock = REAL_CLOCK,
): Promise<void> {
  const remaining = deadline - clock.now()
  if (remaining <= 0) throw deadlineError(base, lastError, sawTree)
  await clock.sleep(Math.min(gapMs, remaining))
  if (clock.now() >= deadline) throw deadlineError(base, lastError, sawTree)
}

/**
 * Where to touch the element `sel` names (#1125): the point the device says reaches it, not its frame's centre, which a
 * tab bar, a floating button or a scrim can cover — measured, a row's centre under a tab bar was the next tab's button,
 * and the tap passed. A reach must agree twice running before it is used: a list still settling from a swipe moves the
 * point between reads. Covered, off screen or not the element read: the selector is resolved again until its timeout,
 * then the step fails saying which. A device that cannot judge gets the centre, and the step says so.
 *
 * `found` is the element when the caller has just found it in `report.screen`: searching again with what that left of
 * the wait would be cut off before a slow device answers, and call an element just seen missing.
 */
async function touchPoint(
  driver: FlowDriver, sel: Selector, timeoutMs: number, pace: Pace, report: StepReport, freshScreen = false, found?: UIElement,
): Promise<[number, number]> {
  const clock = pace.clock
  let deadline = clock.now() + normalizeTimeoutMs(sel.timeoutMs ?? timeoutMs, 'selector timeout')
  const centre = (e: UIElement): [number, number] => [round4(e.frame.x + e.frame.width / 2), round4(e.frame.y + e.frame.height / 2)]
  // The read the element was found in is the screen before the touch, which its effect is judged against.
  // Whether the loop asked the device again without reading the screen (a blip, or a quiet answer after a blocked one):
  // the screen before the touch is then as old as those retries, seconds on a slow device.
  let unread = false
  const seen = (tree: UIElement[]) => { report.screen = tree; unread = false }
  // A check that ignores numbers is judged against that screen (#1148 B1): one gone stale over retries lets a count the
  // step before moved meanwhile pass for this touch's doing (review of #1148 B1). Read it again then, and only then — a
  // touch that went through first time costs nothing. A read that fails leaves no screen, which fails such a check as
  // the environment's rather than judging it against an old one.
  // Returns the element as the screen read again shows it, since it can have moved meanwhile; the element unchanged when
  // nothing was read (CodeRabbit on #1462). A screen that does not show it exactly once has it found again as the first
  // read did, which waits for one and refuses several: the device can still reach the old one at its old frame
  // (CodeRabbit on #1462, round 3).
  const refresh = async (): Promise<UIElement> => {
    if (!freshScreen || !unread) return el
    let tree: UIElement[]
    try {
      // Bounded on its own: the selector's deadline may be spent by now (CodeRabbit on #1462).
      tree = await timed.queryUITree(AbortSignal.timeout(Math.max(REACH_FLOOR_MS, deadline - clock.now())))
    } catch (e) {
      if (!(e instanceof TransientQueryError)) throw e
      delete report.screen
      return el
    }
    seen(tree)
    const found = matchSelector(tree, sel)
    if (found.length === 1) return found[0]!
    return resolveOne(timed, { ...sel, timeoutMs: Math.max(1, deadline - clock.now()) }, timeoutMs, pace, seen)
  }
  // Whether two points it was reached at ever disagreed. Without that, a reachable last answer means the device was too
  // slow to answer twice in time, not that anything moved: Food Truck's points agreed on every read (a reach 1.7–2.1 s,
  // a tree read up to 3.4 s), and the step said "kept moving".
  let moved = false
  // How long the last reach and the last read of the screen took: either can be what ran the step out of time (Food
  // Truck: a reach 1.7–2.1 s, a read up to 3.4 s), and the message names both.
  let answerMs = 0
  let readMs = found ? pace.readMs : 0
  // The last tree query alone, not the whole selector wait: an element that showed up late after quick reads would
  // otherwise read as one slow read (CodeRabbit on #1163). A query cut off by the deadline counts as long as it ran.
  const timed = new Proxy(driver, {
    get(target, prop, receiver) {
      if (prop === 'queryUITree') {
        return async (signal?: AbortSignal) => {
          const at = clock.now()
          try { return await target.queryUITree(signal) } finally { readMs = clock.now() - at }
        }
      }
      const v: unknown = Reflect.get(target, prop, receiver)
      return typeof v === 'function' ? (v as (...a: unknown[]) => unknown).bind(target) : v
    },
  })
  const blocked = (r: ReachResult): string => r.state === 'reachable'
    ? moved ? `${describeSelector(sel)} kept moving, so no touch could be placed on it`
      : `${describeSelector(sel)} was reached, but the device answered too slowly to confirm the point before the timeout (a reach took ${(answerMs / 1000).toFixed(1)} s, a read of the screen ${(readMs / 1000).toFixed(1)} s)`
    : r.state === 'occluded' ? `${describeSelector(sel)} is covered${r.by ? ` by ${r.by}` : ''}: a touch on it would land on that instead`
    : r.state === 'offscreen' ? `${describeSelector(sel)} is not on the screen`
    : `${describeSelector(sel)} was not where the screen was read (${r.state === 'missing' ? r.candidates : 0} near it)`
  let el = found ?? await resolveOne(timed, sel, timeoutMs, pace, seen)
  // Not while the screen it was found on may still be sliding in: iOS drops the touch (`TRANSITION_MS`). Once, as one
  // sleep: a screen that never stops (a carousel) costs one window, and Android's frames in flight are what the reach
  // rounds below are for. The selector's wait moves back by as much, so a short timeout is not spent here, and the element
  // is found again, since it can have moved meanwhile.
  // That read starts a read's length before the window ends rather than after it: on an emulator a read is ~340 ms, as
  // long as the sleep itself (Compose tab switch, 2026-12-22). Not skipped, though the reach rounds see a frame that moved:
  // reach knows an element by its identifier alone, which Android rows share (`android:id/title`), and the read is also
  // the screen before the touch that `expect`, Verify's effects and capture judge by (design review). A read quicker than
  // the last still leaves the touch inside the window, so what is left of it is slept out after. On Android that read can
  // catch a frame in flight, which the reach rounds then ask about; a device that cannot be asked reads after the window,
  // as does a step the reach rounds leave unchecked when that read found the element somewhere the first did not
  // (`readInWindow`, review of A): one in the same place at both reads is not sliding, and the read after the window is
  // ~340 ms on an emulator (a reach `unknown`, a Compose button under a wrapper, paid it twice).
  const touchAt = pace.touchAt(report.screen)
  const early = touchAt === undefined ? 0 : touchAt - clock.now()
  let readInWindow = false
  if (early > 0) {
    const ahead = driver.reach ? Math.max(0, early - readMs) : early
    const first = el.frame
    // The whole window goes back on the selector's wait first, as when the read came after it: a read inside the window
    // that misses (a transient) still has the polls after it that it had then (CodeRabbit on #1532).
    deadline += early
    report.transitionWaitMs = (report.transitionWaitMs ?? 0) + early
    await clock.sleep(ahead)
    el = await resolveOne(timed, { ...sel, timeoutMs: Math.max(found ? readFloor(pace) : 1, deadline - clock.now()) }, timeoutMs, pace, seen)
    readInWindow = ahead < early && !sameFrame(el.frame, first)
    const rest = touchAt! - clock.now()
    if (rest > 0) await clock.sleep(rest)
  }
  // Found again after the window for a touch nothing will confirm, with at least the floor `refresh` has: the reach rounds
  // can have spent the selector's wait, and a 1 ms read is cut off before it answers (CodeRabbit on #1532).
  const findAfterWindow = (): Promise<UIElement> =>
    resolveOne(timed, { ...sel, timeoutMs: Math.max(REACH_FLOOR_MS, deadline - clock.now()) }, timeoutMs, pace, seen)
  if (!driver.reach) {
    report.reach = 'unchecked'
    report.reachNote = 'this driver cannot ask where a touch lands'
    report.touched = el
    return centre(el)
  }
  let last: [number, number] | undefined
  // The last answer that left the centre unsafe: covered, off the screen, not where it was read, or reached only away
  // from the centre (the centre is then not what the touch reaches). Once the device has said so, its going quiet (a
  // reach cut off, an answer it could not give) is no licence to touch the centre: the step asks until its deadline,
  // then fails on that answer. Only an answer that reaches the element at its centre clears it.
  let lastBlocked: ReachResult | undefined
  const quietFailure = (b: ReachResult): StepFailure => new StepFailure(b.state === 'reachable'
    ? `${describeSelector(sel)} is reached only away from its centre, and the device stopped answering before that point could be confirmed`
    : blocked(b))
  for (;;) {
    let r: ReachResult | undefined
    try {
      // Bounded by the selector's deadline, or an agent that never answers holds the step for the relay's whole reach
      // deadline (15 s and more) after the selector's ran out; never under REACH_FLOOR_MS, or an element that showed up
      // late would be left no time to be asked and tapped unchecked.
      const asked = clock.now()
      ;[r] = await driver.reach([el], AbortSignal.timeout(Math.max(REACH_FLOOR_MS, deadline - clock.now())))
      answerMs = clock.now() - asked
    } catch (e) {
      // A blip between here and the agent (a 502 while it reconnects, a 504) is polled past, as a tree read's is; one
      // that lasts to the deadline leaves the device unable to judge, and the touch goes where it went before reach.
      if (!(e instanceof TransientQueryError)) throw e
      // A failed ask leaves the screen unread whether or not it was the last (CodeRabbit on #1462).
      unread = true
      if (clock.now() >= deadline) {
        if (lastBlocked) throw quietFailure(lastBlocked)
        report.reach = 'unchecked'
        report.reachNote = `the device did not say where a touch lands: ${e.message}`
        el = readInWindow ? await findAfterWindow() : await refresh()
        report.touched = el
        return centre(el)
      }
      await clock.sleep(Math.min(pace.gap, Math.max(0, deadline - clock.now())))
      continue
    }
    if ((!r || r.state === 'unknown') && lastBlocked) {
      if (clock.now() >= deadline) throw quietFailure(lastBlocked)
      unread = true
      await clock.sleep(Math.min(pace.gap, Math.max(0, deadline - clock.now())))
      continue
    }
    if (!r || r.state === 'unknown') {
      report.reach = 'unchecked'
      report.reachNote = r?.reason ?? 'no answer'
      el = readInWindow ? await findAfterWindow() : await refresh()
      report.touched = el
      return centre(el)
    }
    if (r.state === 'reachable') {
      // Reached at its centre, nothing covers it there, and in the frame the read just before found it in: it held
      // still across two independent reads, as two agreeing reaches show. Neither proves stillness at the touch itself;
      // this samples over a shorter span (read to reach). Away from the centre, a cover sliding in over a still row
      // keeps its frame while the point moves, so that takes the second round (design review).
      const agrees = !!last && Math.abs(last[0] - r.point[0]) < REACH_AGREE && Math.abs(last[1] - r.point[1]) < REACH_AGREE
      if (agrees || (r.atCentre && sameFrame(r.frame, el.frame))) {
        const now = await refresh()
        if (sameFrame(now.frame, el.frame)) {
          report.reach = 'verified'
          // As the screen read last has it: its state can have changed while the device was asked.
          report.touched = now
          return [round4(r.point[0]), round4(r.point[1])]
        }
        // The screen read again shows it elsewhere: the point confirmed is no longer its, so ask again where the element
        // is now (CodeRabbit on #1462).
        el = now
        last = undefined
        continue
      }
      if (last) moved = true
      last = r.point
      lastBlocked = r.atCentre ? undefined : r
    } else {
      last = undefined
      lastBlocked = r
    }
    if (clock.now() >= deadline) throw new StepFailure(blocked(r))
    // A reachable answer is held against the next one, and two points that agree prove the element held still only over
    // the time between them: that waits the whole interval. A cover or an edge is a condition, asked again at the
    // check's gap (#1505 E).
    await clock.sleep(Math.min(r.state === 'reachable' ? pace.cap : pace.gap, Math.max(0, deadline - clock.now())))
    try {
      el = await resolveOne(timed, { ...sel, timeoutMs: Math.max(1, deadline - clock.now()) }, timeoutMs, pace, seen)
      readInWindow = false
    } catch (e) {
      // The read again can run out of what the waiting left it (iOS E2E: a row under a scrim failed as "no element
      // matched … within 0.149s", and as the environment's, since that read saw no tree of its own). The element still
      // on the last screen read is not missing: what stood in the way is, and that is the product's.
      const ranOut = e instanceof StepFailure || (e instanceof EnvironmentStepError && e.cause instanceof TransientQueryError)
      if (ranOut && report.screen && matchSelector(report.screen, sel).length === 1) throw new StepFailure(blocked(r))
      throw e
    }
  }
}

/** Where in an element to touch: what `at` says, or for `turnOn` / `turnOff` the control `controlIn` finds in it. */
type Inside = InElement | { control: true }

const describeInside = (inside: Inside | undefined): string => !inside || 'control' in inside ? ''
  : 'role' in inside ? `, at its ${inside.role}` : `, at [${inside.fraction.join(',')}]`

/**
 * Where inside the element `sel` names to touch (`at`, A-3): the element is resolved and reached as for any touch —
 * the reach answers for the element, not the point, since no agent can be asked about a point inside one — then the
 * point is placed in the tree the element was found in: the centre of the one element of the role inside its frame, or
 * a fraction of its frame. That point must hit the element or something inside it, judged by the A-7 rule (an element
 * a person aims at, holding the point and not nested with it, covers it); otherwise asked again until the selector's
 * timeout, then failed naming the cover. A cover the tree does not name is left to the step's `expect`, as for a centre.
 */
async function touchInside(
  driver: FlowDriver, sel: Selector, inside: Inside, timeoutMs: number, pace: Pace, report: StepReport, freshScreen: boolean, found?: UIElement,
): Promise<[number, number]> {
  const clock = pace.clock
  let deadline = clock.now() + normalizeTimeoutMs(sel.timeoutMs ?? timeoutMs, 'selector timeout')
  for (let first = true; ; first = false) {
    const waited = report.transitionWaitMs ?? 0
    try {
      // Later rounds get what is left of the step's wait; the first takes the selector as written, so a failure's
      // suggested lines are the flow's own selector.
      await touchPoint(driver, first ? sel : { ...sel, timeoutMs: Math.max(1, deadline - clock.now()) }, timeoutMs, pace, report, freshScreen, first ? found : undefined)
    } catch (e) {
      // A suggested line is the selector alone (B2): pasted as it is, it would tap the element's centre, which is what
      // `at` is there not to do.
      if (e instanceof StepFailure && e.suggestions) e.suggestions = e.suggestions.map((x) => ({ ...x, yaml: withInside(x.yaml, inside) }))
      throw e
    }
    // The wait for a screen sliding in is not the selector's: moved back here as `touchPoint` moves its own.
    deadline += (report.transitionWaitMs ?? 0) - waited
    const el = report.touched!
    // The read the element was found in. A refresh that failed leaves none and the element as an older read had it,
    // which may have moved: placing a point by that frame in a newer read can land outside it (CodeRabbit on #1517), so
    // the element is found and reached again, as for a cover.
    const tree = report.screen
    const placed = tree ? placeInside(tree, el, inside, sel) : `${describeSelector(sel)}: the screen could not be read to place the touch inside it`
    // Waited out like a cover: a row's trailing control can be laid out a read after the row, or the row be reached at
    // its centre while the part `at` names is still past the screen's edge.
    let blocked: string
    if (typeof placed === 'string') blocked = placed
    else if (placed.point.some((v) => v < 0 || v > 1)) blocked = `${describeSelector(sel)}${describeInside(inside)} is off the screen`
    else {
      // Nesting is judged against the element named, not the smallest hit: a button over the row's end can hold the
      // whole switch it covers. Strictly, with the target itself left out: a button whose centre is over the row is
      // still over it, and the switch `at` names may run past the row's edge.
      const cover = tree!.find((e) => e !== el && e !== placed.target && !sameBox(e, el) && AIMED.has(e.role)
        && (e.label || e.identifier) && contains(e, placed.point) && !holds(el, e) && !holds(e, el))
      // The control is an element of its own, so the device is asked about it too: the row answers for its centre, and
      // what lies over the switch inside the row reads in the tree as one of the row's parts, as a wrapper of it does.
      const over = !cover && 'control' in inside && placed.target ? await coverOf(driver, placed.target) : undefined
      if (!cover && over === undefined) return placed.point
      const by = cover ? cover.label || cover.identifier : over
      blocked = `${describeSelector(sel)}${describeInside(inside)} is covered${by ? ` by ${by}` : ''}: a touch there would land on that instead`
    }
    if (clock.now() >= deadline) throw new StepFailure(blocked)
    await clock.sleep(Math.min(pace.gap, Math.max(0, deadline - clock.now())))
    // Out of time while waiting: say what stood in the way, not that a search given no time found nothing.
    if (clock.now() >= deadline) throw new StepFailure(blocked)
  }
}

/** What the device says covers `el` ('' when it does not name it), or undefined when nothing does or it cannot say. */
async function coverOf(driver: FlowDriver, el: UIElement): Promise<string | undefined> {
  try {
    const r = (await driver.reach?.([el], AbortSignal.timeout(REACH_FLOOR_MS)))?.[0]
    return r?.state === 'occluded' ? r.by ?? '' : undefined
  } catch (e) {
    if (!(e instanceof TransientQueryError)) throw e
    return undefined
  }
}

/** A suggested `tapOn: <selector>` line with `at` put back beside the selector. */
function withInside(line: string, inside: Inside): string {
  if ('control' in inside) return line
  const at = 'role' in inside ? `{ role: ${JSON.stringify(inside.role)} }` : `[${inside.fraction.join(', ')}]`
  const m = /^(\w+): (.*)$/s.exec(line)
  if (!m) return line
  const [, key, sel] = m as unknown as [string, string, string]
  return sel.startsWith('{') ? `${key}: ${sel.replace(/\s*\}$/, `, at: ${at} }`)}` : `${key}: { text: ${sel}, at: ${at} }`
}

/** Where `at` puts the touch in `tree`, or why it cannot be placed there yet. */
function placeInside(
  tree: readonly UIElement[], el: UIElement, inside: Inside, sel: Selector,
): { point: [number, number]; target?: UIElement } | string {
  const f = el.frame
  if ('fraction' in inside) return { point: [round4(f.x + inside.fraction[0] * f.width), round4(f.y + inside.fraction[1] * f.height)] }
  if ('control' in inside) {
    const control = controlIn(tree, el, describeSelector(sel))
    return typeof control === 'string' ? control : { point: centreOf(control), target: control }
  }
  // Read again on every run, so the point follows the layout: right to left, a wider screen, a turn.
  // Not the element itself, nor its copy in a read taken after the one it was found in.
  // The same duplicate rule as capture's (`sameBox`), so a tree capture wrote the role form from is one replay finds
  // it in (CodeRabbit on #1517).
  const inner = tree.filter((e) => e !== el && !sameBox(e, el) && e.role === inside.role && sitsIn(e, el))
  if (inner.length !== 1) {
    return inner.length === 0
      ? `${describeSelector(sel)} has no ${inside.role} inside it`
      : `${describeSelector(sel)} has ${inner.length} ${inside.role} elements inside it, and "at: { role }" needs exactly one`
  }
  return { point: centreOf(inner[0]!), target: inner[0]! }
}

const centreOf = ({ frame: f }: UIElement): [number, number] => [round4(f.x + f.width / 2), round4(f.y + f.height / 2)]

/**
 * How long a control must hold the state asked for, in one place, to be believed on a screen that never stops moving.
 * Twice the window: a page still on its way when it was first read arrives within the first, and has the second to load.
 */
const HELD_MS = 2 * TRANSITION_MS

// `rowLabel` too: Android settings switches share an id and have no label, so only their rows tell two of them apart.
const sameControl = (a: UIElement, b: UIElement): boolean =>
  a.role === b.role && (a.identifier ?? '') === (b.identifier ?? '') && a.label === b.label
  && (a.rowLabel ?? '') === (b.rowLabel ?? '') && sameFrame(a.frame, b.frame)

/**
 * Whether a control read in the state asked for may be believed, for a step that has not pressed it: a `turnOn` that
 * finds it on, an `assertVisible` with `checked`. A page just opened can still show the one before it, or its switch
 * before the stored value is in, and nothing sent after it waits out the last change as a touch does. So the screen must
 * have been quiet for `TRANSITION_MS` since the last action, whatever it shows, not as `touchAt` counts: a screen that has
 * not changed yet is the one to doubt. One where something always moves (a carousel, a progress bar) never goes quiet,
 * so there the control itself holding still for `HELD_MS` is what ends it.
 */
class SettledState {
  /** The control since it was first read so. */
  private held: { el: UIElement; control: UIElement; since: number } | undefined
  /** What waiting on it may still add to the step's deadline. */
  private credit = HELD_MS

  constructor(private readonly pace: Pace) {}

  /** Whether the last read had it so: the next one is of a control already seen. */
  get holding(): boolean {
    return this.held !== undefined
  }

  /** It was read otherwise, or not found. */
  lost(): void {
    this.held = undefined
  }

  /** `el`'s `control` was just read so. How long until it is believed, 0 or less when it is. */
  early(el: UIElement, control: UIElement): number {
    const last = this.pace.last
    const now = this.pace.clock.now()
    if (!this.held || !sameControl(this.held.control, control) || !sameControl(this.held.el, el)) this.held = { el, control, since: now }
    const quiet = last ? Math.max(last.at, last.movedAt ?? 0, this.pace.shownAt ?? 0) + TRANSITION_MS : now
    return Math.min(quiet, this.held.since + HELD_MS) - now
  }

  /** How much a wait of `early` moves `deadline` back, or `undefined` when the time and what may be added are both spent. */
  grant(early: number, deadline: number): number | undefined {
    if (this.pace.clock.now() >= deadline && this.credit <= 0) return undefined
    const given = Math.min(early, this.credit)
    this.credit -= given
    return given
  }
}

/**
 * `turnOn` / `turnOff`: leave the control on, or off. One that is so already is not pressed; one that is not is pressed
 * once and read until it is. Never twice: an app slow to answer would have the second press undo the first.
 *
 * Finding it, waiting for a state, for it to be enabled and for a touch to reach it share the selector's one wait; the
 * read after the press has its own, as an `expect` does. An `expect` is judged there too, and only when it was pressed:
 * it says what a touch brings, and one found so already was not touched.
 */
async function turn(driver: FlowDriver, written: Selector, want: boolean, timeoutMs: number, pace: Pace, report: StepReport, expect?: StepExpect): Promise<void> {
  const clock = pace.clock
  const sel: Selector = { ...written, controlsOnly: true }
  const waitMs = normalizeTimeoutMs(sel.timeoutMs ?? timeoutMs, 'selector timeout')
  const name = describeSelector(sel)
  let deadline = clock.now() + waitMs
  let blocked: string | undefined
  const settled = new SettledState(pace)
  for (let first = true; ; first = false) {
    if (!first && clock.now() >= deadline && blocked) throw new StepFailure(blocked)
    const left = (floor = 1): Selector => ({ ...sel, timeoutMs: Math.max(floor, deadline - clock.now()) })
    try {
      let tree: UIElement[] = []
      const el = await resolveOne(driver, first ? sel : left(settled.holding ? readFloor(pace) : 1), timeoutMs, pace, (t) => { tree = t })
      const control = controlIn(tree, el, describeSelector(sel))
      if (typeof control === 'string' || control.checked !== want) settled.lost()
      if (typeof control === 'string') blocked = control
      else if (control.checked === want) {
        const early = settled.early(el, control)
        if (early <= 0) {
          delete report.reach
          delete report.reachNote
          // Read for a press an earlier round was about to make: with none made, nothing on it is this step's doing.
          delete report.screen
          delete report.touched
          report.already = true
          return
        }
        const given = settled.grant(early, deadline)
        if (given === undefined) throw new StepFailure(keptChanging(name, want))
        deadline += given
        blocked = undefined
        await clock.sleep(early)
        continue
      } else if (!control.enabled) blocked = `${name} is disabled, so it cannot be turned ${onOff(want)}`
      else {
        // What stood in the way before no longer does: a failure from here says its own reason.
        blocked = undefined
        report.screen = tree
        const waited = report.transitionWaitMs ?? 0
        const [x, y] = control === el
          ? await touchPoint(driver, left(), timeoutMs, pace, report, true, el)
          : await touchInside(driver, left(), { control: true }, timeoutMs, pace, report, true, el)
        deadline += (report.transitionWaitMs ?? 0) - waited
        // Asked again of the screen the point was placed on: it can have changed while the touch waited.
        const at = report.touched
        const now = report.screen && at ? controlIn(report.screen, at, describeSelector(sel)) : undefined
        if (at && now && typeof now !== 'string' && now.checked !== want && now.enabled && (now === at) === (control === el)) {
          await driver.tap(x, y)
          report.pressed = true
          pace.acted()
          return await confirmTurned(driver, sel, { el: at, control: now, screen: report.screen! }, want, waitMs, pace, report,
            expect && { expect, effectMs: Math.max(waitMs, timeoutMs) })
        }
        blocked = typeof now === 'string' ? now : `${name} kept changing, so it was not pressed`
      }
    } catch (e) {
      // Out of time while waiting for something else: that is what stood in the way, not a search given no time.
      if (blocked && clock.now() >= deadline) throw new StepFailure(blocked)
      // Named for this step. Only the first search's: a later one writes what was left of the wait into its lines.
      if (e instanceof StepFailure && e.suggestions) {
        if (first) e.suggestions = e.suggestions.map((s) => ({ ...s, yaml: s.yaml.replace(/^tapOn: /, want ? 'turnOn: ' : 'turnOff: ') }))
        else delete e.suggestions
      }
      throw e
    }
    await clock.sleep(Math.min(pace.gap, Math.max(0, deadline - clock.now())))
  }
}

/** What a selector matched when it matched several, for the failure to name. What a field holds is left out; a
 *  switch with no name of its own (an Android settings row's) goes by its row's. */
const candidates = (matches: UIElement[]): string =>
  matches.slice(0, 5).map((m) => `${m.role} "${m.role === 'input' || m.secure === true ? '' : m.label || (m.rowLabel ?? '')}"${m.identifier ? ` id=${m.identifier}` : ''}${m.placeholder ? ` placeholder="${m.placeholder}"` : ''}`).join(' | ')

/** With `nameTouches`: the element a step touched, named as Flow Capture names a person's touch of that kind. */
function nameOf(step: Step, screen: UIElement[], touched: UIElement, turned: StepReport['turned']): { selector: Selector; byState?: true } | null {
  if (step.type === 'tapOn' || step.type === 'longPressOn') {
    const selector = selectorFor(screen, touched)
    return selector && { selector }
  }
  if ((step.type !== 'turnOn' && step.type !== 'turnOff') || !turned) return null
  const control = controlIn(screen, touched, '')
  return typeof control === 'string' ? null : controlSelectors(screen, control, turned)
}

const keptChanging = (name: string, on: boolean): string => `${name} is ${onOff(on)}, but kept changing or moving, so whether it stays so is not known`

/**
 * `assertVisible` with `checked`: the switch or checkbox `written` names is on, or off. Found as `turnOn` finds it, so an
 * element whose state is not known never passes, and believed as `turnOn` believes one it does not press. Everything else
 * (none, several, no state, the other state) is read again until the timeout, and the last of them is the failure: two
 * pages can both be in the tree while one slides over the other.
 */
async function waitChecked(driver: FlowDriver, written: Selector, want: boolean, timeoutMs: number, pace: Pace): Promise<void> {
  const clock = pace.clock
  const sel: Selector = { ...written, controlsOnly: true }
  const waitMs = normalizeTimeoutMs(sel.timeoutMs ?? timeoutMs, 'selector timeout')
  const name = describeSelector(sel)
  const within = `within ${waitMs / 1000}s`
  let deadline = clock.now() + waitMs
  const settled = new SettledState(pace)
  let lastError: TransientQueryError | undefined
  let sawTree = false
  let base = `no element matched ${name} ${within}`
  // Until when a control already seen so is read again, past the deadline if need be, as `turn` reads it: a slow
  // device's read would otherwise be cut off by the wait for its own answer to hold, and one failed read would end it.
  // Set when the wait is granted, not at each read: a failed one resets `readMs`, which the floor is worked out from.
  let reread = 0
  for (;;) {
    const until = settled.holding ? Math.max(deadline, reread) : deadline
    const q = await queryOrRetry(driver, until, clock)
    if ('tree' in q) {
      sawTree = true
      lastError = undefined
      const found = matchSelector(q.tree, sel)
      const control = found.length === 1 ? controlIn(q.tree, found[0]!, describeSelector(sel), 'check') : undefined
      if (typeof control === 'object' && control.checked === want) {
        const early = settled.early(found[0]!, control)
        if (early <= 0) return
        base = keptChanging(name, want)
        const given = settled.grant(early, deadline)
        if (given === undefined) throw new StepFailure(base)
        deadline += given
        await clock.sleep(early)
        reread = clock.now() + readFloor(pace)
        continue
      }
      settled.lost()
      base = typeof control === 'string' ? control
        : control ? `${name} is ${onOff(!want)}, and did not turn ${onOff(want)} ${within}`
          : found.length > 1 ? `${found.length} elements match ${name}, so which one to check is not known: add an index or a more specific role/label (candidates: ${candidates(found)})`
            : `no element matched ${name} ${within}`
    } else {
      lastError = latestError(lastError, q.transient)
      if (settled.holding) base = `${name} was ${onOff(want)}, but the screen could not be read again to see whether it stays so`
    }
    // Seen so and never read again is the environment's failure: nothing the app showed was wrong.
    const limit = settled.holding ? until : deadline
    const judged = sawTree && !settled.holding
    if (clock.now() >= limit) throw deadlineError(base, lastError, judged)
    await waitForNextPoll(limit, pace.gap, base, lastError, judged, clock)
  }
}

/**
 * After the press: read until the control is as asked, and until the screen shows what the step's `expect` says. Both are
 * judged on every read, each once: a toast can be gone before a slow switch turns. The state is said first, since
 * without it the rest is not this step's doing. `effectMs` is the longer of the run's wait and the selector's: a switch
 * given 30 s to turn is given as long for what comes with it.
 */
async function confirmTurned(
  driver: FlowDriver, sel: Selector, was: Pressed, want: boolean, waitMs: number, pace: Pace, report: StepReport,
  effect?: { expect: StepExpect; effectMs: number },
): Promise<void> {
  const clock = pace.clock
  const pressed = clock.now()
  const name = describeSelector(sel)
  let turned = false
  let last: { found: UIElement | undefined } | undefined
  let lastError: TransientQueryError | undefined
  const pending = effect !== undefined && effectPending(effect.expect, was.screen)
  let shown = effect === undefined
  let unmet: UnmetEffect | undefined
  const until = () => pressed + (turned && effect ? effect.effectMs : waitMs)
  for (;;) {
    const q = await queryOrRetry(driver, until(), clock)
    if ('tree' in q) {
      if (!turned) {
        last = { found: pressedAgain(q.tree, was) }
        turned = last.found?.checked === want
        if (turned) report.turned = { tree: q.tree, control: last.found! }
      }
      if (effect && pending && !shown) {
        const verdict = judgeEffect(effect.expect, q.tree, was.screen)
        if (verdict.met) shown = true
        else unmet = { tree: q.tree, verdict }
      }
      if (turned && effect) report.effect = shown ? 'confirmed' : 'failed'
      if (turned && shown) return
      if (turned && effect && !pending) throw effectAlready(effect.expect)
    } else {
      lastError = latestError(lastError, q.transient)
    }
    if (clock.now() >= until()) break
    await clock.sleep(Math.min(pace.gap, Math.max(0, until() - clock.now())))
  }
  if (turned && effect && unmet) throw effectNotShown(effect.expect, unmet, was.screen, effect.effectMs)
  const within = `within ${waitMs / 1000}s`
  if (!last) throw new EnvironmentStepError(withLastError(`${name} was pressed, but the screen could not be read ${within} to see whether it turned ${onOff(want)}`, lastError), { cause: lastError })
  if (!last.found) throw new StepFailure(`${name} was pressed, but could not be found again on the screen after it, so whether it turned ${onOff(want)} is not known: if it has an id no other element has, select it by that`)
  if (last.found.checked === undefined) throw new StepFailure(`${name} was pressed, but no longer says whether it is on or off: an older agent does not report off, so update the agent`)
  throw new StepFailure(`${name} was pressed, but did not turn ${onOff(want)} ${within}`)
}

/** Whether a touch's expect holds a check that ignores numbers, which needs a fresh screen before it (#1148 B1). */
const ignoresNumbers = (expect: StepExpect | undefined): boolean => expect?.appear?.some((a) => a.ignoreNumbers === true) === true

/** Steps that touch where the flow says rather than where an element is. */
function touchesAPoint(step: Step): boolean {
  return step.type === 'swipe' || step.type === 'tapPoint' || step.type === 'longPressPoint'
    || (step.type === 'pinch' && Array.isArray(step.on)) || (step.type === 'scroll' && !step.until)
}

const STILL_CAP_MS = 3000
const STILL_SPAN_MS = 250
const STILL_GAP_MS = 100

/**
 * Read until two reads at least a quarter of a second apart (from the first's answer to the second's asking) find
 * everything where it was, and answer the last read — or answer nothing after 3 s, or on a read that cannot be made, and let the
 * step go on as it always did: this is never why a step fails. The span, because two reads close together can both
 * land on a spring's turning point; Android's own quiet wait does not cover it, since a native-driver animation sends
 * no accessibility events. A screen that never stops (a carousel) costs the cap.
 */
async function waitForStill(driver: FlowDriver, pollIntervalMs: number, clock: EngineClock = REAL_CLOCK): Promise<UIElement[] | undefined> {
  const deadline = clock.now() + STILL_CAP_MS
  // Scaled down with the poll interval, so a test's fast poll is not a quarter-second wait; at the default 500 ms, 250.
  const span = Math.min(STILL_SPAN_MS, pollIntervalMs / 2)
  let shape: string | undefined
  let since = 0
  for (;;) {
    const started = clock.now()
    if (started >= deadline) return undefined
    let tree: UIElement[]
    try {
      // Bounded: a read that never returns (a driver that ignores the signal) must not hold the run. On real timers even
      // under an injected clock: a clock whose sleep returns at once would end every read here before it answered.
      tree = await Promise.race([
        driver.queryUITree(AbortSignal.timeout(Math.max(1, deadline - started))),
        delay(Math.max(1, deadline - started)).then(() => { throw new Error('still: read took the whole wait') }),
      ])
    } catch (e) {
      // "Not up yet" (a screen mid-transition) is when the wait matters most: read again, from scratch, to the cap.
      // Anything else — a session gone, a device that cannot read its tree — leaves the step to go on as it did.
      if (!(e instanceof TransientQueryError)) return undefined
      shape = undefined
      await clock.sleep(Math.min(pollIntervalMs, STILL_GAP_MS))
      continue
    }
    const next = positions(tree)
    // From when the first matching read came back to when this one was asked: a slow first read must not count
    // towards the span, or two observations 100 ms apart would pass it (CodeRabbit on #1193).
    if (next === shape && started - since >= span) return tree
    if (next !== shape) { shape = next; since = clock.now() }
    await clock.sleep(Math.min(pollIntervalMs, STILL_GAP_MS))
  }
}

/** One read of the screen within `timeoutMs`, or `undefined`: the effect of a touch is then judged without it. */
async function readScreen(driver: FlowDriver, timeoutMs: number): Promise<UIElement[] | undefined> {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const q = await queryOrRetry(driver, deadline)
    if ('tree' in q) return q.tree
    if (Date.now() >= deadline) return undefined
    await delay(Math.min(DEFAULT_POLL_INTERVAL_MS, Math.max(0, deadline - Date.now())))
  }
}

/**
 * After a touch whose flow says what it brings (#1125): read until the screen shows it, then pass; fail at the timeout
 * naming what is missing. The screen before the touch must have left it something to do — otherwise what the flow
 * expects was there already, and seeing it again proves nothing about the touch.
 */
async function confirmEffect(driver: FlowDriver, expect: StepExpect, report: StepReport, timeoutMs: number, pace: Pace): Promise<void> {
  const clock = pace.clock
  report.effect = 'failed'
  if (report.screen && !effectPending(expect, report.screen)) throw effectAlready(expect)
  // Without the screen before, a check the screen already met passes for the touch's doing: "Saved" still showing from the
  // step before, or "Cart 4" left as it was for the "Cart 5" a check that ignores numbers looks for (review of #1148 B1,
  // #1500). Only a touch by selector gets here without one, when the read again before a check that ignores numbers
  // failed: a point touch is refused before it is sent.
  if (!report.screen) {
    delete report.effect
    throw new EnvironmentStepError('the touch was sent, but the screen before it could not be read, so what it did cannot be told from what was there already')
  }
  const baseline = report.screen
  const deadline = clock.now() + timeoutMs
  let last: UnmetEffect | undefined
  let lastError: TransientQueryError | undefined
  for (;;) {
    const q = await queryOrRetry(driver, deadline, clock)
    if ('tree' in q) {
      const verdict = judgeEffect(expect, q.tree, baseline)
      if (verdict.met) {
        report.effect = 'confirmed'
        return
      }
      last = { tree: q.tree, verdict }
    } else {
      lastError = latestError(lastError, q.transient)
    }
    if (clock.now() >= deadline) break
    await clock.sleep(Math.min(pace.gap, Math.max(0, deadline - clock.now())))
  }
  // No screen read means nothing was judged: an appear would fail as the product's and a gone-only expect pass against an
  // empty screen (review of #1148). Neither is what the touch did.
  if (!last) {
    delete report.effect
    throw new EnvironmentStepError(withLastError(`the touch was sent, but the screen could not be read within ${timeoutMs / 1000}s to check what it did`, lastError), { cause: lastError })
  }
  throw effectNotShown(expect, last, baseline, timeoutMs)
}

/** The last screen read after a touch, and what it still lacked. */
interface UnmetEffect { tree: UIElement[]; verdict: Exclude<EffectVerdict, { met: true }> }

function effectAlready(expect: StepExpect): StepFailure {
  const already = [
    ...(expect.appear ?? []).map((a) => `${describeAnchor(a)} was showing`),
    ...(expect.gone ?? []).map((a) => `${describeAnchor(a)} was gone`),
  ]
  const failure = new StepFailure(`the screen already looked as this touch leaves it (${already.join(', ')}), so nothing shows the touch did anything — the screen before it is not the one the flow was made on`)
  failure.anchorFailure = { reason: 'already', expect }
  return failure
}

function effectNotShown(expect: StepExpect, { tree, verdict }: UnmetEffect, baseline: readonly UIElement[], waitMs: number): StepFailure {
  const failure = new StepFailure(`the touch was sent, but ${describeAnchor(verdict.missing)} ${verdict.kind === 'appear' ? 'did not appear' : 'did not go away'} within ${waitMs / 1000}s, as it did when the flow was made`)
  failure.anchorFailure = { reason: 'not-shown', missing: unmetAnchors(expect, tree, baseline), expect }
  return failure
}

/** How long after the screen settles a touch's effect is read again: what is gone by then was not its effect. */
const OBSERVE_CONFIRM_MS = 1_500

async function observeTouch(
  driver: FlowDriver, before: UIElement[] | undefined, timeoutMs: number, pollIntervalMs: number,
  watch: EffectWatch, opts: { hidden: string[]; touched?: UIElement }, anchors: readonly EffectAnchor[] = [], moved?: (reads: TouchReads, looks: ShapeLook[]) => void, clock: EngineClock = REAL_CLOCK,
): Promise<{ observed: StepExpect | null; byShape: ShapeLook[] } | undefined> {
  if (!before) return undefined
  const previous = watch.lastScreen
  try {
    const read = (signal: AbortSignal) => driver.queryUITree(signal).then((elements) => ({ elements }))
    const after = await waitForStableScreen(read, { timeoutMs, pollIntervalMs, clock })
    if (!after) return undefined
    await clock.sleep(OBSERVE_CONFIRM_MS)
    const confirm = await readScreen(driver, timeoutMs)
    if (!confirm) return undefined
    // Something the confirming read shows first came up late (a sign-in's alert on a freshly booted iOS simulator) and is
    // the touch's too: left out it was nobody's, and the next touch, its OK, took it as gone in one look and not the other,
    // so the two agreed on neither touch (#1498). It is held to what the settled read is held to, still there a moment
    // later, so a spinner that came up late on its way to the alert is not an effect no replay sees beside the alert.
    // Read once more only then: a touch whose effect came up on time costs nothing more. What comes up later still is
    // left out, which leaves the flow checking less, never failing wrongly.
    // A number that moved between the settled read and this one changes by itself, on either call (second review of #1498).
    const earlier = after.elements
    const lateEffect = Boolean(observeEffect(earlier, confirm, confirm, { hidden: opts.hidden, earlier })?.appear)
    // A number that came late is none of that, as it reads as one changing by itself: the read more tells the two apart
    // for the anchors looked for by shape alone, and `watch` never sees it.
    const lateNumber = anchors.some((a) => cameLate(a, { before, after: earlier, confirm }))
    let again: UIElement[] | undefined
    if (lateEffect || lateNumber) {
      await clock.sleep(OBSERVE_CONFIRM_MS)
      // A read that fails here leaves only the late one unconfirmed: what the first two reads agreed on is still the
      // touch's, and dropping it left the next touch to take a toast that went by itself as its own (CodeRabbit, #1503).
      again = await readScreen(driver, timeoutMs).catch(() => undefined)
    }
    const observed = lateEffect && again ? watch.observe(before, confirm, again, { ...opts, earlier }) : watch.observe(before, earlier, confirm, opts)
    const reads = { before, after: earlier, confirm, again, previous }
    const byShape = looksByShape(anchors, reads)
    moved?.(reads, byShape)
    return { observed, byShape }
  } catch {
    // Watching is for the person verifying; a read that fails here says nothing about the step, which the next one reads.
    return undefined
  }
}

async function resolveOne(
  driver: FlowDriver,
  sel: Selector,
  timeoutMs: number,
  pace: Pace,
  seen?: (tree: UIElement[]) => void,
): Promise<UIElement> {
  const clock = pace.clock
  const waitMs = normalizeTimeoutMs(sel.timeoutMs ?? timeoutMs, 'selector timeout')
  const deadline = clock.now() + waitMs
  let lastError: TransientQueryError | undefined
  let sawTree = false
  // The last screen seen, for suggestions if the step fails on it. A failure with no tree behind it is the
  // environment's, and has nothing to suggest from.
  let lastTree: UIElement[] | null = null
  try {
    for (;;) {
      const q = await queryOrRetry(driver, deadline, clock)
      if ('tree' in q) {
        sawTree = true
        lastTree = q.tree
        seen?.(q.tree)
        lastError = undefined // a successful query clears any earlier transient error
        const matches = matchSelector(q.tree, sel)
        if (matches.length === 1) return matches[0]
        if (matches.length > 1) {
          throw new StepFailure(`${matches.length} elements match ${describeSelector(sel)} — add an index or a more specific role/label (candidates: ${candidates(matches)})`)
        }
      } else {
        lastError = latestError(lastError, q.transient)
      }
      const base = `no element matched ${describeSelector(sel)} within ${waitMs / 1000}s`
      if (clock.now() >= deadline) throw deadlineError(base, lastError, sawTree)
      await waitForNextPoll(deadline, pace.gap, base, lastError, sawTree, clock)
    }
  } catch (e) {
    if (e instanceof StepFailure && lastTree) {
      const suggestions = suggestSelectors(lastTree, sel)
      if (suggestions.length > 0) e.suggestions = suggestions
    }
    throw e
  }
}

async function waitVisible(driver: FlowDriver, sel: Selector, timeoutMs: number, pace: Pace): Promise<void> {
  const clock = pace.clock
  const waitMs = normalizeTimeoutMs(sel.timeoutMs ?? timeoutMs, 'selector timeout')
  const deadline = clock.now() + waitMs
  let lastError: TransientQueryError | undefined
  let sawTree = false
  for (;;) {
    const q = await queryOrRetry(driver, deadline, clock)
    if ('tree' in q) {
      sawTree = true
      lastError = undefined // a successful query clears any earlier transient error
      if (matchSelector(q.tree, sel).length > 0) return
    } else {
      lastError = latestError(lastError, q.transient)
    }
    const base = `no element matched ${describeSelector(sel)} within ${waitMs / 1000}s`
    if (clock.now() >= deadline) throw deadlineError(base, lastError, sawTree)
    await waitForNextPoll(deadline, pace.gap, base, lastError, sawTree, clock)
  }
}

async function waitNotVisible(driver: FlowDriver, sel: Selector, timeoutMs: number, pace: Pace): Promise<void> {
  const clock = pace.clock
  const waitMs = normalizeTimeoutMs(sel.timeoutMs ?? timeoutMs, 'selector timeout')
  const deadline = clock.now() + waitMs
  let lastError: TransientQueryError | undefined
  let sawTree = false
  for (;;) {
    const q = await queryOrRetry(driver, deadline, clock)
    if ('tree' in q) {
      sawTree = true
      lastError = undefined // a successful query clears any earlier transient error
      if (matchSelector(q.tree, sel).length === 0) return
    } else {
      // A transient failure means we can't confirm the element is gone — keep polling, don't return.
      lastError = latestError(lastError, q.transient)
    }
    const base = `element ${describeSelector(sel)} is still visible after ${waitMs / 1000}s`
    if (clock.now() >= deadline) throw deadlineError(base, lastError, sawTree)
    await waitForNextPoll(deadline, pace.gap, base, lastError, sawTree, clock)
  }
}

/**
 * After `launchApp`, wait for the app's first screen before the next step. A coordinate step sent before that —
 * `scroll`, `swipe`, `inputText`, `pressKey` — is acknowledged by the agent and dropped by the app, so it passed
 * while doing nothing and the flow failed one step later under the wrong name (seen on iOS: `scroll` right after
 * `launchApp`, 5 of 5). Selector steps never had this problem: they poll.
 *
 * **Ready is the tree's structure holding still for `SETTLE_MS`**, not the first tree that reads. An app that draws
 * its own splash answers with the splash first — measured on a Flutter iOS app: one element, then the real screen
 * 45–270 ms later — so a single read cannot tell the two apart. The structure is each element's role, label and
 * identifier, in order: frames are left out because an animating screen moves them forever. An empty tree is a
 * structure like any other, so a game, a canvas or a WebView-only screen is ready once it has read empty for a
 * second, instead of waiting out the timeout.
 *
 * It rests on what the agents promise (see `DeviceAgent.queryUITree`): a read fails until the launched app's UI is
 * up (iOS), or the launch reply already waited for the first frame (Android). An agent that answered an empty tree
 * before then would read as settled.
 *
 * **Best effort: it never fails the step.** A screen whose labels keep changing (a carousel, a running clock) never
 * holds still, so no new read starts once `SETTLE_CAP_MS` has passed since the first successful read; the one in
 * flight still counts. A query that fails is the next
 * step's to report, as it was before. A splash that holds still for longer than `SETTLE_MS` still reads as ready.
 */
async function waitForScreen(driver: FlowDriver, timeoutMs: number, pollIntervalMs: number, clock: EngineClock): Promise<void> {
  try {
    await waitForStableScreen((signal) => driver.queryUITree(signal).then((elements) => ({ elements })), { timeoutMs, pollIntervalMs, clock })
  } catch {
    // Not this step's to report, permanent errors included. `launchApp` never read the tree before, so failing
    // here would fail flows that use no selector on any agent whose tree is unusable — one predating the frame
    // clipping answers `invalid response shape`, permanently. A session that is really gone fails the next step,
    // which names it the same way.
  }
}

/**
 * Read the screen until its structure — each element's role, label and identifier — has held still for a second, capped
 * 3 s after the first successful read, and answer the last read: what `launchApp` waits for, and what Flow Capture's
 * replay reads before each step (#1125), so the host matches against a settled screen without reading it once more (an
 * emulator dump takes ~2.5 s). `undefined` when no read succeeded before `timeoutMs`. A `TransientQueryError` is polled
 * past; anything else is thrown.
 */
export async function waitForStableScreen<T extends { elements: UIElement[] }>(
  read: (signal: AbortSignal) => Promise<T>,
  { timeoutMs, pollIntervalMs = DEFAULT_POLL_INTERVAL_MS, clock = REAL_CLOCK }: { timeoutMs: number; pollIntervalMs?: number; clock?: EngineClock },
): Promise<T | undefined> {
  const deadline = clock.now() + timeoutMs
  let last: T | undefined
  let shape: string | undefined
  // When this structure was first read. Not the previous read's time: iOS reads land ~550 ms apart, so requiring
  // SETTLE_MS between two consecutive reads would never be met there.
  let shapeSince = 0
  let settleBy = deadline
  for (;;) {
    const started = clock.now()
    // Bounded by the step's deadline, not the cap: the cap only decides whether to start another read. Cutting a
    // read at the cap would abort every confirming read on a device whose dump takes close to it (~2.5 s on an
    // emulator), and a screen that holds still would always wait the full cap there.
    const signal = AbortSignal.timeout(Math.max(1, deadline - started))
    let got: T | undefined
    try {
      got = await read(signal)
    } catch (e) {
      // A failed read neither confirms nor resets: on iOS it means "not up yet", and on Android one costs a dump.
      if (!(e instanceof TransientQueryError)) throw e
    }
    const now = clock.now()
    if (got) {
      last = got
      if (shape === undefined) settleBy = Math.min(deadline, now + SETTLE_CAP_MS)
      const next = screenShape(got.elements)
      if (next !== shape) {
        shape = next
        shapeSince = now
      } else if (now - shapeSince >= SETTLE_MS) {
        return last
      }
    }
    if (now >= settleBy) return last
    // The poll interval counts from the read's start: an Android dump alone takes ~2.5 s.
    await clock.sleep(Math.min(Math.max(0, pollIntervalMs - (now - started)), settleBy - now))
  }
}

// A dump takes ~2.5 s on an emulator, so the default step timeout would allow about three swipes; a list is longer than
// that. The end of the list stops it sooner (below), so the wider default costs time only when the element is missing.
/** A search step moves the content a bounded distance (a drag, below), so a long list takes more steps than the
 *  flings it took before (45 rows on iOS: 9.6 → 13.3 s). The list's end stops a search sooner, so the longer wait is
 *  spent only on a list that is long and holds the element far down. */
const SCROLL_UNTIL_MS = 60_000
/** How long a search step holds still before it lifts: from 100 ms no list measured glided on (150 for a margin). */
const SEARCH_HOLD_MS = 150
// Counted in gestures that moved nothing (`progress`). A swipe sent while the screen is still changing can be
// acknowledged and dropped (see `waitForScreen`), so one is no end. Search steps are drags, and only two in a row make
// the next one a fling (for a pager that snaps a held drag back): after a single dropped drag the search drags again,
// and a fling's glide cannot carry the list past the element. The end is the gesture after that fling, still too.
const FLING_AFTER_STILL_READS = 2
const SCROLL_END_READS = 3
// A match that holds its place across swipes cannot be brought further in (a button fixed to the bottom).
const MATCH_STILL_READS = 2
// How many polls a confirming read waits (`scrollUntil`): enough for a clock ticking each second to change in it.
const CONFIRM_WAIT_POLLS = 3

// Both agents clip a frame to the screen and drop what is wholly off it, so an element cut by the edge the list
// scrolls in from reaches that edge exactly. Such a sliver is not arrived: under a translucent bar its center is the
// bar's. Keyed by the scroll direction, which names where new content enters (scroll down → from the bottom).
const CLEAR_OF_ENTERING_EDGE: Record<ScrollDirection, (f: UIElement['frame']) => boolean> = {
  down: (f) => f.y + f.height < 1,
  up: (f) => f.y > 0,
  right: (f) => f.x + f.width < 1,
  left: (f) => f.x > 0,
}

// Cut at both ends of the scroll axis: an element larger than the screen, whose clipped frame reads the same wherever
// the list is — so its staying put says nothing about having arrived.
const SPANS_SCROLL_AXIS: Record<ScrollDirection, (f: UIElement['frame']) => boolean> = {
  down: (f) => f.y <= 0 && f.y + f.height >= 1,
  up: (f) => f.y <= 0 && f.y + f.height >= 1,
  right: (f) => f.x <= 0 && f.x + f.width >= 1,
  left: (f) => f.x <= 0 && f.x + f.width >= 1,
}

/** How long `scrollUntil` waits for the list it flung to stop under the element it found. */
const SETTLE_MATCH_MS = 2_000

/** The least a reach is given, however little of the selector's deadline is left: one takes 130–230 ms on iOS (measured). */
const REACH_FLOOR_MS = 2_000
/** The least a read of an element already seen is given: a slow device's own read (Android's dump, ~2.5 s) with room to spare. */
const readFloor = (pace: Pace): number => Math.max(REACH_FLOOR_MS, 2 * pace.readMs)
/** The most targets one reach carries: the relay's limit (`MAX_TARGETS` in relay's `lib/reach.ts`). */
const MAX_REACH_TARGETS = 64

/**
 * The element `scrollUntil` found, read again until it is where it was the read before: a list can still be moving
 * when it comes into view — bouncing at an end, snapping to a page, or carried by the fling a still step is followed
 * by. A tap read off a moving list lands a row further on, and on iOS a
 * tap on a scrolling list only stops it — the step after passed with nothing tapped (iOS E2E, `tapOn("Row 17")`).
 * Bounded; past the bound, or on a failed read, the step goes on as before.
 */
async function settleMatch(driver: FlowDriver, sel: Selector, tree: UIElement[], deadline: number, pollIntervalMs: number): Promise<void> {
  const at = (t: UIElement[]) => JSON.stringify(matchSelector(t, sel).map((m) => [Math.round(m.frame.x * 1000), Math.round(m.frame.y * 1000)]))
  const until = Math.min(deadline, Date.now() + SETTLE_MATCH_MS)
  let last = at(tree)
  while (Date.now() < until) {
    await new Promise((r) => setTimeout(r, Math.min(pollIntervalMs, Math.max(0, until - Date.now()))))
    const q = await queryOrRetry(driver, until).catch(() => undefined)
    if (!q || !('tree' in q)) return
    const now = at(q.tree)
    if (now === last) return
    last = now
  }
}

/**
 * Whether one of `matches` is in view: the device reaches it at its centre. That is not the whole of it in view: one
 * cut off at an edge, whose centre is still on screen and uncovered, is reached too. `true` where the device cannot
 * judge, since a frame in from the screen's edge is then all there is to go on — which is how it stopped before reach.
 */
async function inView(driver: FlowDriver, matches: UIElement[]): Promise<boolean> {
  if (!driver.reach) return true
  // In batches the relay takes (it refuses more targets as a 400), all of them: a later match may be the one in view.
  for (let i = 0; i < matches.length; i += MAX_REACH_TARGETS) {
    let results: ReachResult[]
    try {
      results = await driver.reach(matches.slice(i, i + MAX_REACH_TARGETS))
    } catch (e) {
      // A blip on the way to the agent is a device that cannot judge this time: stop on the frame, as before reach.
      if (e instanceof TransientQueryError) return true
      throw e
    }
    if (results.some((r) => r.state === 'unknown' || (r.state === 'reachable' && r.atCentre))) return true
  }
  return false
}

/** Where the matches are: one that keeps this across swipes cannot be brought further in. */
function scrolledShape(tree: UIElement[]): string {
  return JSON.stringify(tree.map((e) => [e.role, e.label, e.identifier ?? '', Math.round(e.frame.x * 100), Math.round(e.frame.y * 100)]))
}

/**
 * Drag the way `scroll` swipes until an element matching `sel` is on screen. How far a fling goes differs from run to
 * run (its length depends on its speed and the platform), so a flow that means "the row is now in view" says that
 * rather than a number of swipes; and the search steps are drags, held still before the lift, so none carries the
 * list past the element between two reads. Reads before the first swipe, so an element already in view costs none. Along
 * the way a match is taken once it is clear of the edge the list scrolls in from and the device reaches it at its
 * centre, so one cut off at the other edge is taken too. At the
 * end of the list — three gestures that moved nothing (`progress`) — a match on screen is taken, cut or not, where the
 * device reaches it at its centre; none, or a covered one, fails as the product's, as does the selector's timeout.
 *
 * No selector suggestions on failure, for `assertVisible`'s reason (see `suggest.ts`): a `tapOn` line offered in place
 * of a check that something is there would turn a regression green.
 */
async function scrollUntil(driver: FlowDriver, direction: ScrollDirection, sel: Selector, timeoutMs: number, pollIntervalMs: number): Promise<void> {
  const waitMs = normalizeTimeoutMs(sel.timeoutMs ?? Math.max(timeoutMs, SCROLL_UNTIL_MS), 'selector timeout')
  const deadline = Date.now() + waitMs
  const gesture = SCROLL_GESTURES[direction]
  const clear = CLEAR_OF_ENTERING_EDGE[direction]
  const spans = SPANS_SCROLL_AXIS[direction]
  let lastError: TransientQueryError | undefined
  let sawTree = false
  // A match that stays where it is across swipes cannot be brought further in (a button fixed to the bottom), once a
  // fling was tried where nothing else moved either.
  let matchShape: string | undefined
  let matchStill = 0
  // Gestures in a row that moved nothing (`progress`, scrollProgress.ts). A read without the element is followed by one
  // swipe and a failed read by none, so `before` — the last read a gesture was judged from — and the next read have
  // exactly one gesture between them. A read that cannot tell is followed by reads with no gesture (`confirming`), which
  // learn what changes by itself (`volatile`: a region seen changing in two windows running) and count nothing of their
  // own. A learned region stays where it is on the screen for the rest of the search; it explains a change only by
  // containing all of it, so a row it was learned from that scrolled away explains nothing larger than itself.
  let still = 0
  let before: UIElement[] | undefined
  let gestured = false
  // The read being confirmed, and what changed by itself in the first window after it.
  let confirming: { post: UIElement[]; seen?: UIElement['frame'][] } | undefined
  const volatile: UIElement['frame'][] = []
  const axis = gesture.from[0] === gesture.to[0] ? 'y' : 'x'
  const sign = Math.sign(axis === 'y' ? gesture.to[1] - gesture.from[1] : gesture.to[0] - gesture.from[0])
  let flung = false
  let swiped = false
  for (;;) {
    const q = await queryOrRetry(driver, deadline)
    // Swipe only after a screen was read and the element was not on it: a failed read says nothing about where the
    // list is, and a blind swipe could carry the element past.
    let read = false
    let confirm = false
    if ('tree' in q) {
      sawTree = true
      read = true
      lastError = undefined
      const matches = matchSelector(q.tree, sel)
      // In from the edge is not in view when a bar covers it there: a row under a tab bar is inside the screen and its
      // centre is the tab (#1125). So where the device can judge, it must reach the element at its centre.
      if (matches.some((m) => clear(m.frame)) && await inView(driver, matches.filter((m) => clear(m.frame)))) {
        return swiped ? settleMatch(driver, sel, q.tree, deadline, pollIntervalMs) : undefined
      }
      let judged: Progress | undefined
      const settled = (p: Progress): Progress => (p === 'ambiguous' ? 'moved' : p)
      if (confirming) {
        const self = selfChange(confirming.post, q.tree)
        // Still travelling: the gesture's change was the gesture's. Nothing changing by itself (any more): judged with
        // what is already learned, and still ambiguous is moved — content that changed once and stopped arrived.
        if (self === undefined) judged = 'moved'
        else if (self.length === 0) judged = settled(progress(before!, q.tree, axis, sign, volatile))
        else if (!confirming.seen) { confirming = { post: q.tree, seen: self }; confirm = true }
        else {
          volatile.push(...changedTwice(confirming.seen, self))
          judged = settled(progress(before!, q.tree, axis, sign, volatile))
        }
        if (judged !== undefined) confirming = undefined
      } else if (gestured && before) {
        judged = progress(before, q.tree, axis, sign, volatile)
        if (judged === 'ambiguous') { confirming = { post: q.tree }; confirm = true; judged = undefined }
      }
      // The first read is judged against nothing, and counts as a screen of its own.
      const counted = judged !== undefined || before === undefined
      if (counted) {
        before = q.tree
        gestured = false
        still = judged === 'still' ? still + 1 : 0
        const pinned = matches.filter((m) => !spans(m.frame))
        const at = pinned.length > 0 ? scrolledShape(pinned) : undefined
        matchStill = at !== undefined && at === matchShape ? matchStill + 1 : 0
        matchShape = at
        // Where nothing else moved either, a pager may have snapped the drags back: the fling comes first. And like any
        // other arrival, it must be reached at its centre where the device can judge.
        if (matchStill >= MATCH_STILL_READS && (still === 0 || flung) && await inView(driver, pinned)) return
        if (still >= SCROLL_END_READS) {
          if (matches.length > 0 && await inView(driver, matches)) return
          throw new StepFailure(matches.length > 0
            ? `scrolled ${direction} to the end, where ${describeSelector(sel)} is on screen but the device does not reach it at its centre (covered)`
            : `scrolled ${direction} to the end without ${describeSelector(sel)} coming on screen`)
        }
      }
    } else {
      lastError = latestError(lastError, q.transient)
    }
    const base = `no element matched ${describeSelector(sel)} on screen after scrolling ${direction} for ${waitMs / 1000}s`
    if (Date.now() >= deadline) throw deadlineError(base, lastError, sawTree)
    // A drag, not a fling: a fling's glide carried the list past the element between two reads, and the search ended
    // at the list's end without it (iOS, measured). Held still, each step moves the content as far as the finger (0.4
    // of the screen up and down, 0.6 across) and no further, on every list measured (SwiftUI, UIKit, Compose,
    // RecyclerView). That reduces overshoot rather than ruling it out: a list seen through a region shorter than the
    // step can still be stepped past, and the search falls back to a fling. A step after which nothing moved twice in a
    // row is followed by one: a pager whose page is taller than the drag snaps a held drag back to where it was. Twice,
    // not once: a drag the device dropped mid-list also moves nothing, and a fling after it could glide past the
    // element (pre-PR review). The cost is one more read at the end of a search that fails.
    if (read && !confirm) {
      flung = still >= FLING_AFTER_STILL_READS
      await driver.swipe(gesture.from, gesture.to, 300, flung ? 0 : SEARCH_HOLD_MS)
      swiped = true
      gestured = true
    }
    // A confirming read waits long enough for a clock to tick: three polls, 1.5 s at the default, so a countdown read
    // twice inside one second is not taken for a screen that holds still while it changes with every gesture.
    await waitForNextPoll(deadline, confirm ? pollIntervalMs * CONFIRM_WAIT_POLLS : pollIntervalMs, base, lastError, sawTree)
  }
}

const SETTLE_MS = 1000
const SETTLE_CAP_MS = 3 * SETTLE_MS

// JSON, not a joined string: a label containing the separator would make two different screens equal.
function screenShape(tree: UIElement[]): string {
  return JSON.stringify(tree.map((e) => [e.role, e.label, e.identifier ?? '']))
}

// Fingers keep this far inside the screen's edge; an edge pixel is often the system's own gesture area.
const PINCH_EDGE = 0.02
// The wider of the two spacings, as a half-width. Spread out further and a recogniser gains nothing.
const PINCH_WIDE_HALF = 0.3
// The narrower one may not close past this: two touches that near can be read as one.
const PINCH_NARROW_HALF = 0.02

/**
 * Two fingers mirrored about `center` whose spacing changes by exactly `scale`. The scale is what the flow means, so it
 * is kept; the spacing is what adapts — the axis with more room, as wide as that room allows up to
 * `PINCH_WIDE_HALF`. `null` when even that cannot fit the narrower spacing, which only a center at a corner reaches.
 */
function pinchFingers(center: [number, number], scale: number): { start: PinchFingers; end: PinchFingers } | null {
  const [cx, cy] = center
  const roomX = Math.min(cx - PINCH_EDGE, 1 - PINCH_EDGE - cx)
  const roomY = Math.min(cy - PINCH_EDGE, 1 - PINCH_EDGE - cy)
  const alongX = roomX >= roomY
  const wide = Math.min(PINCH_WIDE_HALF, alongX ? roomX : roomY)
  const narrow = wide / Math.max(scale, 1 / scale)
  if (narrow < PINCH_NARROW_HALF) return null
  const fingers = (half: number): PinchFingers => alongX
    ? [[round4(cx - half), cy], [round4(cx + half), cy]]
    : [[cx, round4(cy - half)], [cx, round4(cy + half)]]
  return scale > 1 ? { start: fingers(narrow), end: fingers(wide) } : { start: fingers(wide), end: fingers(narrow) }
}

// Resolves to what a launch applied; every other step to nothing.
async function executeStep(
  step: Exclude<Step, { type: 'setNetwork' }>, flow: Flow, driver: FlowDriver, timeoutMs: number, pace: Pace,
  secrets: EngineOptions['secrets'], report: StepReport,
): Promise<LaunchApplied | void> {
  // A wait that compares reads over time keeps the whole interval; a check of a condition takes the pace's gap (#1505 E).
  const pollIntervalMs = pace.cap
  const clock = pace.clock
  switch (step.type) {
    case 'clearState': {
      // `parseFlow` rejects the bare form without a flow-level appId, but `runFlow` is exported and does not
      // parse — an embedder can hand it a `Flow` built by hand, and `flow.appId!` used to launder that into
      // `app:clear-state` with `payload: {}` on the wire for the device to answer 'bundleId missing'. Refuse
      // here instead, where the cause is still nameable. Empty string too: `''` type-checks all the way down.
      const appId = step.appId ?? flow.appId
      if (!appId) throw new StepFailure('clearState has no app id — set it on the step or as the flow-level "appId"')
      await driver.clearState(appId)
      return
    }
    case 'launchApp': {
      const applied = await driver.launchApp(step.options)
      // Never throws: an app that dies on a default fails the next step, and this one's name already says which.
      await waitForScreen(driver, timeoutMs, pollIntervalMs, clock)
      return applied
    }
    case 'tapOn': {
      const [x, y] = step.inElement
        ? await touchInside(driver, step.selector, step.inElement, timeoutMs, pace, report, ignoresNumbers(step.expect))
        : await touchPoint(driver, step.selector, timeoutMs, pace, report, ignoresNumbers(step.expect))
      return driver.tap(x, y)
    }
    case 'turnOn': return turn(driver, step.selector, true, timeoutMs, pace, report, step.expect)
    case 'turnOff': return turn(driver, step.selector, false, timeoutMs, pace, report, step.expect)
    case 'tapPoint': report.reach = 'delivered'; return driver.tap(step.at[0], step.at[1])
    case 'inputText':
      // Selected first, so the text takes the field's place: pasting over a selection replaces it, and a Backspace is
      // not needed — one in an empty chip or code field deletes a chip or moves focus back (#1135).
      if (step.replace) await selectAll(driver)
      return typeOrKeys(driver, step.text, false, step.replace === true)
    case 'inputSecret': {
      const value = secretValue(secrets, step.name)
      // Checked before the run; this is for a caller that ran a flow without going through `runFlow`'s check.
      if (value === undefined) throw new EnvironmentStepError(`the secret ${step.name} was not given to this run`)
      // Outside the guard below: the select-all names no text, and its refusal says what the device lacks.
      if (step.replace) await selectAll(driver)
      try {
        return await typeOrKeys(driver, value, true, step.replace === true)
      } catch (e) {
        // A driver's failure may quote what it typed (adb's did, in argv): said again here with the name only, and
        // classified as the original was. What the relay said about the session is kept: those messages are built by
        // the channel and carry no text. An agent's refusal is not, since an older agent's could quote it.
        // Unconfirmed: by name only, since its message carries the agent's prose.
        const cause = e instanceof InputRefusedError ? ` (${e.reason})`
          : e instanceof InputUnconfirmedError ? ' (not confirmed; it may still have landed)'
          : SESSION_FAILURES.some((C) => e instanceof C) ? `: ${(e as Error).message}`
          // Built without a character of the value, so it is said (`typeOrKeys`).
          : e instanceof FieldRefusedTypingError ? `: ${e.message}` : ''
        const failure = new Error(`typing the secret ${step.name} failed${cause}`)
        throw isEnvironmentStepFailure(e) ? markEnvironmentFailure(failure) : failure
      }
    }
    // A plain press passes no second argument, so a driver written before modifiers sees the call it always did.
    case 'pressKey': return step.modifiers ? driver.pressKey(step.code, step.modifiers) : driver.pressKey(step.code)
    // A key code tapflow names, not a key (protocol `InputKey`): each agent presses the field's action its own way.
    case 'imeAction': return driver.pressKey(IME_ACTION)
    case 'swipe': return driver.swipe(step.from, step.to, step.durationMs)
    case 'scroll': {
      if (step.until) return scrollUntil(driver, step.direction, step.until, timeoutMs, pollIntervalMs)
      const g = SCROLL_GESTURES[step.direction]
      return driver.swipe(g.from, g.to, 300)
    }
    case 'openUrl': return driver.openUrl(step.url)
    case 'assertVisible': return step.checked === undefined
      ? waitVisible(driver, step.selector, timeoutMs, pace)
      : waitChecked(driver, step.selector, step.checked, timeoutMs, pace)
    case 'assertNotVisible': return waitNotVisible(driver, step.selector, timeoutMs, pace)
    case 'assertField': return waitField(driver, step, timeoutMs, pace)
    case 'pressButton': return driver.pressButton(step.name)
    case 'longPressOn': {
      const [x, y] = step.inElement
        ? await touchInside(driver, step.selector, step.inElement, timeoutMs, pace, report, ignoresNumbers(step.expect))
        : await touchPoint(driver, step.selector, timeoutMs, pace, report, ignoresNumbers(step.expect))
      return driver.longPress(x, y, step.durationMs)
    }
    case 'longPressPoint': report.reach = 'delivered'; return driver.longPress(step.at[0], step.at[1], step.durationMs)
    case 'pinch': {
      let center: [number, number]
      if (Array.isArray(step.on)) {
        center = step.on
        report.reach = 'delivered'
      } else {
        center = await touchPoint(driver, step.on, timeoutMs, pace, report)
      }
      const path = pinchFingers(center, step.scale)
      if (!path) throw new StepFailure(`the pinch center [${center.join(', ')}] is too close to the edge of the screen to fit two fingers changing their spacing ×${step.scale} — pinch on a point further in`)
      return driver.pinch(path.start, path.end, step.durationMs)
    }
    case 'setOrientation': return driver.setOrientation(step.orientation, timeoutMs)
    case 'setPosture': return driver.setPosture(step.posture, timeoutMs)
    // Returning nothing is a pass here, so the compiler has to be the one to notice a step left out.
    default: throw new Error(`no such step: ${JSON.stringify(step satisfies never)}`)
  }
}

/**
 * What a field held, said only as it compares with the value expected. The field's value is never written out: a
 * failure goes into the run record the whole team reads, CI's log and an AI agent's model, and the field can hold what
 * the flow did not type and the screen does not show — AutoFill, a token the app put there, a person's typing.
 */
function heldAgainst(value: string, expected: string): string {
  const n = (s: string) => [...s].length
  if (value === '') return 'it was empty'
  if (value.toLowerCase() === expected.toLowerCase()) return 'it held the expected value with other capitals (a keyboard can capitalize the first letter by itself)'
  if (expected.startsWith(value)) return `it held only the first ${n(value)} of its ${n(expected)} characters`
  if (value.startsWith(expected)) { const more = n(value) - n(expected); return `it held the expected value and ${more} more character${more === 1 ? '' : 's'}` }
  return `it held a value of ${n(value)} characters`
}

/** Why a read named no field, as a failure says it. */
const NO_FIELD: Record<string, string> = {
  'no-focus': 'no field has focus',
  'no-app': 'the app is not in front',
  ambiguous: 'more than one field reads as focused',
  secure: 'the focused field cannot be read — a web view, Flutter or a custom input, or a field that hides its text',
  failed: 'the device could not read the focused field',
}

/**
 * `assertField` (#1486): the focused field holds the value, polled until the timeout, because a key becomes text in
 * the app a moment after its ack. A secure field fails at once — its value never leaves the device, so waiting cannot
 * change the answer. Nothing to read at all (no host method, a relay or an agent older than field reads, only failed
 * reads) is the environment's failure; a field that never held the value is the product's, naming what it held last.
 */
async function waitField(
  driver: FlowDriver, step: Extract<Step, { type: 'assertField' }>, timeoutMs: number, pace: Pace,
): Promise<void> {
  const clock = pace.clock
  const ask = driver.readField?.bind(driver)
  const unreadable = 'so assertField cannot be checked'
  if (!ask) throw new EnvironmentStepError(`this host cannot read the focused field, ${unreadable}`)
  const waitMs = normalizeTimeoutMs(step.timeoutMs ?? timeoutMs, 'assertField timeout')
  const deadline = clock.now() + waitMs
  const expected = `${step.exact === false ? 'a value containing' : 'the value'} ${JSON.stringify(step.value)}`
  let last: string | undefined
  let answered = false
  let lastError: TransientQueryError | undefined
  for (;;) {
    let read: FieldRead | undefined
    try {
      // Never under REACH_FLOOR_MS: one read waits on the app, and the last poll would otherwise be cut short.
      read = await ask(AbortSignal.timeout(Math.max(REACH_FLOOR_MS, deadline - clock.now())))
      // A driver over a device that has no field read (`SocketFlowDriver` on an older host) says so with no answer.
      if (read === undefined) throw new EnvironmentStepError(`this host cannot read the focused field, ${unreadable}`)
    } catch (e) {
      if (!(e instanceof TransientQueryError)) {
        // A refused read (403, a malformed answer) is the relay's or the agent's, never the app's.
        throw isEnvironmentStepFailure(e) ? e : new EnvironmentStepError(`reading the focused field failed: ${(e as Error).message}`, { cause: e })
      }
      lastError = e
    }
    if (read) {
      if (read.reason === 'relay-predates') throw new EnvironmentStepError(`this relay predates field reads, ${unreadable}: update the relay`)
      if (read.reason === 'unsupported') throw new EnvironmentStepError(`this device's tapflow agent cannot read a field, ${unreadable}: update the agent`)
      const f = read.field
      if (f && (step.id === undefined || f.identifier === step.id)) {
        if (f.secure) throw new StepFailure(`the focused field${f.identifier ? ` ${f.identifier}` : ''} hides its text, so its value is never read — check what it leads to instead`)
        const value = f.value ?? ''
        if (step.exact === false ? value.includes(step.value) : value === step.value) return
        answered = true
        last = heldAgainst(value, step.value)
      } else if (f) {
        answered = true
        last = `the focused field is ${f.identifier ? `"${f.identifier}"` : f.placeholder ? `the one with placeholder "${f.placeholder}"` : 'one with no identifier'}, not "${step.id}"`
      } else {
        if (read.reason !== 'failed') answered = true
        last = NO_FIELD[read.reason ?? 'failed'] ?? NO_FIELD.failed
      }
    }
    const now = clock.now()
    if (now >= deadline) {
      const within = `within ${waitMs / 1000}s`
      if (!answered) throw new EnvironmentStepError(withLastError(`the focused field could not be read ${within}`, lastError))
      throw new StepFailure(`the focused field did not hold ${expected} ${within}: ${last}`)
    }
    // A field read that failed, thrown or answered as `failed`, puts the wait back to the interval, as a tree read's does:
    // one can fail in milliseconds.
    const failed = !read || (read.field === null && read.reason === 'failed')
    await clock.sleep(Math.min(failed ? pace.cap : pace.gap, deadline - now))
  }
}

/** The first `inputText: { secret }` step naming a secret `secrets` does not hold, or `null`. A caller checks it before
 *  choosing or preparing a device, so a run that cannot type one costs no boot; the engine checks it again. */
export function missingSecret(flow: Flow, secrets: Readonly<Record<string, string>> | undefined): { index: number; name: string } | null {
  const index = flow.steps.findIndex((s) => s.type === 'inputSecret' && secretValue(secrets, s.name) === undefined)
  return index < 0 ? null : { index, name: (flow.steps[index] as Extract<Step, { type: 'inputSecret' }>).name }
}

/** A secret's value, or `undefined` when it was not given. Own properties only: a name like `constructor` would
 *  otherwise read Object's. And only a non-empty string: a JS caller can pass `{ PASSWORD: process.env.PASSWORD }`
 *  with the variable unset, and typing nothing would fail later as the app's fault — the CLI's rule for its own map. */
function secretValue(secrets: Readonly<Record<string, string>> | undefined, name: string): string | undefined {
  const value: unknown = secrets && Object.hasOwn(secrets, name) ? secrets[name] : undefined
  return typeof value === 'string' && value !== '' ? value : undefined
}

export function missingSecretMessage(name: string): string {
  return `the secret ${name} was not given to this run (tapflow flow run --secret ${name}, with ${name} set in the environment; run_flow takes none)`
}

/**
 * A flow refused before its first step: the step that could not run is `failed`, every other `skipped`, and nothing
 * reached the device. Exported so the CLI can refuse a flow the same way before a device is even chosen.
 */
export function refusedFlow(flow: Flow, index: number, message: string, options: { beforeRun: boolean }): FlowResult {
  const failed = describeStep(flow.steps[index]!)
  return {
    name: flow.name,
    ...(flow.file !== undefined ? { file: flow.file } : {}),
    status: 'failed',
    steps: flow.steps.map((step, i) => i === index
      ? { index: i, name: failed, status: 'failed', durationMs: 0, message }
      : { index: i, name: describeStep(step), status: 'skipped', durationMs: 0 }),
    durationMs: 0,
    failureMessage: `${failed}: ${message}`,
    failureKind: 'environment',
    ...(options.beforeRun ? { failedBeforeRun: true as const } : {}),
  }
}

/** Said when a field refuses paste and the text holds a character that is not a digit. Product: the app refuses it. */
export const FIELD_REFUSED_NOT_DIGITS = 'the focused field refuses pasted text, and only digits are typed one key at a time'

/** Said when a field refuses paste and the step replaces what it holds: keys cannot be trusted to replace it. */
export const FIELD_REFUSED_REPLACE = 'the focused field refuses pasted text, and what it holds cannot be replaced one key at a time'

/** A failure of typing into a field that refuses paste whose message carries no character typed: a secret's says it. */
class FieldRefusedTypingError extends Error {}

/**
 * Type `text`, and when the field refuses paste (`field-refused`: iOS did not send its chord, so nothing landed), type it
 * again as keys, one per character (F8). Only digits: a key is a physical position, and a letter comes out as the
 * device's input method and layout make it (a Korean one typed `a ㅁ a ㅁ`, #1134), while a digit comes out as itself
 * under both a Korean and an English layout. Not confirmed afterwards; a later step checks the field. A key that fails
 * part way leaves the digits before it typed. For a secret, no key code reaches the message: a session failure names its
 * request (`pressKey Digit7 failed: ...`), and that is one character of it.
 */
async function typeOrKeys(driver: FlowDriver, text: string, secret: boolean, replace: boolean): Promise<void> {
  try {
    await driver.inputText(text, replace)
    return
  } catch (e) {
    if (!(e instanceof InputRefusedError && e.reason === 'field-refused')) throw e
    // Not over a selection: keys after ⌘A appended to what the field held (`991234` on the UIKit sample's No menu field,
    // which drops ⌘A too, and `91234` on its Code field, iOS 26.5), and the step passed. Failed until the field can be read.
    if (replace) throw new FieldRefusedTypingError(FIELD_REFUSED_REPLACE, { cause: e })
    if (!/^[0-9]+$/.test(text)) {
      throw new FieldRefusedTypingError(secret ? FIELD_REFUSED_NOT_DIGITS : `${FIELD_REFUSED_NOT_DIGITS}: this text has other characters`, { cause: e })
    }
  }
  for (const digit of text) {
    try {
      await driver.pressKey(`Digit${digit}`)
    } catch (e) {
      if (!secret) throw e
      // What the relay said about the session is kept (CodeRabbit on #1445), with the key it names taken out: a session
      // failure names its request (`pressKey Digit3 failed: ...`). Not as `cause`, which still holds the key.
      const said = SESSION_FAILURES.some((C) => e instanceof C)
        ? `: ${(e as Error).message.replace(/pressKey \S+/g, 'a key press').replace(/\bDigit[0-9]\b/g, 'a key')}` : ''
      const failure = new FieldRefusedTypingError(`the focused field refuses pasted text, and typing it one key at a time failed${said}`)
      throw isEnvironmentStepFailure(e) ? markEnvironmentFailure(failure) : failure
    }
  }
}

/** Select what the focused field holds, so the text typed next replaces it (`SELECT_ALL`). */
async function selectAll(driver: FlowDriver): Promise<void> {
  try {
    await driver.pressKey(SELECT_ALL.code, [...SELECT_ALL.modifiers])
  } catch (e) {
    // `unsupported` from an agent before #1126, `device-lacks` from one after: Android below 13 either way, and the device
    // is not at fault, so a run keeps it for the next flow.
    if (selectAllRefused(e)) throw new DeviceLacksError(SELECT_ALL_REFUSED, { cause: e })
    throw e
  }
}

/** The refusal for a button this device lacks, or `null` to run. See `unavailableButton`. */
async function refuseButtons(flow: Flow, driver: FlowDriver, platform: string, timeoutMs: number): Promise<FlowResult | null> {
  let verdict = unavailableButton(flow, platform)
  if (verdict === 'needs-chrome') {
    if (!driver.chrome) return null
    // The step that could not be checked, not merely the first press: a `home` before it was never in question.
    const index = flow.steps.findIndex((s) => s.type === 'pressButton' && buttonAvailability(platform, s.name) === 'unknown')
    // The device's fault rather than the flow's, so neither refusal below is marked `beforeRun`: a device that never
    // describes itself, or whose session went while it was asked, may be one to leave. Returned rather than thrown, so
    // the run records this flow and goes on to the next, as a step's failure would.
    let chrome
    try {
      chrome = await driver.chrome(timeoutMs)
    } catch (e) {
      return refusedFlow(flow, index, `whether the device can press this could not be checked: ${e instanceof Error ? e.message : String(e)}`, { beforeRun: false })
    }
    if (chrome === null) {
      return refusedFlow(flow, index, `the device did not report its buttons within ${timeoutMs / 1000}s, so whether it can press this cannot be checked`, { beforeRun: false })
    }
    verdict = unavailableButton(flow, platform, chrome)
  }
  if (verdict === null || verdict === 'needs-chrome') return null
  return refusedFlow(flow, verdict.index, unavailableButtonMessage(verdict, platform), { beforeRun: true })
}

/** The screen a chrome describes, the shorter side first so a turn does not change it: iOS in points, Android in pixels. */
export function viewportOf(chrome: ChromePayload | null | undefined): Viewport | undefined {
  if (!chrome) return undefined
  const [w, h] = 'framePng' in chrome ? [chrome.logicalWidth, chrome.logicalHeight] : [chrome.screenWidth, chrome.screenHeight]
  if (!w || !h || w <= 0 || h <= 0) return undefined
  return { width: Math.min(w, h), height: Math.max(w, h) }
}

const sameViewport = (a: Viewport, b: Viewport): boolean =>
  Math.abs(Math.min(a.width, a.height) - b.width) < 0.5 && Math.abs(Math.max(a.width, a.height) - b.height) < 0.5

/** The first step that touches a point the flow wrote, which lands where that fraction of the screen is, or -1. */
/** The first step that touches a point a flow wrote, or -1: what makes a flow's `viewport` matter. */
export function firstPointStep(flow: Pick<Flow, 'steps'>): number {
  return flow.steps.findIndex((s) => s.type === 'tapPoint' || s.type === 'longPressPoint' || s.type === 'swipe'
    || (s.type === 'pinch' && Array.isArray(s.on)))
}

/** Steps that can stand between an offline device and the launch that starts its app: they touch and read nothing of the app's. */
const BEFORE_LAUNCH: ReadonlySet<Step['type']> = new Set(['clearState', 'setOrientation', 'setPosture', 'setNetwork'])

/** Whether `launchApp` is the next thing after step `index` that has to do with the app. */
const appStartsNext = (flow: Flow, index: number): boolean =>
  flow.steps.slice(index + 1).find((s) => !BEFORE_LAUNCH.has(s.type))?.type === 'launchApp'

export async function runFlow(flow: Flow, driver: FlowDriver, options: EngineOptions = {}): Promise<FlowResult> {
  const network = new FlowNetwork(driver, options.clock ?? REAL_CLOCK, options.networkAfter ?? 'online')
  let result: FlowResult
  try {
    result = await runSteps(flow, driver, options, network)
  } catch (e) {
    await network.restore()
    throw e
  }
  // After the last screen was taken, so the picture is of the app as the flow left it.
  const { restored, notRestored } = await network.restore()
  if (restored) result.networkRestored = restored
  if (notRestored !== undefined) result.networkNotRestored = notRestored
  return result
}

async function runSteps(flow: Flow, driver: FlowDriver, options: EngineOptions, network: FlowNetwork): Promise<FlowResult> {
  const timeoutMs = normalizeTimeoutMs(options.defaultTimeoutMs ?? DEFAULT_TIMEOUT_MS, 'default timeout')
  const pollIntervalMs = options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS
  const pace = new Pace(pollIntervalMs, options.clock ?? REAL_CLOCK)
  if (options.lastAction) pace.seed(options.lastAction)
  const paced = pace.watch(driver)
  const missing = missingSecret(flow, options.secrets)
  if (missing) return refusedFlow(flow, missing.index, missingSecretMessage(missing.name), { beforeRun: true })
  if (options.platform !== undefined) {
    const refused = await refuseButtons(flow, driver, options.platform, timeoutMs)
    if (refused) return refused
  }
  // A flow whose points were made on another screen is refused before it touches anything (#1125): the point would land
  // on whatever that screen's layout puts there. A device that cannot say its size is not refused — nothing to compare.
  const pointAt = firstPointStep(flow)
  let viewport: Viewport | undefined
  if (pointAt >= 0 && driver.chrome && (flow.viewport !== undefined || options.observeEffects === true)) {
    viewport = viewportOf(await driver.chrome(timeoutMs).catch(() => null))
    if (flow.viewport && viewport && !sameViewport(flow.viewport, viewport)) {
      const size = (v: Viewport) => `${v.width}×${v.height}`
      return refusedFlow(flow, pointAt, `this flow touches points made on a ${size(flow.viewport)} screen, and this device's is ${size(viewport)}: a point lands on whatever this screen shows there, so it is not run here`, { beforeRun: true })
    }
  }
  const started = Date.now()
  const steps: StepResult[] = []
  let failureMessage: string | undefined
  let failureKind: 'environment' | 'product' | undefined
  let deviceLacks = false
  let failureScreenshot: Uint8Array | undefined
  let screenshotMissed = false
  // What earlier touches brought, kept across steps that changed nothing — a toast outlives a step or two (review of #1125).
  const effects = new EffectWatch()
  const moves = options.judgeByShape ? new NumberMoves([...options.judgeByShape.values()].flat()) : undefined

  for (const [index, step] of flow.steps.entries()) {
    const started = describeStep(step)
    if (failureMessage !== undefined) {
      steps.push({ index, name: started, status: 'skipped', durationMs: 0 })
      continue
    }
    const stepStart = Date.now()
    pace.stepStarted()
    options.onStep?.({ index, name: started, phase: 'start', label: activityLabel(step) })
    const report: StepReport = {}
    const touched = () => ({
      ...(report.reach ? { reach: report.reach } : {}), ...(report.reachNote ? { reachNote: report.reachNote } : {}),
      ...(report.effect ? { effect: report.effect } : {}), ...(report.observed !== undefined ? { observed: report.observed } : {}),
      ...(report.byShape?.length ? { byShape: report.byShape } : {}),
      ...(report.pressed ? { pressed: report.pressed } : {}),
    })
    const expect = EXPECTING_STEPS.has(step.type) ? (step as { expect?: StepExpect }).expect : undefined
    const observing = options.observeEffects === true && !options.notObserved?.has(step)
    const watch = EXPECTING_STEPS.has(step.type) && (expect !== undefined || observing)
    try {
      // A point names no element to wait for, so it waits for the screen to stop moving (a piece springing back from a
      // missed drop was still travelling home when the next swipe grabbed at it; Verify, Android 16).
      const still = touchesAPoint(step) ? await waitForStill(paced, pollIntervalMs, options.clock) : undefined
      // A point is touched without reading the screen, so its effect needs a read of its own first: the still one. When the
      // touch is only observed, a read that fails leaves it unwatched, as `waitForStill` lets it. A step with its own `expect`
      // fails without the screen before: as the read's error when it throws, and as the environment's when it only timed
      // out on transient errors (#1500).
      if (watch && (step.type === 'tapPoint' || step.type === 'longPressPoint')) {
        report.screen = still ?? (expect ? await readScreen(paced, timeoutMs) : await readScreen(paced, timeoutMs).catch(() => undefined))
        // Without the screen before, a check the screen already met would pass for the touch's doing (#1500): refused
        // before the touch, since one that cannot be judged has no reason to reach the device.
        if (expect && !report.screen) {
          throw new EnvironmentStepError(`the screen before this touch could not be read within ${timeoutMs / 1000}s, so what it does could not be told from what was there already: it was not sent`)
        }
      }
      const applied = step.type === 'setNetwork' ? await network.set(step.network, appStartsNext(flow, index))
        : await executeStep(step, flow, paced, timeoutMs, pace, options.secrets, report)
      if (step.type === 'launchApp') await network.launched()
      if (!CHECK_STEPS.has(step.type) && !SELF_PACED.has(step.type)) pace.acted()
      if (expect && !SELF_PACED.has(step.type)) await confirmEffect(paced, expect, report, timeoutMs, pace)
      // A turn too: what it brought must not be taken for a later touch's.
      if (watch && observing) {
        const at = step.type === 'tapPoint' || step.type === 'longPressPoint' ? elementAt(report.screen ?? [], step.at) : undefined
        const target = at ?? started
        const look = await observeTouch(paced, report.screen, timeoutMs, pollIntervalMs, effects, {
          hidden: Object.values(options.secrets ?? {}),
          ...(report.touched ? { touched: report.touched } : {}),
        }, options.judgeByShape?.get(step), (reads, looks) => moves?.touched(target, reads, looks), options.clock)
        report.observed = look?.observed
        report.byShape = look?.byShape
      }
      network.assertHeld()
      // Known only once the launch answers, so the start mark carries the name without the relay's defaults.
      const name = step.type === 'launchApp' && applied ? describeLaunch(step.options, applied)
        : report.already ? `${started}: already ${onOff(step.type === 'turnOn')}${expect ? ', expect not checked' : ''}` : started
      const named = options.nameTouches && report.screen && report.touched ? nameOf(step, report.screen, report.touched, report.turned) : null
      const namedUntil = named && report.screen ? exactUntil(named.selector, report.screen) : undefined
      steps.push({ index, name, status: 'passed', durationMs: Date.now() - stepStart, ...touched(),
        ...(named ? { named: named.selector, ...(named.byState ? { namedByState: true as const } : {}) } : {}), ...(namedUntil ? { namedUntil } : {}) })
      options.onStep?.({ index, name, phase: 'end', status: 'passed' })
    } catch (e) {
      const name = started
      const said = e instanceof Error ? e.message : String(e)
      // An app that behaved as online because it was: the check that failed is not the product's.
      const broke = network.brokeOffline() && said !== LOST
      const message = broke ? `${said} — ${LOST}` : said
      failureMessage = `${name}: ${message}`
      if (failureKind === undefined) failureKind = broke || isEnvironmentStepFailure(e) ? 'environment' : 'product'
      if (e instanceof DeviceLacksError) deviceLacks = true
      const suggestions = e instanceof StepFailure ? e.suggestions : undefined
      const anchorFailure = e instanceof StepFailure ? e.anchorFailure : undefined
      const failed: StepResult = {
        index, name, status: 'failed', durationMs: Date.now() - stepStart, message, ...(suggestions ? { suggestions } : {}), ...touched(),
        ...(anchorFailure ? { anchorFailure } : {}),
      }
      steps.push(failed)
      const load = pace.load
      options.onStep?.({ index, name, phase: 'end', status: 'failed' })
      const cpu = askHostCpu(driver)
      failureScreenshot = await captureScreenshot(driver, FAILURE_SCREENSHOT_TIMEOUT_MS)
      const hostCpuPercent = await cpu
      if (hostCpuPercent !== undefined) load.hostCpuPercent = hostCpuPercent
      if (load.screenReads > 0 || load.hostCpuPercent !== undefined) failed.load = load
      if (failureScreenshot === undefined) screenshotMissed = true
    }
  }

  const result: FlowResult = {
    name: flow.name,
    status: failureMessage === undefined ? 'passed' : 'failed',
    steps,
    // Before the last-screen capture: it is evidence taken after the flow, not part of how long the flow took.
    durationMs: Date.now() - started,
  }
  if (failureMessage === undefined && options.captureLastScreen) {
    const shot = await captureScreenshot(driver, LAST_SCREEN_TIMEOUT_MS)
    if (shot !== undefined) result.lastScreenshot = shot
    else screenshotMissed = true
  }
  if (flow.file !== undefined) result.file = flow.file
  if (options.observeEffects && viewport) result.viewport = viewport
  if (failureMessage !== undefined) result.failureMessage = failureMessage
  if (failureKind !== undefined) result.failureKind = failureKind
  if (deviceLacks) result.deviceLacks = true
  if (failureScreenshot !== undefined) result.failureScreenshot = failureScreenshot
  if (screenshotMissed) result.screenshotMissed = true
  const last = pace.last
  if (last) result.lastAction = last
  return result
}
