/**
 * When each device was last acted on, so a tree read soon after an action connects anew and waits its quiet out
 * (`AdbWrapper.dumpUiHierarchy`). Read on a connection kept from before it, the screen could still be the one the
 * action is about to replace.
 *
 * What a relay message does to the clock:
 * - `answered`: running until the reply that carries its `requestId` goes out, then counted from there. A launch or a
 *   `pm clear` takes longer than the window, so counting from its start would call the screen settled before it is up.
 * - `moment`: no reply; counted from when it came.
 * - `awaited`: no reply and it takes a while (a turn, a fold): the handler reports its end with `track`.
 * - `none`: reads, and settings of the stream or of what is observed. Named here one by one: anything not named counts as
 *   a `moment`, and `ActionClock.test.ts` fails for a message the agent handles and this table does not name.
 */
export type ActionKind = 'answered' | 'moment' | 'awaited' | 'none'

export const ACTION_KINDS: Readonly<Record<string, ActionKind>> = {
  'device:boot': 'answered',
  'device:shutdown': 'answered',
  'device:run-reset': 'answered',
  'device:keyboard-set': 'answered',
  'app:install': 'answered',
  'app:launch': 'answered',
  'app:clear-state': 'answered',
  'open-url': 'answered',
  'network:set': 'answered', // an app shows its offline banner
  'clipboard:read': 'answered', // a cut presses a key
  'clipboard:write': 'answered', // a paste follows it
  'input:touch:start': 'moment',
  'input:touch:move': 'moment',
  'input:touch:end': 'answered',
  'input:touch:cancel': 'moment',
  'input:pinch:start': 'moment',
  'input:pinch:move': 'moment',
  'input:pinch:end': 'answered',
  'input:rotate': 'awaited',
  'input:posture': 'awaited',
  'input:button': 'answered',
  'input:type': 'answered',
  'input:key': 'answered',
  'input:keyboard:toggle': 'none', // the viewer's own switch
  'stream:request-idr': 'none',
  'screenshot:request': 'none',
  'network:request-state': 'none',
  'ui:field:request': 'none',
  'ui:keyboard:request': 'none',
  'ui:reach:request': 'none',
  'ui:tree:request': 'none',
  'app:logs:watch': 'none',
  'app:logs:unwatch': 'none',
  'capture:observe': 'none',
}

/** As long as flow-runner lets a screen slide in before a touch (`TRANSITION_MS`). */
const RECENT_MS = 600
/** An action whose reply never came (a message dropped for a malformed field) stops counting as running. */
const GIVE_UP_MS = 120_000

export class ActionClock {
  private readonly last = new Map<string, number>()
  private readonly running = new Map<string, { deviceId: string; since: number }>()
  private nextTracked = 0

  constructor(private readonly now: () => number = Date.now) {}

  /** A message from the relay, before it is handled. */
  received(deviceId: string, type: string, requestId?: string): void {
    const kind = ACTION_KINDS[type] ?? 'moment'
    if (kind === 'none') return
    this.last.set(deviceId, this.now())
    if (kind === 'answered' && requestId) this.running.set(requestId, { deviceId, since: this.now() })
  }

  /** A reply on its way out: the action it answers has ended. */
  answered(requestId: string): void {
    const action = this.running.get(requestId)
    if (!action) return
    this.running.delete(requestId)
    this.last.set(action.deviceId, this.now())
  }

  /** An action that answers nothing, for as long as it runs. */
  track(deviceId: string, action: Promise<unknown>): void {
    const id = `tracked:${++this.nextTracked}`
    this.running.set(id, { deviceId, since: this.now() })
    void action.catch(() => {}).then(() => this.answered(id))
  }

  /** Whether the device is being acted on, or was in the last `RECENT_MS`. */
  recent(deviceId: string): boolean {
    const now = this.now()
    let running = false
    for (const [id, action] of this.running) {
      if (now - action.since > GIVE_UP_MS) this.running.delete(id)
      else if (action.deviceId === deviceId) running = true
    }
    return running || now - (this.last.get(deviceId) ?? -Infinity) < RECENT_MS
  }
}
