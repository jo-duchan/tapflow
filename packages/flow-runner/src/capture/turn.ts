import { fromFramePoint, toFramePoint, type InterfaceTurn } from '@tapflowio/protocol/screen'
import type { StepRange } from './range.js'
import type { Fingers, Point, RawStep, TimedMessage } from './segment.js'

// Match replays a range on a device it reset, and a recorded iOS point is in the portrait framebuffer, so it means the
// element the person touched only at the app's turn they touched it at (#1428). Held at the other landscape, the same
// point is the element 180° across. These say which turn that was, and carry a point to the turn the replay is at.

/** A quarter turn the agents make on `input:rotate`: clockwise adds 90 on both platforms. */
export type Direction = 'clockwise' | 'counterclockwise'

const TURNS = [0, 90, 180, 270] as const
const asTurn = (n: number): InterfaceTurn => (((n % 360) + 360) % 360) as InterfaceTurn

/** The turn a step's chrome says the device is held at, where it can say: iOS's `streamRotation` on a one-panel device,
 *  Android's `bodyRotation`. A multi-panel iOS device's value includes its panel's own turn (#1116), and Android's scrcpy
 *  path carries none. */
export function chromeTurn(chrome: unknown): InterfaceTurn | undefined {
  if (typeof chrome !== 'object' || chrome === null) return undefined
  const c = chrome as Record<string, unknown>
  const turn = 'framePng' in c ? (c['scaleBasis'] !== undefined ? undefined : c['streamRotation']) : c['bodyRotation']
  return TURNS.find((t) => t === turn)
}

const TOUCHES = new Set<RawStep['kind']>(['tap', 'longPress', 'swipe', 'holdDrag', 'pinch'])

/** A rotate the replay sends: one the agent refused when it was recorded turned nothing then and is not sent again. */
const sentRotate = (s: RawStep): s is Extract<RawStep, { kind: 'rotate' }> => s.kind === 'rotate' && s.outcome !== 'refused' && !s.dropped

/**
 * How the device was held when the range began, for Match to turn it back to exactly that before it replays: not only
 * which way (`rangeStartOrientation`), since the two landscapes put a point at opposite ends.
 *
 * Read off the range's first touch rather than its first step. A chrome lags a turn (`StepBase.chrome`), but a person
 * touches only once the screen has turned: until then the device's frame has turned around an app still drawn the old
 * way, and what they mean to press is not where they see it. The quarter turns replayed between the start and that
 * touch are taken back off it. A turn to a named orientation (an older viewer's) cannot be taken back, and a range with
 * no touch has nothing better: the first step's chrome is read then. Undefined where no chrome can say.
 */
export function rangeStartTurn(steps: readonly RawStep[], range: StepRange): InterfaceTurn | undefined {
  const first = chromeTurn(steps[range.start]?.chrome)
  let quarters = 0
  // The turns sent before the touch: each one's chrome, read before it turned anything, and the quarter it turned.
  const sent: Array<{ at: number | undefined; quarter: number }> = []
  for (let i = range.start; i < range.end; i++) {
    const s = steps[i]!
    if (sentRotate(s)) {
      if (!s.to || !('direction' in s.to)) return first
      const quarter = s.to.direction === 'clockwise' ? 1 : -1
      quarters += quarter
      sent.push({ at: chromeTurn(s.chrome), quarter })
      continue
    }
    if (!TOUCHES.has(s.kind)) continue
    let at = chromeTurn(s.chrome)
    // Touched before the chrome showed the last turns (Android re-sends it up to 3.6 s later): every sent turn moves the
    // device a quarter, so a touch still reading what the device held before a turn is reading late, by every turn back
    // to the first whose own chrome read the same (review; CodeRabbit on #1433: two turns, one late chrome).
    let missed = 0
    for (let k = sent.length - 1; k >= 0 && at !== undefined && sent[k]!.at === at; k--) missed += sent[k]!.quarter
    if (at !== undefined) at += missed * 90
    return at === undefined ? first : asTurn(at - quarters * 90)
  }
  return first
}

