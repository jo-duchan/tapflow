import type { InputErrorReason } from '@tapflowio/protocol'

/**
 * What a tester is told when an input fails, keyed by the reason.
 *
 * Keyed exhaustively so a new reason cannot be added without deciding what the user is told — the
 * same rule `SESSION_ENDED_NOTICE` states in `src/pages/QASession.tsx`, and the reason a closed
 * literal union exists. `null` means the reason is shown nowhere, which is a decision per entry
 * rather than a default.
 *
 * The copy lives here and not in the agents on purpose. `message` on the wire is free prose each
 * agent owns; `reason` is the contract. Rendering `message` would make an agent's English the UI's
 * copy — unlocalisable, and written by the layer furthest from the reader. `message` is carried as
 * the description instead, where its diagnostic detail (`unknown key code: KeyFoo`) belongs.
 */
export interface InputErrorNotice {
  /** What happened, in the reader's terms — not the wire's. */
  title: string
  /** What to do about it. The protocol's per-reason advice is written for a program ("rebind"); this
   *  is the same advice for a person. */
  action: string
}

export const INPUT_ERROR_NOTICE: Record<InputErrorReason, InputErrorNotice | null> = {
  // The channel is gone and will not come back on its own. #464 (a helper binary that is missing or
  // built for the wrong architecture) lands here and is not fixed by restarting the device, so the
  // action names the agent rather than the device.
  'channel-unavailable': {
    title: 'Input is not reaching this device',
    // Names no cause. The reason covers two of them — an agent that is gone, and a session this relay
    // no longer has — and the second says nothing about any agent's health, so an action that sent the
    // reader to the Mac was wrong for it (#492). The specific cause arrives in `message` and is shown
    // beside this.
    action: 'Rejoin the session to continue.',
  },
  // Deliberately not folded into the line above: the protocol prescribes a *different* action for
  // this one ("boot the device"), and one sentence cannot give both.
  'not-booted': {
    title: 'The device is not running',
    action: 'Start it again to continue testing.',
  },
  // Reached on a channel that looked healthy. The measured producer is an Android emulator that is
  // gone: on the default backend `isReady()` only means "we have not closed it", so the dispatch is
  // attempted and the RPC rejects (4ms, `ECONNREFUSED`) — see `android-agent/AGENTS.md`. The protocol
  // allows one retry, and for that case a retry is free because nothing was applied. It is *not* free
  // for the narrower case of an emulator still connected but not answering, where the call times out
  // without saying whether the input landed; `android-agent` records that a retry there can double
  // the input, and that the eventual answer is a distinct "unknown, do not retry" reason rather than a
  // shorter deadline. Until that reason exists this cell cannot separate the two, so the copy stops at
  // one retry rather than inviting repeats.
  'dispatch-failed': {
    title: 'The device rejected that input',
    action: 'Try once more. If it keeps failing, restart the device.',
  },
  // About the input, not the channel: this build of the agent cannot express it on the connection in
  // use. Retrying is guaranteed to fail, so the action says so rather than suggesting a retry.
  unsupported: {
    title: 'That input is not supported on this device',
    action: 'Everything else still works — this one has no equivalent here.',
  },
  // The dashboard sent something incomplete. That is our bug, and a tester reporting it is the only
  // way it gets found, so it is never silent.
  malformed: {
    title: 'tapflow sent a malformed input',
    action: 'This is a bug in tapflow — please report it with what you were doing.',
  },
  // Silent: the channel is coming up and the measured window is 186–247ms. Only standalone inputs (a
  // key, a button) are ever refused for this — a continuation frame is judged on gesture ownership
  // first — and pressing again is the instinct anyway. An error here would be noise for something
  // already fixed by the time it was read.
  'channel-starting': null,
  // Silent: the gesture this frame belonged to is gone, which happens on the first gesture after any
  // helper death because the replacement is eager. A fresh gesture normally works. The guarantee is
  // not "the next one lands" — a helper that keeps dying before it is ready refuses every terminal
  // frame — but that case exhausts the respawn budget and surfaces as `channel-unavailable`, so it
  // is bounded and ends up visible.
  'no-gesture': null,
  // **Reachable, and a first draft had this as `null` on the grounds that it was not.** The claim was that
  // this viewer only ever sends input for the session it joined, so the relay could never address it here.
  // That is true of the join and false of the reconnect: `DeviceViewer` re-sends `session:start` from an
  // effect on every `connected` edge, while the pointer handlers in the platform viewers are not gated on
  // `joined` at all — so a tap between the socket coming back and the re-join being answered is refused,
  // and a Wi-Fi blip or a laptop waking is all it takes.
  //
  // (An earlier version of this note blamed an unguarded `session:leave` stripping ownership from a mounted
  // viewer. That was true when written and stopped being true inside the same change, which widened the
  // ownership check to `session:leave` among others. The reachable path is the ordinary one above.)
  //
  // Silent here is the #426 symptom exactly — a picture that keeps updating while input stops working, with
  // nothing said. The action names re-entering the session rather than the device, because nothing about the
  // device is wrong: the frame was refused at the relay's door and never reached it.
  'not-session-owner': {
    title: 'This session is no longer yours',
    action: 'Go back and open the device again — another tester may have taken it. Nothing you just did reached the device.',
  },
  // Reached today by every reason this build does not know (`resolveInputError`): a newer agent said something this
  // dashboard cannot name, so all it can say is that the input may or may not have landed. No in-repo agent sends
  // `unconfirmed` on `input:error`, the only reply this viewer reads (the iOS agent sends it on `input:type-error`).
  // Generic on purpose, since it stands for reasons not written yet: look before repeating, never "try again".
  unconfirmed: {
    title: 'Not sure that input reached the device',
    action: 'Check the screen before doing it again — it may already have happened.',
  },
  // Android below 13 cannot hold keys together (#1126): nothing was sent, and the same keys never will be on this device.
  'device-lacks': {
    title: "This device can't press that key or combination",
    action: 'Everything else still works. Key combinations need Android 13 or later.',
  },
  // Exhaustiveness today: iOS sends it on `input:type-error` only, which this viewer does not send (a browser paste is
  // `clipboard:write`, #1443). Copy rather than `null`, so a producer on `input:error` is not silent.
  'field-refused': {
    title: "This field doesn't accept pasted text",
    action: 'Nothing was typed. Type it on the keyboard instead.',
  },
  // Exhaustiveness today, as the entry above: sent on `input:type-error` only (#1404).
  'input-rejected': {
    title: "The app didn't accept that text",
    action: 'Nothing was typed. The field limits what it takes, such as its length or characters.',
  },
}

