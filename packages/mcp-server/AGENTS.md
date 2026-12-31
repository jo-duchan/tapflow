---
type: rules
topics: [mcp, ai-agent]
status: living
---

# mcp-server — AGENTS.md

> Common rules: [AGENTS.md](../../AGENTS.md) | Full index: [INDEX.md](../../INDEX.md)

---

## WHAT

`@tapflowio/mcp-server`: bridges tapflow to LLM agents via the [Model Context Protocol](https://modelcontextprotocol.io).

Published on the standard npm channel and versioned by changesets in the repo-wide fixed group (graduated from the `experimental` dist-tag in 2026-07). Publish only via the changesets flow — see [CONTRIBUTING.md § Branches & releases](../../CONTRIBUTING.md#branches--releases).

Connects to the relay over WebSocket + REST (`TapflowClient`), registers MCP tools, and exposes them to any MCP-compatible client (Claude Code, Codex, Cursor, etc.) via stdio transport.

## HOW

- Entry: `src/index.ts` → `src/startup.ts` — reads `TAPFLOW_RELAY_URL`, resolves the token (`TAPFLOW_TOKEN`, else the credentials file, flow-runner's `resolveToken`), connects `TapflowClient`, calls `registerTools`, starts `StdioServerTransport`.
- **A token is re-read, never read once** (T1). REST goes through flow-runner's `fetchWithToken`, which retries a 401 once when the file now holds a different token than the request carried. The socket cannot be retried in place: the relay closes it 1008 as a revocation lands (`onAuthChanged`; the heartbeat is the fallback), and at that moment the file is usually still old, so **`reconnectIfClosed` runs before every tool** (the `register` wrapper in `tools.ts`) and reconnects once when the token changed. The same call reconnects after **any other close the relay made** (restart, crash, sleep, heartbeat, a network drop — #1213), once per tool call and never in the background, since nothing else needs the socket; the call that failed on the close is not re-sent, because its input may already have landed. The token is re-read before every such reconnect, and the token a socket used is recorded only once it opens, so a reconnect that never reached the relay is tried again. A long press, pinch or swipe that waits between frames stops as unconfirmed when its socket was replaced meanwhile, rather than sending the rest on a socket whose session is not held. A reconnect that fails is named in the next tool's error, and the handshake times out (10 s) so it cannot hang a tool call. A browser-role socket has no reconnect grace — the relay clears ownership on close — so held sessions are *not* re-joined silently; a tool on one answers "call connect_device again". **Start does not guess loopback from the URL**: it connects, and one `agents:list` round trip lets the relay decide (its tunnel port and a Docker bridge are not local though both are `localhost` here); a 1008 there exits 1 with the relay, the token's source and the fix; any other failure of that round trip (a slow relay) starts anyway, as before the check existed.
- Client: `src/client.ts` — WebSocket connection to relay + REST calls for build/app data. Its `send()` takes `BrowserToRelay` from [`@tapflowio/protocol`](../protocol/AGENTS.md), so a new outbound message goes in that union first. Receiving stays loose (`Record<string, unknown>` + a predicate) — a **deferral, not a settled decision**, tracked in #512. Narrowing it is a judgement about this file rather than a bug fix now: the defect it used to promise to catch — `error` matched on a `sessionId` that message did not have, so one session's refusal woke another's join — was closed by L5d addressing `error`, and `connectDevice` compares that field today. What narrowing would still do is make `message: string`, turning this file's `?? 'failed'` fallbacks into unreachable code. Deleting those used to remove a real defence, because nothing validated inbound JSON; #444 landed that validation at the relay, so the prerequisite this deferral named is met and #512 is now a judgement about this file alone.
- Tools: `src/tools.ts` — all MCP tool definitions. One `registerTools(server, client)` call registers everything.
- **A tool's flow run waits from the session's last action** (#1524): each `tap` and `run_flow` is a flow run of its own, so `TapflowClient` keeps what the last run left (`noteRun`, `FlowResult.lastAction`) and when any input or app command was last answered (`answered`, landed or not), and `lastAction` hands the engine whichever came later, the run's screen only when no input was answered after it. It lives on the client, as every input passes through it, so no tool list is kept beside it; Verify replays neither take nor leave it, since they start from a reset.
- `src/guide.ts` — what the agent is told, at two costs. `INSTRUCTIONS` (server `instructions`) rides in every session, so it holds only what goes wrong when unknown, most important first (Claude Code cuts at 4,096 chars, Codex reads the first 512), and does not repeat tool descriptions. `TESTING_GUIDE` is returned by `get_testing_guide`, so it costs nothing until asked; it recommends only what these tools can do. What only some sessions need is a `topic` of the same tool, like a package's AGENTS.md behind INDEX: `flows` (capturing, editing and replaying a flow, and the steps a flow has) and `migration`. The testing guide keeps what must be known before (a capture resets the device) and where to look, and ends with the topic list; its 6000-character bound is not raised to fit more, a topic is added instead. `__tests__/guide.test.ts` holds both and the tool list to a size, and fails on a snake_case tool name that is not registered (a name misspelled out of that shape is not seen). A new tool that changes how to test belongs in the guide; one sentence in its own description is the rest.
- `src/inboundDisposition.ts` — what this client does with each message a browser socket can receive, or why it deliberately does not. `satisfies Record<BrowserInbound['type'], Disposition>`, so a message added to the wire breaks the file until someone decides. Most entries are `{ settles: '<method>' }` and carry no sentence on purpose: a symmetric request/reply pair has nothing to say its own name does not, and twenty lines of filler is how a table stops being read. `scripts/__tests__/clientInboundDisposition.test.mjs` holds it **both ways** — a handled entry needs a real comparison or `case` label somewhere in `src`, and an ignored one needs none, which is the half the dashboard's version lacks.
- **A session-scoped failure carries what the relay said about that session**, through `failed()`. `scripts/__tests__/sessionNoteCoverage.test.mjs` enforces it, and its rule is worth knowing before adding an error: it anchors on the **construction**, not the `throw`, and asks whether the expression reaches `failed()` / `sessionNote()` / `lifecycle`. Anchoring on `throw` misses the rejections inside closures — `waitFor`'s deadline is one deleted call away from stripping the cause off every request in the file — while allow-listing by class or exempting by method name both fail open.
- Screenshots are saved to a temp file and returned as MCP `image` content with base64 encoding.
- When a screenshot fetch rejects, the tool message includes the native error detail, relay close detail when available, and applicable session advice. The original rejection stays on `cause`. The client uses `EnvironmentStepError` if the session ended, lost its join when the socket closed, or needs booting while still held. Other fetch failures use `TransientQueryError`. A lost join calls for `connect_device` first. Boot and agent-away advice in this path applies only while the client holds the session. Caller cancellation passes through unchanged. The separate HTTP error response path appends any available session note for both held and unheld sessions.
- **The screenshot's format is read from its magic bytes, not from the request or the reply** (#508).
  The request's `format` is a preference (`ScreenshotRequest` in protocol) and the reply's is a claim, so
  neither can decide how to *parse* the bytes — and `getImageDimensions` picks a parser by format, feeding
  numbers the LLM hands back as `tap`'s divisors. An older Android agent produces PNG whatever is asked and used to echo
  the request, so a JPEG request was measured with a JPEG parser against PNG bytes, where a stray `ff c0`
  in the IDAT reads as a SOF0 marker and yields a wrong size. Sniffing here rather than trusting the
  agent's fix is what makes it work against an agent that has **not** been upgraded — separate processes,
  separate release lines, no version handshake. Unrecognised bytes fall back to the request and the
  response says so.



### Tool semantics (non-obvious)

`disconnect_device` only leaves the session (`session:leave`) — the device stays booted. It also **fails every request still waiting on that session**, with `SessionLeftError`: `session:leave` has no reply and the relay stops routing that session's replies as it processes one, so anything in flight would otherwise run to its full deadline — `BOOT_DEADLINE_MS` for a boot, which #549 raised past both agents' own boot ceilings, and 2s for the input ack this change's own test settles. The larger boot deadline is what makes this cancellation worth more than it was. The prose says the request may still have reached the device, because it may have. `shutdown_device` powers the device down (`device:shutdown` → agent runs simctl/adb shutdown → `device:shutdown-done`); use it to free resources or force a cold boot. Its waiter takes `device:shutdown-error` as well, which has two producers and covers four outcomes (listed at `DeviceShutdownError`): the relay, for a shutdown it could not deliver (#542) or whose session ended before the agent answered, and the agents, for one they attempted and could not confirm or had no state to attempt (#455). An agent older than #455 still answers a failure with nothing, so the deadline stays.

**Progress (#1496) is sent only to a client that asked for it.** A call whose request carries `_meta.progressToken` gets `notifications/progress` every `PROGRESS_HEARTBEAT_MS` (10 s) from the `register` wrapper, whatever the tool, and `run_flow` and `capture_flow` add one per step, worded as the watch page's (`activityLabel`, never a typed value; `Verify replay N, ` before a Verify's). `progress` only grows and no `total` is sent. A heartbeat is what lets a client that resets its timeout on progress wait out a Verify or an install; it is not a promise the call ends. In the TypeScript SDK (1.32.2) the client sends a token only when its caller passes `onprogress`, and `resetTimeoutOnProgress` is off by default, so a client that does neither still times out at its own deadline (`progress.sdk.test.ts` holds both through the real SDK).

`run_flow` replays a `@tapflowio/flow-runner` YAML flow deterministically (no LLM at replay time) over this process's existing relay connection — it shares the session joined via `connect_device`, so it never opens a second WebSocket or hits "Session busy".

**A failed flow result carries its failure context (#1599).** `src/failureContext.ts` bounds it: the UI tree read starting at the failed step's end mark (before the engine's failure screenshot and network restore), at most 150 elements with text fields cut to 160 characters, secure or unstated input labels withheld and frames turned into the failure screenshot's space as `query_ui_tree` turns them, plus the app output from the run's start, newest 100 lines and 16,384 characters. Values the run typed or held as secrets are redacted from both, each whole and in its Tab or Return pieces, a value under four characters as a whole token only; what the open capture typed earlier on the same session is redacted too, so a later tap or key-only run cannot quote it back from the app's echo. A network restore waits for that tree read, bounded by its timeout, so connectivity cannot change the screen under it. `TapflowClient` keeps each held session's `app:log` and `app:log:run` frames in a bounded buffer (500 lines, 128 KiB) for this alone, cleared on leave; a half that cannot be read answers `unavailable` with its reason and never masks the failure. It rides on `run_flow`, a `capture_flow` Verify's first replay and an element `tap`, only when a step failed: a pass, a refusal before the run, the Verify's second replay and the point input tools answer as before.

**`set_network` is judged by flow-runner's `switchNetwork`, never here** (#1552), so it and a flow's `setNetwork` cannot
disagree on what offline means. An app yet to start is a success with a note, and `launch_app` asks again after a launch
made while this client has the device offline; a `run_flow` with no `setNetwork` of its own does not ask. A switch that got only halfway (`hooks-not-installed`)
is undone, since a device cut off while its app is told it is online is no state to test in. **Whoever took it offline
brings it back**: `disconnect_device` and `TapflowClient.close` (SIGINT, SIGTERM) send `online` for a device in
`tookOffline`; one found offline (`foundOffline`, at the join) is only told of by `connect_device` and left so, since a person may have, until `set_network` brings it online: an offline after that is the agent's. When a reset, a boot or the device ends an offline, the next tool's answer says so (`heldOffline`, in the `register` wrapper). `close` waits
1.5 s, under the 2 s the TypeScript SDK gives a server between SIGTERM and SIGKILL. A socket the relay closed leaves the
device as it is. The join waits up to a second for the `network:state` the relay asks a running device for, which nothing
correlates. In a capture, `AgentCapture.networks` is where the device said it was, asked or not: it tells a step done
offline and a device that came back by itself, which the actions alone cannot.

`query_ui_tree` returns the unified element schema (`role`/`label`/`identifier`/`placeholder`/`frame`/`enabled`/`rawRole`) via `GET /api/v1/sessions/:sessionId/ui-tree`. Frames are normalized 0-1 in the screenshot's space — `query_ui_tree` turns each frame by `interfaceTurn` via `toFramePoint` (#1119), so a frame center multiplied by the screenshot pixel size feeds straight into `tap` and `swipe` even on an iOS app drawn in landscape (where the screenshot stays the portrait framebuffer). The capture recorder (`recording(sessionId)?.tree`) still receives unturned app-space elements with `interfaceTurn`, because it maps pixel taps back via `fromFramePoint`.

### MCP Flow Capture (L6a): this server keeps the record, the relay keeps none

`connect_device` with `capture: true` opens a capture (`src/capture.ts`, one per process): from then on the tools record
what the agent did on that session — an element tap with the selector it named (the engine's wait left out), a tap or
swipe by pixels carried into the app's space by the latest tree's turn, typed text with the field a tree read **just
before** it saw focused, each tree read, a `run_flow` as one block of the agent's steps, keys, buttons and launches.
`list_captured_steps` and `capture_flow` hand that to flow-runner's `agentSteps` and `agentFlow`; nothing is named here. `list_captured_steps` offers a step only the expectations it brought: one already on screen before it is left out and counted (`alreadyShown`), since `capture_flow` would not count it and a real agent met a dozen per step. A captured flow is kept on `capture_flow`'s own replay from a reset, as a person's capture is on its Verify; the guide's replay-twice rule is for YAML an agent edited, and new flows are captured, not written.

- **Observation is paired by `requestId`, which only this client knows.** `client.onSend` hears every touch-end as it
  leaves, and the relay passes on `capture:observation` only for a touch this socket sent. An observation of a touch the
  capture did not send (a Verify's, a dashboard's) is dropped, and one that arrives before its tool recorded the touch is
  held until it does. The listeners are attached at the first capture, so a server nobody captures with pays nothing.
- **What is typed is a secret unless a read said otherwise** (fail-closed): a field only becomes `inputText` when the
  read before it found one focused field with `secure: false`. While capturing, `type_text` answers with the length and the
  field it went into (`into`, `secure`), not the text, and `run_flow` refuses an `inputText` step, since its field is never read. A key is the same text by
  another door, so `press_key` and a `run_flow` `pressKey` take only an allowlist of keys that type nothing (Enter, Tab,
  Backspace, arrows…) — an allowlist, because `Numpad1` or a layout's punctuation would slip past a list of letters
  and digits. The values live in this process's
  memory only, go into Verify alone, and the capture is dropped an hour after its device is let go, when another opens,
  on `connect_device` with `capture: false` (how an agent ends it to replay an edited flow, which `run_flow` refuses
  to type in while a capture is open), or with the process.
- **A Verify that passed names the taps, and replays the names before it keeps them.** It runs with `nameTouches`, and
  flow-runner's `namedByVerify` writes each tap as Manual's capture names a person's, from the reset device's screen. When
  a name changed, the device is reset again and the renamed flow replayed, inside the same try (one `verify-end`, no
  extra attempt); if that fails, the flow keeps the selectors the agent tapped with and a note says so, and nothing goes
  into `failedBefore`, since the agent cannot fix it. `list_captured_steps` shows the agent's selectors: the names come
  with Verify. Manual's rule writes bare text first, so a tap by `element.text` usually keeps its name; a tap by id or label is usually renamed, and the second replay runs the renamed flow. `text` stands alone because a flow writes it as a bare string or `{ text, timeout }`, which take nothing else, and the tool's wait is put on the parsed selector and left out of what is recorded, so a captured tap is written as the bare string.
- **`capture_flow` notes when it resets the capture's own device** (`noteReset`), before the reset: the agent's next
  read shows the reset app, and paired with its last tap it would write a `turnOff` for a list item that never turned off.
- **Every Verify watches each touch twice, as Manual's does** (2026-12-19: the same actions captured either way carry the
  same checks). Both replays run with `observeEffects`; the second, from a reset too, always runs — the renamed flow when
  names changed, the flow itself otherwise — and flow-runner's `effectsByVerify` writes what both saw as each touch's
  `expect`, through the `agreeEffects` the dashboard's `withEffects` wraps, paired by position. A step that already has an
  `expect` or came from a `run_flow` gets none, anchors holding a typed secret are dropped, and `viewport` stays the
  capture's. A second replay that fails leaves the Verify passed: the touches it did not watch keep the first look, and the
  note is the names' only when names changed. Each watched touch costs a settled read and a confirming one 1.5 s later per
  replay; the tests pass `ToolOptions.engineClock`, a clock whose sleep returns at once, so they do not wait for it.
- **Verify is `device:run-reset`, then the flow, on the session given** — the capture's or another of its
  platform. It refuses rather than verify what it cannot reset: no build launched while capturing (every flow begins
  with a launch), or a build whose bundle id the relay cannot give. `viewport` is the capture's screen, read when it
  opened, not the Verify device's. Its inputs are marked `verifying`, so none is recorded or paired. A failed step is told in the agent's own
  numbers (`AgentFlow.origins`) and noted as failed before, so leaving it out is written into the file as such.
- **A Verify is bracketed for the watch page by `session:capture-phase`** (#1400): a start, then an end with the result
  and, on a pass, the YAML. **That YAML is the one exception to the watch feed carrying no typed value or URL** (it holds both as typed), decided
  2026-12-10: secrets are already only a name (`inputText: { secret: NAME }`), and the file the person downloads will be read by everyone with access to
  the repository it goes into. The relay passes it to watchers and stores nothing, so it lasts as long as the page. The
  failure's reason is never the thrown error's text or a step's `name`, which can carry values: it is `activityLabel`, the reset's failed item names, or a fixed phrase.
  The end is sent from `finally`, but a dropped socket still loses it, so the dashboard closes an open Verify itself.
  A Verify on another session is told to both, the capture's own with `on`. Whether a capture is open is told to watchers by
  the relay, not by this server, from its own `session.observe` (`watch:capturing`): a person opens the watch link after
  `connect_device` returned it, so anything this server said then would have reached nobody. A reset that failed is not counted as a
  try, so the next start shows the same number: `attempt` keeps the tool's meaning.
- **The two tools are listed in every session**, not added once a capture opens: `tools/list_changed` is off by default
  in Codex and unreliable in Cursor (their docs and issue trackers, 2026-11-26), so a capture there would have had nothing to call. They cost
  1,533 bytes of the budget `guide.test.ts` holds.
- **iOS names what a touch hit only in an app process started after observation was armed** (app accessibility is read
  at launch), which `connect_device` says. The plan's automatic relaunch on opening a capture is not done: the tree read
  before a tap still names it, and Verify starts from a reset either way.

### Input acks: silence is answered "could not confirm", and never retried here

`awaitInputAck` used to report **success** when no ack arrived within 2s. That fallback was for agents
predating the ack protocol and it outlived them, so a tap that never reached the device was reported as
landed to a model that then moved on (#457). Four things about the fix are easy to undo.

- **Silence *and a dropped connection* are both "could not confirm", not "dropped".** `ackInput` on both agents awaits a `simctl list` /
  `adb` device verify on the first input after a boot or reconnect, on the same Mac the relay gates at
  80% CPU — so an ack past the window can belong to an input that **did** land. Calling that a drop
  invites a retry, and a retry of a landed input duplicates it. The thrown text says the input may have
  landed and to check device state rather than repeat.
  The same holds when the socket closes mid-input, and that branch used to claim the opposite: every
  caller sends its input **before** awaiting the ack, so by then the input has left this process and the
  relay may have forwarded it. A close says nothing about whether the agent acks — only that we stopped
  being able to hear it — so it is unconfirmed regardless of the ledger.
- **Whether silence is fatal is decided by what the session has already done**, not by a negotiated
  flag: `ackedSessions` records a session that has answered an input with `input:done` **carrying a
  correlator**, and only those are judged strictly. L5c added that qualifier and it is the whole content of
  the rule: `strict` licenses exactly one inference — *silence here is an anomaly, not an agent that does not
  ack* — and for an agent that never carries a correlator, silence at the waiter is **structural**, since its
  acks can never match. Recording it would make every input after the first report a failure the agent never
  had a chance to avoid.
  It is not a provenance question. An id-less `input:done` is still the agent's word, because nothing else
  produces that message; what it lacks is *attribution*, and attribution is the waiter's question rather than
  this ledger's. Nor is the condition "an id **this client** issued" — recognising that after the fact needs a
  set of issued ids outliving their waiters, and the late ack is precisely the one worth recording, so the set
  would never shrink in a long-lived stdio process. A correlated ack for someone else's input still
  demonstrates that this agent echoes correlators, which is what the ledger is for.

  **`input:done` and not `input:error`**, because the relay originates
  `input:error` to this same socket for a terminal input it cannot dispatch — counting those would let
  one agent-offline blip mark a session as acking when its agent may never have answered anything, and
  then report every later input as unconfirmed on evidence the agent did not produce. Nothing in the
  relay originates an `input:done`. An agent that never acks is never judged, which is the safe
  direction, and it needs nothing on the wire. A capability flag was designed for this and discarded — it would have to be advertised by
  both agents, kept in step by a static check, and would then sit inert forever once every install had
  it, unremovable because consumers key on its absence. It would also have pre-decided the fork #491 is
  open on. The residual gap is any session that has never had an answer — usually just its first input,
  but **not bounded to one**: an agent whose acks never arrive keeps the optimistic path for as long as
  nothing else explains the silence. What the gate buys is that once a session answers, silence after that
  is reported.
  The ledger is written in `dispatch`, not where the ack is awaited, so an ack that missed its own
  window still counts — that is the case worth learning from, and a ledger kept at the waiter would see
  nothing.
- **The optimistic path is suspended while the relay says the agent is away**, and this is the one place
  the gap above is closed rather than merely bounded. `session:agent-away` means the agent's socket is
  gone; the relay refuses inputs sent *after* that, so an input already in flight gets nothing at all —
  and the exemption's usual case is the first input after a boot, which is that same input. Reporting it
  as landed is #457 with the evidence sitting unread in `dispatch`. So the return at `timedOut && !strict`
  carries `&& !away`, and the thrown text names the departure as the cause.
  **Narrowed to `away`, not to any lifecycle state**: a rebound session is answering again, so silence on
  it is once more the agent's to explain. `session:rebound` and `session:terminated` do not suppress it.
- **Nothing is retried here.** A per-reason retry was designed and discarded: `no-gesture` means either
  "nothing reached the device" or "the opening frames landed and only the last was refused", and the
  wire cannot tell them apart, so a client that retried would sometimes apply a drag twice with nobody
  able to see it had (tapflow#491 carries the vocabulary question). `TapflowClient` also drives
  `run_flow`, so a retry here makes deterministic replay non-deterministic. Retrying is the caller's
  decision, and `REASON_ADVICE` is what it decides on — including the warning that `no-gesture` may
  already have applied part of the input.

**That gap is closed (#499).** The ack used to carry no correlation id, so the waiter matched any ack for the
session and one that arrived after its own input had timed out was consumed by the *next* input's waiter —
which then reported the previous input's outcome, including reporting an unanswered input as landed. It was
the one way the gate above could still be defeated. `awaitInputAck` now matches on `requestId`, **with no
fallback for an absent one**: accepting an id-less ack would keep exactly the behaviour that defect was.

The cost lands on agents predating the correlator, and it is bounded by the ledger above rather than by a
version check — there is no protocol or agent version handshake anywhere in this system. Their acks never
match, so those sessions never become strict and keep the optimistic path: the residual exemption this file
already described, now widened from "agents predating the ack protocol" to "agents predating the correlator".
An id-less ack is therefore the only skew signal that exists, so it is recorded in `skewedSessions` — which
carries no strictness — and logged once per session. Dropping it silently would return the session to
optimistic reporting, which from an operator's seat is indistinguishable from the defect #457 fixed.

## HOW NOT

- Do not add relay-side logic to this package — it is a client only.
- **Do not retry an input inside `TapflowClient`.** See above — the reason vocabulary cannot express
  whether a refused gesture partially landed, so the client cannot know a retry is safe.
- Do not introduce stateful session management beyond what `TapflowClient` already tracks.