/** The app's turn when the person touched, as the app said it (`TouchObservation.interfaceTurn`). */
export function recordedAppTurn(raw: RawStep): InterfaceTurn | undefined {
  return 'touched' in raw ? raw.touched?.interfaceTurn : undefined
}

/**
 * The app's turn at each step as it was recorded, by index into `steps`: its own report, else the nearest touch's
 * between the same two sent rotates — the app turns only when the device does, and a pinch or a touch the app did not
 * report was made at the same turn as the touches around it.
 */
export function recordedTurns(steps: readonly RawStep[]): Array<InterfaceTurn | undefined> {
  const out: Array<InterfaceTurn | undefined> = steps.map(recordedAppTurn)
  let from = 0
  for (let i = 0; i <= steps.length; i++) {
    if (i < steps.length && !sentRotate(steps[i]!)) continue
    for (let j = from; j < i; j++) {
      if (out[j] !== undefined) continue
      let near: InterfaceTurn | undefined
      for (let d = 1; near === undefined && (j - d >= from || j + d < i); d++) near = (j - d >= from ? recordedAppTurn(steps[j - d]!) : undefined) ?? (j + d < i ? recordedAppTurn(steps[j + d]!) : undefined)
      out[j] = near
    }
    from = i + 1
  }
  return out
}

/**
 * The quarter turns from `from` to `to`, fewest first. Two either way to the upside down: through `via` when it is one
 * of the landscapes beside it, since an app that does not turn upside down stays in the landscape it came through, and
 * the person's came through the one the app was at.
 */
export function turnsBetween(from: InterfaceTurn, to: InterfaceTurn, via?: InterfaceTurn): Direction[] {
  switch (asTurn(to - from)) {
    case 0: return []
    case 90: return ['clockwise']
    case 270: return ['counterclockwise']
    default: return via !== undefined && via === asTurn(from - 90) ? ['counterclockwise', 'counterclockwise'] : ['clockwise', 'clockwise']
  }
}

/** Whether a point at one turn can be carried to the other: the same shape of screen, so the app draws the same layout
 *  (the two landscapes, or upright and upside down). Across shapes the app lays itself out again, and no point in one
 *  is the same element in the other. */
export const sameScreenShape = (a: InterfaceTurn, b: InterfaceTurn): boolean => asTurn(a - b) % 180 === 0

/**
 * The step with its points carried from the app's turn it was recorded at to the one the replay is at: the same place in
 * the app, so the replay touches what the person touched, and the step is matched on it (#1428). The step as it is when
 * either turn is unknown, they agree, they are not the same shape (`sameScreenShape`), or its points are Android's own frame
 * (`space: 'frame'`), which is not turned by the app.
 */
export function replaced(raw: RawStep, recorded: InterfaceTurn | undefined, replay: InterfaceTurn | undefined): RawStep {
  if (recorded === undefined || replay === undefined || recorded === replay || !sameScreenShape(recorded, replay)) return raw
  if ('space' in raw && raw.space === 'frame') return raw
  const p = ([x, y]: Point): Point => toFramePoint(replay, fromFramePoint(recorded, [x, y]))
  const xy = (o: { x: number; y: number }) => { const [x, y] = p([o.x, o.y]); return { ...o, x, y } }
  const messages: TimedMessage[] = raw.messages.map((m) => {
    const msg = m.msg
    if (msg.type === 'input:touch:start' || msg.type === 'input:touch:move') return { ...m, msg: { ...msg, payload: xy(msg.payload) } }
    if (msg.type === 'input:pinch:start' || msg.type === 'input:pinch:move') return { ...m, msg: { ...msg, payload: { ...msg.payload, f0: xy(msg.payload.f0), f1: xy(msg.payload.f1) } } }
    return m
  })
  switch (raw.kind) {
    case 'tap': case 'longPress': return { ...raw, point: p(raw.point), messages }
    case 'swipe': case 'holdDrag': return { ...raw, from: p(raw.from), to: p(raw.to), messages }
    case 'pinch': return { ...raw, start: raw.start.map(p) as Fingers, end: raw.end.map(p) as Fingers, messages }
    default: return raw
  }
}