/**
 * Resolve a wire `reason` to the copy to show and the key to dedupe on.
 *
 * Takes `string | undefined` rather than `InputErrorReason | undefined` on purpose. The parameter's
 * whole job is to absorb values this build does not know about — a newer agent against an older
 * dashboard — and typing it as the union would describe that case as impossible while it is exactly
 * the case being handled.
 *
 * Absence resolves to `channel-unavailable`: absence means *unknown*, never *fine* (an agent older than #490 omits
 * the field). Every in-repo producer now sends one — the relay was the last that did not (#492) — so absence today
 * means an older agent, nothing else. A reason this build does not recognise resolves to `unconfirmed`, the
 * protocol's rule since #1398: a newer agent said something this dashboard cannot name, and "rejoin the session",
 * which it read as until then, is the wrong advice for most reasons a later release adds. Present means a non-empty
 * string. Resolving the *key* as well as the copy is what keeps two different unknown reasons from stacking two
 * identical toasts.
 *
 * `Object.hasOwn`, not `in` — `'toString' in INPUT_ERROR_NOTICE` is true, and a reason of `toString`
 * would otherwise return a function as the notice.
 */
export function resolveInputError(
  reason: string | undefined,
): { key: InputErrorReason; notice: InputErrorNotice | null } {
  const key: InputErrorReason =
    reason === undefined || reason === '' ? 'channel-unavailable'
      : Object.hasOwn(INPUT_ERROR_NOTICE, reason) ? (reason as InputErrorReason)
        : 'unconfirmed'
  return { key, notice: INPUT_ERROR_NOTICE[key] }
}
