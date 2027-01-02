import type { InputErrorReason } from '@tapflowio/protocol'

/** Every reason this build knows: exhaustive, so a new one is a compile error here rather than an unknown one. */
const INPUT_ERROR_REASONS: Record<InputErrorReason, true> = {
  'not-booted': true, 'channel-unavailable': true, 'channel-starting': true, 'dispatch-failed': true,
  unsupported: true, malformed: true, 'no-gesture': true, 'not-session-owner': true, unconfirmed: true,
  // Nothing was sent (#1126), so it never may have landed: an ack is recorded and Match leaves the input out.
  'device-lacks': true,
  // Nothing was sent either (F8): the field refuses paste, and iOS did not send the chord.
  'field-refused': true,
  // Nothing typed either (#1404): the app's own input rules refused the text.
  'input-rejected': true,
}

/** An input error that says the input may have reached the device: `unconfirmed`, or a present reason this build does
 *  not know, which protocol's rule reads as `unconfirmed`. Present means a non-empty string; absent is a refusal. */
export function mayHaveLanded(reason: unknown): boolean {
  if (typeof reason !== 'string' || reason === '') return false
  return reason === 'unconfirmed' || !Object.hasOwn(INPUT_ERROR_REASONS, reason)
}
