import type { BrowserInbound } from '@tapflowio/protocol'

/**
 * What this client does with each message a browser socket can receive.
 *
 * The dashboard has had one of these since the wire-contract work found six messages being dropped there
 * with three different reasons that looked identical in code — "handled elsewhere", "deliberately ignored"
 * and "nobody wrote it" are all an absent branch. Both other browser-role clients had the same gap and no
 * such table; #544 is that, and #512's session-lifecycle work is what it would have prevented.
 *
 * `satisfies Record<BrowserInbound['type'], Disposition>` is what makes it a decision rather than an
 * oversight: **a message added to the wire breaks this file** until someone picks a category. The key set is
 * the compiler's, so there is nothing here to go stale.
 *
 * The value is deliberately *not* the dashboard's `at`. That one names which of five components handles the
 * message, a question worth asking there and constant here — every inbound comparison in this package is in
 * `client.ts` (measured: `tools.ts` and `index.ts` contain none).
 *
 * **And most entries get no sentence.** A first version wrote one for all 29, which produced twenty lines
 * saying `settles \`installApp\`` under the key `app:install-done` — the key restated, and the kind of
 * filler that teaches a reader to skim the six entries that do carry something. A symmetric request/reply
 * pair gets `settles` and the method name; prose is reserved for what a reader would otherwise get wrong.
 *
 * `scripts/__tests__/clientInboundDisposition.test.mjs` holds both directions: a `settles` or `does` entry
 * must have a real comparison or `case` label in the package's source, and an `ignored` entry must have
 * none. The second half is the one the dashboard's check lacks — there, a message quietly starting to be
 * handled while the table still says `ignored` is invisible.
 */
type Disposition =
  /** Read, and it does the one thing its name implies: settles the request it answers. The value is the
   *  method, which is the only part a reader cannot get from the literal. **No sentence** — a symmetric
   *  request/reply pair has nothing to say that its own name does not, and writing one anyway is how a
   *  table becomes something people skim. */
  | { settles: string }
  /** Read, and it does more than settle one request — or something a reader would get wrong. These are
   *  the entries worth prose, and there are few of them on purpose. */
  | { does: string }
  /** Deliberately not read. The reason is the value, because a reason nobody wrote down becomes an
   *  oversight the next time someone reads the file. */
  | { ignored: string }

