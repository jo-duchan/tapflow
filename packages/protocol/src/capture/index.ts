import type { BrowserToRelay, FieldReadReason, FocusedField, KeyboardState, TouchLanding, TouchObservation } from '../index.js'

/**
 * Flow Capture's record (#1125), as the relay keeps it and returns it from `/api/v1/sessions/:id/capture/snapshot`.
 * Not a WebSocket message: here because the relay writes it and flow-runner's capture module reads it, and two copies
 * of its shape would drift. Types only — the main entry's rule.
 */

/** The browser messages a capture keeps: the inputs, and the commands that change what is on the device. */
export type CapturedMessage = Extract<BrowserToRelay, { type:
  | 'input:touch:start' | 'input:touch:move' | 'input:touch:end' | 'input:touch:cancel'
  | 'input:pinch:start' | 'input:pinch:move' | 'input:pinch:end'
  | 'input:key' | 'input:button' | 'input:type' | 'input:rotate' | 'input:posture' | 'input:keyboard:toggle'
  | 'app:install' | 'app:launch' | 'app:clear-state' | 'open-url'
  | 'clipboard:write' | 'clipboard:read' | 'network:set'
}>

export type CaptureEntry =
  /** `at` is the relay's clock when it passed the message on. */
  | { at: number; kind: 'input'; msg: CapturedMessage }
  /** The agent's answer to an acked input, so a refused or failed one can be told from one that landed. */
  | { at: number; kind: 'ack'; requestId: string; ok: boolean }
  /** The device's chrome changed (a turn, a fold), images emptied. `unknown`: agent chrome is not validated by the
   *  relay, so a reader narrows it. It lags a turn by 0.6–3.6 s, so it describes the steps, it does not place them. */
  | { at: number; kind: 'chrome'; chrome: unknown }
  /** Whether the device is off the network, as its agent reported it: what the capture starts with, and each report
   *  after. A step taken offline is replayed offline, though the switch may be out of the range or the capture. */
  | { at: number; kind: 'network'; offline: boolean }
  /**
   * The keyboard-focused text field, read by the relay while the person was typing (#1135): what the keys really typed,
   * which the keys alone cannot say (the device's IME, its language, Caps Lock). `focus` is read at a run's first
   * character and says which field it went into; `value` is read once the person has paused and says what it holds.
   * `requestedAt` is when the relay asked and `at` when the answer came, so a reader can tell a read that saw the
   * field after the last key and before the next input from one that raced either.
   */
  | { at: number; kind: 'field'; phase: 'focus' | 'value'; requestedAt: number; field: FocusedField | null; reason?: FieldReadReason; keyboard?: KeyboardState; language?: string }
  /**
   * The soft keyboard, read by the relay around a person's inputs (#1135): what tells a tap on the keyboard from a tap
   * on the app. `settled` is a read that matched the one before it, taken once the keyboard stopped moving.
   */
  | { at: number; kind: 'keyboard'; requestedAt: number; keyboard: KeyboardState; settled: boolean }
  /** What a gesture's touch-down hit, seen from inside the app (record-time observation): `requestId` is the gesture's
   *  `input:touch:end`'s. Absent for a touch the agent could not observe — a reader falls back per touch. */
  | { at: number; kind: 'touched'; requestId: string; touched: TouchObservation }
  /** Where a gesture went down, from the agent (#1214): `requestId` is its `input:touch:end`'s. Absent for a touch the
   *  agent could not place, and from an agent that sends none — a reader falls back per touch. */
  | { at: number; kind: 'landed'; requestId: string; landed: TouchLanding }
  /** The agent could not read in time what a tap hit (`capture:missed`): `requestId` is its `input:touch:end`'s. */
  | { at: number; kind: 'missed'; requestId: string }

export interface CaptureSnapshot {
  id: string
  takenAt: number
  entries: CaptureEntry[]
  /** Entries were dropped to stay inside the budget: moves thinned (a gesture keeps its last one), then old gestures. */
  thinned: boolean
  /** The `requestId`s of the inputs whose screen the relay holds a picture of (1b-3b), read one at a time from
   *  `GET …/capture/snapshot/thumbnails/:requestId`. Absent from a relay that keeps none. */
  thumbnails?: string[]
  /** Why the relay kept no picture of an input, by its `requestId`, for the reasons a person can act on: `keyboard`, the
   *  reads could not show the touch was off the soft keyboard; `typed`, it began right after typing into a field not
   *  known to show its text. Absent from a relay that does not say, and for an input with a picture or none sent. */
  thumbnailRefusals?: Record<string, 'keyboard' | 'typed'>
}
