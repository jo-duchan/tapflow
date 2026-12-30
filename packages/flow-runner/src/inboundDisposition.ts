import type { BrowserInbound } from '@tapflowio/protocol'

/**
 * What this client does with each message a browser socket can receive.
 *
 * The twin of `mcp-server`'s, and **deliberately a copy rather than a shared module.** The key set is what
 * must not be duplicated, and it is not: `satisfies Record<BrowserInbound['type'], Disposition>` takes it
 * from `@tapflowio/protocol`, so a message added to the wire breaks both files. The *values* genuinely
 * differ, and sharing them would flatten the difference into one sentence — this package has no shutdown at
 * all, and where `mcp-server`'s input-ack wrapper appends the session note this one deliberately does not,
 * because the message it wraps already carries it.
 *
 * A runtime module rather than a type, because `satisfies` needs a value. Nothing imports it; it exists to
 * be read by a person and checked by `scripts/__tests__/clientInboundDisposition.test.mjs`, which holds a
 * `does` entry to a real comparison or `case` label somewhere in this package's source and an `ignored`
 * entry to the absence of one.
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
  'session:joined': { settles: 'joinSession' },
  'error': { does: 'settles `joinSession` as a refusal with the closed `reason`; an unaddressed one from an older relay settles nothing and is logged once as skew' },
  'session:agent-away': { does: 'records that the agent went away — suspends the optimistic input path' },
  'session:rebound': { does: 'records that the device binding is gone; the relay answers a stranded boot itself (#885); a ui-tree query then fails now (#573)' },
  'session:terminated': { does: 'records the end, and rejects that session\'s waiters with the reason' },
  'device:ready': { settles: 'bootDevice' },
  'device:boot-error': { settles: 'bootDevice' },
  'device:leased': { does: 'answers `lease`, and arms the waiters for the join and boot replies that follow it on the same request' },
  'device:lease-refused': { settles: 'lease' },
  'device:boot-waiting': { ignored: 'Sent only for a person\'s boot: an automated client is refused (`device:boot-error` with a `reason`) instead of held.' },
  'app:install-done': { settles: 'installApp' },
  'app:install-error': { settles: 'installApp' },
  'app:launch-done': { settles: 'launchApp' },
  'app:launch-error': { settles: 'launchApp' },
  'app:clear-state-done': { settles: 'clearState' },
  'app:clear-state-error': { settles: 'clearState' },
  'device:keyboard-set-done': { settles: 'setKeyboard' },
  'device:keyboard-set-error': { settles: 'setKeyboard' },
  'device:run-reset-done': {
    ignored: 'Asked only by the dashboard\'s channel, a subclass of `SessionChannel` built with the relay it talks to '
      + '(#1139). A `flow run` resets its device at the boot instead, and the report rides on `device:ready`.',
  },
  'device:run-reset-error': { ignored: 'Never asked from this package, for the reason its `-done` is not read.' },
  'open-url:done': { settles: 'openUrl' },
  'open-url:error': { settles: 'openUrl' },
  'input:done': { settles: 'awaitInputAck' },
  'input:error': { settles: 'awaitInputAck' },
  'input:type-done': { settles: 'typeText' },
  'input:type-error': { settles: 'typeText' },

  // ── deliberately not read ─────────────────────────────────────────────────────────────────────────

  'device:shutdown-done': {
    ignored: 'This package never shuts a device down. A flow leaves its session and the CLI exits; powering '
      + 'the device off is the operator\'s or `shutdown_device`\'s call, not a replay step. The step '
      + 'vocabulary is deliberately minimal and adding one would be a schema change.',
  },
  'device:shutdown-error': { ignored: 'Same as `device:shutdown-done` — nothing here sends the request.' },
  'device:booting': {
    ignored: 'Not "no consumer" — it is the only signal separating "the agent picked the boot up" from '
      + '"nothing happened" during `bootDevice`\'s wait. It is ignored because it settles nothing: the '
      + 'waiter is for the `device:ready` / `device:boot-error` pair, and a progress frame answers neither.',
  },
  'clipboard:data': {
    ignored: 'No clipboard step exists, and one could not be deterministic — the payload lands on the host '
      + 'OS clipboard, which is shared mutable state outside the flow.',
  },
  'clipboard:error': { settles: 'pasteText' },
  'clipboard:write-done': { settles: 'pasteText' },
  'network:state': { settles: 'setNetwork' },
  'network:error': { settles: 'setNetwork' },
  'keyboard:toggled': {
    ignored: 'Nothing here sends `input:keyboard:toggle`. `inputText` drives a paste handshake and does not '
      + 'depend on the on-screen keyboard\'s visibility.',
  },
  'device:postures': {
    does: 'kept per session for a flow\'s `setPosture`, which picks the end of the list it names and waits for a '
      + 'later one whose current posture is that id — an empty list is waited past, not taken as an answer',
  },
  'session:chrome': {
    does: 'handed to the stream listener when one is set, so the run\'s video can draw the device frame it was '
      + 'recorded in, and kept per session so the engine can check a flow\'s `pressButton` steps against the buttons '
      + 'the device declares before running it, and `setOrientation` can tell which way the device is held and wait '
      + 'for the turn — selectors, and the turn a point is placed by, still come from the UI tree, never from this'
  },
  'session:deviceInfo': {
    does: 'handed to the stream listener when one is set and written into the run\'s video beside the chrome; '
      + 'nothing else here reads it',
  },
  'app:log': {
    ignored: 'Logs are for a person watching in the dashboard; a replay does not consume them.'
  },
  'app:log:run': {
    ignored: 'The relay watches an app\'s logs only for a dashboard holder, so a replay is never sent one.'
  },
  // A replay engine drives a session; it never watches one, so the four watch replies have no waiter here.
  'watch:started': { ignored: 'Answers `watch:start`, which this client never sends.' },
  'watch:refused': { ignored: 'Answers `watch:start`, which this client never sends.' },
  'watch:holder-left': { ignored: 'Sent only to a watching socket; this client never watches.' },
  'watch:ended': { ignored: 'Sent only to a watching socket; this client never watches.' },
  'watch:action': { ignored: 'Sent only to a watching socket; this client never watches.' },
  'watch:capture-phase': { ignored: 'Sent only to a watching socket; this client never watches.' },
  'watch:capturing': { ignored: 'Sent only to a watching socket; this client never watches.' },
  'session:stream-done': { ignored: 'Answers `session:stream`, which only a recording MCP client sends (#1065); a flow run sets its stream at the join.' },
  'session:stream-error': { ignored: 'Answers `session:stream`, which only a recording MCP client sends (#1065).' },
  'capture:observe-done': { ignored: 'Answers `capture:observe`, which only an MCP client sends (L6a); a flow run is never observed.' },
  'capture:observe-error': { ignored: 'Answers `capture:observe`, which only an MCP client sends (L6a).' },
  'capture:observation': { ignored: 'Sent only to an MCP holder that armed observation (L6a); a flow run never does.' },
} satisfies Record<BrowserInbound['type'], Disposition>