export const INBOUND_DISPOSITION = {
  'agents:listed': { settles: 'listDevices' },
  'session:joined': { settles: 'connectDevice' },
  // Not a general escape hatch: as of L5d every producer of this message answers one specific
  // `session:start`, and it carries the closed `reason` that says what the caller should do next.
  'error': { does: 'settles `connectDevice` as a refusal with `reason` as well as the prose; an unaddressed one from an older relay settles nothing and is logged once as skew' },
  'session:agent-away': { does: 'records that the agent went away — suspends the optimistic input path' },
  'session:rebound': { does: 'records that the device binding is gone until something boots again; the relay answers a stranded boot itself (#885)' },
  'session:terminated': { does: 'records the end, and rejects that session\'s waiters with the reason' },
  'device:ready': { settles: 'bootDevice' },
  'device:boot-error': { settles: 'bootDevice' },
  'device:leased': { ignored: 'Answers `device:lease`, which this client never sends: an MCP agent picks its device, and a lease is the flow runner\'s.' },
  'device:lease-refused': { ignored: 'Answers `device:lease`, which this client never sends.' },
  'device:boot-waiting': { ignored: 'Sent only for a person\'s boot: an automated client is refused (`device:boot-error` with a `reason`) instead of held.' },
  'device:shutdown-done': { settles: 'shutdownDevice' },
  'device:shutdown-error': { settles: 'shutdownDevice' },
  'app:install-done': { settles: 'installApp' },
  'app:install-error': { settles: 'installApp' },
  'app:launch-done': { settles: 'launchApp' },
  'app:launch-error': { settles: 'launchApp' },
  'app:clear-state-done': { settles: 'clearState' },
  'app:clear-state-error': { settles: 'clearState' },
  'open-url:done': { settles: 'openUrl' },
  'open-url:error': { settles: 'openUrl' },
  'input:done': { does: 'settles `awaitInputAck`; a correlated one also records that this session acks' },
  'input:error': { settles: 'awaitInputAck' },
  'input:type-done': { settles: 'typeText' },
  'input:type-error': { settles: 'typeText' },

  // ── deliberately not read ─────────────────────────────────────────────────────────────────────────

  'device:keyboard-set-done': {
    ignored: 'Never requested: an agent drives the device as it finds it, and `run_flow` resets nothing beyond the '
      + 'flow\'s own clearState (the guide says so). The dashboard\'s replay asks for it; a `flow run` boot resets it '
      + 'with the rest of its run reset, in the agent.',
  },
  'device:keyboard-set-error': {
    ignored: 'Never requested, for the reason its `-done` is not read.',
  },
  'device:run-reset-done': { settles: 'runReset' },
  'device:run-reset-error': { settles: 'runReset' },

  'device:booting': {
    ignored: 'Not "no consumer" — it is the only signal separating "the agent picked the boot up" from '
      + '"nothing happened" during `bootDevice`\'s wait. It is ignored because it settles nothing: the '
      + 'waiter is for the `device:ready` / `device:boot-error` pair, and a progress frame answers neither. '
      + 'A boot the agent silently drops or supersedes is #526, and reading this would not fix it: both agents '
      + 'send this *before* every supersede check, so a superseded boot has already sent one and the winner '
      + 'sends a second — and it carries no `requestId` by design, so neither can be attributed. Only the '
      + 'dropped path returns before the send, which makes absence all you get there.',
  },
  'clipboard:data': {
    ignored: 'There is no clipboard tool here. The bridge is a viewer feature: the payload lands on the '
      + 'reader\'s host OS clipboard, which an MCP process does not have in any useful sense.',
  },
  'clipboard:error': { ignored: 'Same as `clipboard:data` — nothing in this package sends a clipboard request.' },
  'clipboard:write-done': {
    ignored: 'Same as `clipboard:data` — this package sends no `clipboard:write`, so a confirmation here answers '
      + 'nothing it asked for.',
  },
  'network:state': {
    does: 'answers `set_network` and `run_flow`\'s `setNetwork`, and is kept per session: a flow puts the network back where it was, and a '
      + 'device that came back online by itself fails the flow that had it offline',
  },
  'network:error': { does: 'answers `set_network` and `run_flow`\'s `setNetwork` with why it could not be sent' },
  'keyboard:toggled': {
    ignored: 'Nothing here sends `input:keyboard:toggle`. It reports the on-screen keyboard\'s visibility, '
      + 'which is a viewer concern — this client has no surface to reflect it on.',
  },
  'device:postures': {
    does: 'kept per session for `run_flow`\'s `setPosture`, which picks the end of the list it names and waits '
      + 'for a later one whose current posture is that id. No tool of its own changes a posture.',
  },
  'session:chrome': {
    does: 'kept per session for `run_flow`, which checks a flow\'s `pressButton` steps against the buttons the device '
      + 'declares before replaying it, and reads which way the device is held for `setOrientation`. The bezel '
      + 'geometry it also carries is for drawing a frame, which this client does not.',
  },
  'session:deviceInfo': {
    ignored: 'Nothing here displays a device; `list_devices` already carries its name and platform. The only '
      + 'reader in the repo is flow-runner, which copies it into a run\'s video (A4).',
  },
  'app:log': {
    ignored: 'Logs are for a person watching in the dashboard; an agent tool does not consume them.'
  },
  'app:log:run': {
    ignored: 'The relay watches an app\'s logs only for a dashboard holder, so this client is never sent one.'
  },
  // This client drives a session; it never watches one, so the four watch replies have no waiter here.
  'watch:started': { ignored: 'Answers `watch:start`, which this client never sends.' },
  'watch:refused': { ignored: 'Answers `watch:start`, which this client never sends.' },
  'watch:holder-left': { ignored: 'Sent only to a watching socket; this client never watches.' },
  'watch:ended': { ignored: 'Sent only to a watching socket; this client never watches.' },
  'watch:action': { ignored: 'Sent only to a watching socket; this client never watches.' },
  'watch:capture-phase': { ignored: 'Sent only to a watching socket; this client never watches.' },
  'watch:capturing': { ignored: 'Sent only to a watching socket; this client never watches.' },
  'session:stream-done': { settles: 'setSessionStream' },
  'session:stream-error': { settles: 'setSessionStream' },
  'capture:observe-done': { settles: 'observe' },
  'capture:observe-error': { settles: 'observe' },
  'capture:observation': {
    does: 'Settles nothing: passed to `onObservation` listeners, which MCP Flow Capture (L6a) pairs with its touches by '
      + '`requestId`. One that arrives after its capture closed has no listener and is dropped.',
  },
} satisfies Record<BrowserInbound['type'], Disposition>
