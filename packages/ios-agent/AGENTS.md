---
type: rules
topics: [ios, simulator, macos, network]
status: living
---

# ios-agent — AGENTS.md

> Common rules: [AGENTS.md](../../AGENTS.md) | Full index: [INDEX.md](../../INDEX.md)

---

## WHAT

`IOSAgent`: controls iOS simulators via `xcrun simctl`, streams frames using SimulatorKit IOSurface callbacks, and injects touch / keyboard / button events directly via SimDeviceLegacyHIDClient. No WebDriverAgent.

A device with more than one panel — the iPhone Duo, Xcode 27.1 — takes a different input, capture and
rotation path from every other iPhone, through an in-simulator helper. That is its own section below,
"Multi-panel devices"; a single-panel device never touches it.

It also takes **one** simulator off the network and puts it back (#607), which on a device with no radio takes three mechanisms rather than one — a host system extension, an injected library, and the status bar. That is its own section at the end of this file, and none of the three is safe to touch alone.

## HOW

- Assume macOS only. Throw a clear error on non-macOS environments.
- Wrap all xcrun/simctl calls in dedicated functions so they can be swapped with mocks in tests.
- Capture frames via SimulatorKit IOSurface and stream H.264 (default) or JPEG frames as WebSocket binary messages (capped near the stream fps: ~31 at the default 30).
- `connect` only registers devices with the relay — it never boots one. Booting is on-demand via `device:boot` (dashboard / MCP). The `deviceFilter` option (CLI `--device`) narrows which devices are exposed to the relay (parity with android-agent), not a boot target.
- **`device:ready` means the device is up, not that the boot was accepted.** `simctl boot` returns on
  *initiation* and the device reaches `Booted` seconds later — measured 7.6s on an iPhone 17 Pro / iOS 26.5 —
  so `DeviceBoot.boot` awaits `SimctlWrapper.waitUntilBooted` before it sends anything (#486). Android has
  always waited (`EmulatorLauncher.waitForBoot`), and a caller that acts on `ready` immediately is the one that
  notices: #440's *No devices are booted* was this half of the race. A boot that never finishes ends at a 90s
  deadline as `device:boot-error`. Four details are load-bearing, and three of them are holes the first draft
  of that wait shipped:
  - **Every status other than `booted` counts as still coming up, `shutdown` included.** `toDeviceStatus`
    collapses `Booting` into `unknown`, and the wait only ever runs after a `boot` was accepted, so a
    `shutdown` reading is the transition not yet observed. A draft gave it a 3s grace and failed early on it;
    that was reverted, because the reading is indistinguishable from a slow machine's healthy boot.
  - **The boot is issued on every path, including when the list already said `booted`** — which is what makes
    the sentence above true. The original on-demand boot skipped it there as an obvious economy; that skip
    became the one route into the wait with *nothing bringing the device up*, so a tester who quit the
    simulator inside one `xcrun` round trip paid the whole deadline. `SimctlWrapper.boot` swallows
    `Unable to boot device in current state: Booted`, so the skip bought one no-op subprocess.
  - **A failed reading is not a reading.** This spawns `xcrun simctl list` up to 180 times where the old code
    spawned it once, each one a chance to kill a healthy boot while CoreSimulator is busiest. Failures are
    swallowed and retried, and the last is reported with the deadline — but only if it is genuinely the last,
    which is why the success path clears it. Android has always swallowed them; the claim of parity with
    `waitForBoot` was false until this did too.
  - **`isStale` cancels the poll from inside.** The handler is fire-and-forget and its stale check runs
    only once the wait *returns*, so a shutdown mid-wait would otherwise leave a process spawning twice a
    second against a device that is deliberately off. The check after the wait stays as well — it covers the
    microtask-thin case where the wait has resolved and the boot goes stale before the handler resumes.

  Closed since, by #549: both relay clients wait `BOOT_DEADLINE_MS`, which clears the slowest agent poll
  (Android's 120s) by a stated margin, and `scripts/__tests__/bootDeadlineOutlivesAgent.test.mjs` holds the
  relationship rather than the numbers. The margin is not decoration — `BOOT_READY_TIMEOUT_MS` bounds *the
  wait for the device to report itself up*, one stage of a boot rather than the request (and
  `BOOT_POLL_READ_TIMEOUT_MS` is narrower again: one reading inside that wait). A boot also lists devices,
  may shut down and erase, boots, and opens a stream, none of which has a ceiling anywhere. A client inside
  those was giving the caller a bare timeout for a boot that was proceeding normally, and whose explanation
  was already on its way. **The margin is an allowance, not a ceiling** — no total exists to enforce, which
  is #588.

- **A boot this agent stops running is answered** (#526). Every checkpoint that abandons one —
  superseded by a newer boot, abandoned by a shutdown, invalidated by losing the relay — sends
  `device:boot-error` for *that request's* correlator, where it used to `return` with nothing said in
  either direction and let the caller discover it by waiting out its own deadline. Three details are
  decisions rather than mechanics:
  - **The reason is keyed by the seq that lost it**, not held in one slot on the state. Boot A, boot B,
    then a shutdown leaves a single slot saying `shut-down` — which is what *B* lost to. A lost to B.
  - **Only when the request carries a correlator.** A reply nobody waits for is not an answer, and the
    dashboard reports every uncorrelated `device:boot-error` (see #426 there), so inventing one would put
    a failure on a tester's screen for a device that is booting normally. Same rule as `ackInput`'s (#489).
  - **No open control channel is the one abandonment that stays silent**, because the answer's own
    channel is what is missing. The caller learns from the relay instead, which declares the agent away
    and terminates the session inside its grace window. `sendMsg` now checks `readyState` rather than
    `this.ws != null`: `ws.send` on a closing socket buffers the payload and neither throws nor emits, so
    an answer sent there is indistinguishable from a delivered one at the call site.

### Typing leaves the pasteboard as it found it (#1129)

`input:type` types by writing the text to the simulator's pasteboard and pressing Cmd+V — the only path that takes any
Unicode — so the text used to stay there, and with a flow's `inputText: { secret }` that is a password the next person to
open the simulator can paste. `TextTyper` now reads what the pasteboard held, pastes, waits `PASTE_SETTLE_MS` and puts it
back, confirmed by reading it back as `clipboard:read`'s restore is (a queue released early would let the next clipboard
operation read the typed text). Unreadable, it is emptied. A restore that cannot be confirmed — a read-back that fails
counts as unconfirmed, not as done — empties the pasteboard instead, losing what the person had copied rather than leaving
the text. Either way it is logged without the values, and the input still answers done: the text landed.

Whatever writes the pasteboard (clipboard requests, typing, a run reset) goes through one queue per device,
`DeviceClipboard.exclusive`.

**The wait is the part to measure before touching.** The chord is sent, not read: the app reads the pasteboard when it
handles Cmd+V, and a restore that lands first pastes the old contents. Measured on iPhone 17 Pro iOS 26.4 with the UIKit
sample (2026-11-08): restoring 0, 30 and 100 ms after the chord landed the typed text 20/20 each, idle and at a load
average of 137 — the restore's own `simctl pbcopy` takes ~145 ms, and that is what protects it. 100 ms is a margin that
does not lean on simctl staying slow. The host Mac's clipboard was not touched (Simulator.app's pasteboard sync did not
carry the text). No test can hold the wait: a zero passes every one, which is why the numbers are here. **What was not
measured**: an app whose main thread is stalled past the wait plus that pbcopy when the chord arrives (a tap that set off
heavy layout) would paste the restored contents and the input would still answer done. The text is written inside the
guard, so a write that fails after the device took it is put back too, and a sentinel a `clipboard:read` gave up
restoring is not put back.

### Typing goes in from inside the app; the paste is the fallback (#1404)

`input:type` first asks the app observer (below) to insert the text itself: `typeByInsert` (`TextTyper.ts`),
`AppObserver.insert`, `tfo_insert` (`app-observer.m`). Every hole the paste left had one cause, the pasteboard and ⌘V: a
paste handled late is refused (#1398) and, the pasteboard being restored first, would paste the old contents; a field
that refuses paste drops it (#1445); a select-all key such a field drops too; a secret sits on the pasteboard while it
is typed. Measured on iOS 26.5 before building it (both samples): `insertText:` fires UIKit's `editingChanged` and
`textDidChange` and updates a SwiftUI binding, applies no smart quotes or dashes, and **skips the delegate's
`shouldChangeCharactersIn`** — a delegate length limit let eight characters into a four-character field.

- **As a paste does**: `replace` selects the whole text in the app,
  and the delegate is asked with the selection and the whole text before anything changes — iOS 26's plural
  `shouldChangeCharactersInRanges:` first (a delegate written against it may implement only that one), then the
  singular. A delegate that says no and leaves the field unchanged is the app's refusal, `input-rejected` (product,
  never typed another way); one that says no and changed the field put the text in itself (a formatter), which counts.
- **Confirmed where it happened**: the field's text against what the selection replacement predicts (`exact`), or
  changed at all or a `textDidChange` during the call (`changed`: an app that reformats, or clears on submit), or
  neither (`unchanged` → `unconfirmed`). Never the value or the text in the answer; a secure field is compared in the app.
- **After the keys' text, and told to the keyboard**: a key reaches `sendEvent:` first and becomes text later, in the
  keyboard's task queue (`UIKeyboardImpl.activeInstance.taskQueue`, private), so the marker's inserts are queued behind
  it (`tfo_after_keys`); with no such queue (another iOS) they answer `unsupported` and are pasted, which the same queue
  orders. The change is wrapped in the field's `inputDelegate` `selection/textWillChange:` and `…DidChange:`, as a
  paste's is: a Korean keyboard keeps its composition outside the field's marked text and replaced the character before
  the caret with the next letter. Measured on iOS 26.5 with a Korean hardware layout, `KeyA KeyB`, `x`, `KeyC`: applied
  at the marker, `x뮻`; behind the queue without telling the keyboard, `뮤뮻`; both, `뮤xㅊ`, as the paste gives. A
  field with marked text (a composition the field does show) is still pasted to.
- **When it is used**: an app known, and a read that answers with `insert: 1` (an observer injected at an earlier boot
  does not, and is pasted to) — or a read the app is too busy to answer, when this agent launched that app on a device
  it armed and prepared at this boot and the pid its launch returned wrote `started.<pid>` naming the bundle from the
  observer's constructor (`InAppReader.launchedPid`, `AppObserver.startedIn`), which is #1398's busy first focus; the app applies
  it when its main thread is free. The pid file, not the launch alone: a launch with no arguments only brings forward a
  process already running, and one started before the app was named (opened from the home screen) has no observer,
  so it would wait out the insert and fail where the paste worked (CodeRabbit, #1452). An app launched before the arm, or on a device shut down and booted again outside tapflow (the
  arm's environment goes with the shutdown), is pasted to. A request that could not be written, or whose marker could
  not be sent, reached nothing and is pasted at once. The field must be a UIKit text class as first responder whose class does not
  implement `paste:` in the app's own bundle. A read that finds no focus is asked again for up to 1 s: a tap's focus can trail its ack (the
  sample's No menu field read no focus at once and itself 100 ms later). Still none after it, the type fails at once
  with nothing typed: with no first responder the marker key is not delivered (iOS 27.0, a tap that missed its field),
  and the paste answered done there with nothing typed. Anything else answers `unsupported` at once
  and is pasted in the same request.
- **In order with keys, by a marker key**: the request file is not applied when it appears. The agent sends a marker
  key after writing it (F20, `INSERT_MARKER_USAGE`), and the observer applies the request when that key reaches the
  app's `sendEvent:` and swallows it. Keys travel the HID channel in order and a file does not: before the marker, a
  flow's select-all sent just before `replace` was handled after the insert and selected what it typed (`99`, replace
  `1234`, then `5` gave `5`; with the marker, `12345`). A hardware key's event reads type 4 there, not
  `UIEventTypePresses` (3), so it is recognised by its presses (iOS 26.5); only presses that changed count, and the
  event is passed on when another key changed with it. A marker applies only requests written before it went down:
  one that arrives late (an app busy past the agent's wait) would otherwise type the next request into the old field.
  The soft keyboard is hidden first, as for the paste: a key sent while it is up can be dropped.
- **At most once**: the request `insert.<bundle>.<nonce>` is claimed by renaming it to `claimed.<bundle>.<nonce>`
  before anything is done, on the main queue; given up on after `INSERT_ANSWER_MS` (8 s), the agent unlinks the
  request name. Only one of the two can succeed: taken back is "nothing typed", claimed is "may still land", and
  **neither is followed by a paste** (the paste's own windows after it would overrun the clients' 15 s). A request older
  than 10 s, or than the app's process, is never claimed (a crashed agent's would otherwise be typed at the next
  marker); requests are never swept with answers, and are swept after 30 s when an agent left one behind — they hold
  the text.
- **The text on disk**: 0600 in the 0700 directory, from the write until the claim (milliseconds when the app is idle),
  unlinked by the app right after reading. The paste it replaces left the same text on the device pasteboard, where any
  app could read it.

### Typing checks the field, because iOS 27 refuses a late paste (#1398)

On iOS 27 the first `input:type` after an app launched answered done with the field empty, 6 of 6 cold trials (Mac
mini, Xcode 27.1, iOS 27.0). Diagnosed on the device, in order: restoring the pasteboard was not it (the field stayed
empty with the restore off and the text still on the pasteboard), and a lost first key was not it (a key sent first
changed nothing). `pasted`'s log names the cause: the app's first focus on a field keeps its main thread busy for
1-12 s while its keyboard scene comes up, the chord is handled that late, and the app's first paste needs a fresh
authentication — `AuthMessageAuthentic` then `AuthenticationMessageTooOld`, "Operation not authorized". Every later
paste in that process passes without the check, which is why the second type always landed. `simctl privacy` has no
pasteboard service, and granting one would hide the prompt the app shows real users anyway.

So `pasteAndConfirm` (`pasteConfirm.ts`) reads the field through the app observer before and after the chord. **The
check is what makes typing correct; the wait only makes it succeed more often:**
- **Before the chord**, a silent app is waited for, up to `APP_READY_WAIT_MS` (4 s; the app answered after 1.0-3.5 s,
  once 11.8 s). With the wait, the first type landed 5 of 5 when the app answered within it. An app that answered
  nothing, before the chord or after it, is not waited for again until it answers or is launched again
  (`AppUnderTest.pasteGaveUp`), or every type into an app started before the observer was named would spend the wait. One that
  answered while its paste was watched is observed, and stays waited for.
- **After the chord**, a readable field must change within `PASTE_CONFIRM_MS`, or the input fails with "could not
  confirm". When the app was silent before the chord, the text is looked for instead, since there is no value to compare,
  and that can be wrong both ways: a field that reformats what is typed reads as not landed, and one that already held
  the text reads as landed. An app silent after the chord fails too, whether or not it answered before it (twice in
  twelve trials the app stayed busy that long and the field was empty). A field that already held exactly the text is
  left unchecked when it does not change: a capture replay's `replace` selects all and pastes, so a paste that landed
  changes nothing there. A secure field, no focus, or an app not in front is left unchecked and answers done, unless the field refuses paste
  (below).
- **A field that refuses paste gets no chord** (F8). One whose `canPerformAction(paste:)` is false drops the ⌘V
  (measured on iOS 26.5 with the UIKit sample's Code and No menu fields: the field stayed empty, and before this the
  type failed as unconfirmed, "it may still land", or passed unread). The observer answers `paste` and
  `pasteboardHasText` for a UIKit text field, secure ones included, and a read before the chord with `paste: false` and
  `pasteboardHasText: true` is answered `reason: 'field-refused'` (`PasteRefusedError`) without sending it. Both are
  needed: UIKit also says no to paste with nothing on the pasteboard, which is the agent's text not yet seen by the app,
  and an observer older than the fields sends neither. Decided from an answer before the chord only, never from silence; a refusal read after it (an app busy past the
  wait, or a field that refuses paste once filled) is `not-landed`, since the chord was sent. flow-runner then
  types a text of digits one key at a time. Asked on every field read, not only a paste's: the request is two lines,
  and a third would go unanswered by the observer in a device booted before it (the dylib is injected at boot).
- **The observer finds the focused field even when it refuses every action.** It asks UIKit for the first responder by
  sending an action to nil, and UIKit passes over a responder that says no to the action, so a field that refuses all
  of them (React Native's `contextMenuHidden`) was missed for its superview: the read named no field and a type into it
  answered done with the field empty. When that finds no text field, the key window's views are searched for the first
  responder (`isFirstResponder`, up to 5,000 views).
- **The chord is sent once.** A paste handled late still lands (2.6 s after the chord, measured), so a second chord
  could type the text twice. What to do after "could not confirm" is the caller's: the MCP server's instructions say to
  read before repeating.
- **The budget is the clients'.** mcp-server and flow-runner wait 15 s for a type. Each window can overrun by one read,
  and a silent read costs its 1.5 s deadline plus a `launchctl` check, so the two windows take about 9-11 s at worst,
  plus the pasteboard calls. A type sent while a launch's first tree is awaited also waits in line for that. On a loaded host a client can time out first and report its own timeout.
- **An unconfirmed type carries `reason: 'unconfirmed'`** (`PasteUnconfirmedError`), and only it: every other type
  failure (a rejected pasteboard write, a dropped chord) still has none, which clients read as nothing delivered. Without
  it flow-runner read "could not confirm" as a refusal (`channel-unavailable`), and a capture's replay sent a
  key-recorded step's keys on top of a paste that may still land. Now it is flow-runner's `InputUnconfirmedError`
  (no key fallback; the environment's failure, as a lost ack is) and the MCP server's "Could not confirm the input
  reached the device" (a capture counts it among the inputs it could not confirm).

A paste that lands needs no settle time before the restore: the app has read the pasteboard. `PASTE_SETTLE_MS` (the section above) is
for the unchecked cases.

### The keyboard language a device was left in (#1134)

A device keeps the keyboard language a tester switched to — Caps Lock switches it on a device with two keyboards —
and the next tester's keys type in it. **It is stored in `com.apple.keyboard.preferences`** (`KeyboardLastUsed`,
`KeyboardsCurrentAndNext`), found by diffing the simulator's preferences across a Caps Lock press on iOS 26.4 — not
in `AppleKeyboards`, whose order does not reset it, and not in `com.apple.Preferences`. `resetKeyboardLanguage` writes
the first keyboard there and restarts the keyboard daemon; **a running app keeps its language until it is launched
again** (measured both ways). The relay sends `device:keyboard-reset` when a different person takes the device; one
that arrives before the device is up waits for the boot, and every reset waits for that boot's
`syncKeyboardsFromLanguages`, which rewrites the list it reads.

**A replay sets it to a named keyboard, and a run resets it** (#1135). A keyboard set waits behind a `device:run-reset` in
flight on the same device (`replayPrep`), whose own keyboard reset would otherwise land after it — a dialog closed mid-reset and opened
again, or a dialog that gave up waiting while the agent went on, leaves exactly that. `device:keyboard-set` (`keyboard-set`) writes
the keyboard Flow Capture recorded, or the first when none is named, and answers once the daemon has restarted, so the
replay launches the app after it; a keyboard not in `AppleKeyboards` is an error and nothing is written. A field read
carries `KeyboardLastUsed` as the language it was typed in. A `flow run` boot resets the keyboard last in its run reset,
each call bounded by what is left of the reset's budget, and does not report it as an item.

**Where the soft keyboard is** (`ui:keyboard:request`, `keyboard-state`) is answered by the app observer (below). The
runner's `GET /keyboard`, kept for an agent's own checks, rides on `/field` too and gives the same shape: the `Keyboard` element's frame as fractions of the app's window, run to the window's bottom edge
because its globe and dictation row sit below the element (measured), and turned into the portrait framebuffer a touch
is in by the app's interface orientation, as `/tree`'s turn is. No soft keyboard is shown with a hardware keyboard
connected. `ImeAction`, a key code tapflow names, presses Return.

The daemon is `user/foreground/com.apple.TextInput.kbd`. `system/com.apple.kbd`, which the boot's sync kickstarted until
then, does not exist on iOS 26.4 and failed in silence.

The host Mac's input source was measured **not** to reach the device with Simulator.app closed (tapflow's usual
state): with the Mac on Korean and then on ABC, the same keys typed the same Hangul. With Simulator.app open,
`EnableKeyboardSync` may add a Mac-wide way in; that is not measured.

### Input acks carry a reason

`ackInput` answers `'delivered'` or an `InputErrorReason` from `@tapflowio/protocol` (the contract and
the consumer rules are documented there). The mapping is small but two parts are easy to get wrong:

- **`channel-starting` is not `channel-unavailable`.** `TouchHelper.inputState()` separates them, and
  the difference is the measured 186–247ms in which the helper is up and injecting nothing. Telling a
  caller the channel is gone there sends it to reconnect when it only had to wait.
- **A refusal from a *ready* helper is `no-gesture`, not a channel error.** That is the
  gesture-ownership guard, and the reason carries its own advice: open a new gesture.
- **Ownership is asked before readiness, and the order is the whole point.** The two are decided at
  different times — readiness is about now, ownership was settled when the gesture opened. A gesture
  whose opening frame was refused inside the start-up window owns nothing, so by the time its terminal
  frame arrives the helper reads `ready` and a readiness-first derivation answered `malformed`
  ("never retry") for exactly the sequence `channel-starting` exists to serve. MCP's `swipe` defaults
  to 300ms, comfortably past the measured 247ms, so it lands there.
  A consequence worth knowing: `channel-starting` is **unreachable for a continuation frame**. Owning
  a gesture requires an opening frame to have landed, which requires readiness — so only standalone
  inputs (a key, a button) are ever refused merely because the channel is coming up.

`TouchHelper`'s write methods still return `boolean` **on purpose**. Every member of a string union is
truthy, so converting them would silently invert `this.gestureProc = sent ? this.proc : null` — the
guard that two reviews already fought over — and neither `tsc` nor eslint would say a word
(`no-unnecessary-condition` is not enabled, and tests are excluded from both). The reason is derived
at the ack site instead, which is safe because writes here are synchronous.

- **A terminal input for a session this agent has no state for answers too** (#489). It used to
  `break` silently in all four terminal handlers, so nothing answered at all and the caller waited out
  its own timeout — which MCP's fallback then reports as success. It maps to `channel-unavailable`,
  the same reason Android's `wireReason()` gives it. Reachability is disputed and deliberately not
  claimed: `relay/src/__tests__/sessionRebind.test.ts` records that a restarted agent is re-seeded
  from `agent:registered`, which argues it never fires — but that message carries one entry per
  *device* (`RelayServer.ts`, `byDeviceId`) and the relay's own comment there notes one device can now
  sit behind two sessions, which would leave the second unseeded. The answer costs four lines and the
  silence costs a swallowed input reported as success, so the asymmetry in cost decided it.
  **Opening** frames stay silent: they carry no ack obligation, and answering them would invent a
  reply the caller is not waiting for.

An unmapped **button** still answers success: the device genuinely has no such button (#484). An
unmapped **key code** answers `unsupported` and keeps its existing prose, which names the code. That
asymmetry is a decision, and it is why iOS never sends `unsupported` for a button while Android does.

### The device list is re-read every 30 s (#1085)

For a relay that announced `'device-updates'`, `DeviceListWatcher` (agent-core) re-reads `simctl list` and sends
`agent:devices` when the list changed. `OfferedDevices` builds the list for both the register and the re-read, so the
`--device` filter, form factors and the multi-panel exclusion cannot differ between them. **A re-read only adds to
what it knows about device types**: it asks `integratedPanelCounts` only about a type it has not seen, because that
call reads a plist it cannot open as one panel, and asking again could drop a Duo in use onto the Indigo path. A
connect still re-reads every type, as before. The form-factor lookup is likewise asked only about a type it has not
asked about, answered or not: a watchOS or tvOS type never gets a form factor, and asking by "has none" looked the
types up again on every read. `agent:devices-applied` is the one relay message with no `sessionId`,
so it is handled before the filter that drops those.

**A simulator quit outside tapflow ends its screen stream** (#1410). **The framebuffer surface outlives the device**:
a capture helper that never asked went on sending the last picture after the shutdown (measured 75 s and counting,
about 3.3 MB/s of JPEG, iOS 26.4), so the agent, the relay and every viewer took a dead device for a live one, and the
relay ignored the list's `shutdown` because the device was streaming. So the helper reads its SimDevice's `state`
before its first frame and once a second after, and exits when it is not booted. `pump` restarts it, the restart
exits before a frame, and after a run with no frame `pump` asks simctl: a device listed `shutdown` has its stream
ended, what runs against it stopped as on tapflow's own shutdown, its socket closed — which the relay takes as the
stream gone — and the list sent at the next read (`DeviceListWatcher.sendNext`), since the `shutdown` listed while the
socket was open was dropped. A failed read or a status still changing (`Shutting Down` reads `unknown`) keeps
restarting. Measured end to end: the helper exits within a second of `simctl shutdown`, the stream ends when simctl
lists the device down (about 4 s), and the relay lists it `shutdown` at the next read.

App logs use a `simctl spawn ... log stream --level debug` child after a successful app launch, scoped by the launched
host PID and installed app executable path so a recycled PID from another app cannot match. `SessionAppLogs`,
one per `DeviceState`, owns it; a generation check prevents a launch that finishes after install, boot, shutdown or disconnect from reviving it. The
stream drains queued final output after the app exits, reports bounded stderr on unexpected child failure, and clears
queued output on explicit stop. Each bounded text chunk carries its launch request ID and is forwarded unchanged, but
only to a relay advertising `'app-logs'`.

## HOW NOT

- Do not expose iOS-specific methods as public API if they are not in the `DeviceAgent` interface.
- Do not reintroduce SCStream/ScreenCaptureKit — geometry coordinate mismatches cause double-frame issues.
- Do not stream JPEG frames over WebRTC DataChannel — the channel silently closes on large messages (~236KB+; details in "WebSocket Binary streaming — transport choice" below).
- Do not add a timer, a poll or a recursive `setTimeout` loop, or another process to one that exists, without its entry in [periodic-work.json](../../contributing/periodic-work.json): a marker, what one run starts, and for an always-on one the budget line. A test holds the file to the code: [periodic-work.md](../../contributing/periodic-work.md).
- Do not run a child process synchronously on a timer or a poll (`execFileSync`, `spawnSync`). The audio poll and the resource report each did, and a drag stuttered at their interval: [agent-event-loop-blocking.md](../../contributing/agent-event-loop-blocking.md).

---

## Compound

### touch-helper interface

```bash
touch-helper <udid|booted>
```

Injects HID events directly into the iOS Simulator via `SimDeviceLegacyHIDClient` + IndigoHID.

stdin protocol (variable-length frames). Note the payload is **not** one layout: two of the four
rows carry integers and two carry floats, so reading the whole table as "two floats" is how a frame
ends up carrying garbage:

| types | size | payload |
|-------|------|---------|
| 1–3 | 9 bytes | `[type:u8][x:f32BE][y:f32BE]` |
| 4, 5, 10, 11 | 9 bytes | `[type:u8][a:u32BE][b:u32BE]` |
| 9 | 9 bytes | `[type:u8][modifiers:u8][pad:u8 ×3][usage:u32BE]` |
| 6–8 | 17 bytes | `[type:u8][x1:f32BE][y1:f32BE][x2:f32BE][y2:f32BE]` |

The **gesture role** column decides how a frame is treated when the helper process has been
replaced — see "Helper death and recovery" below. A frame that *continues* a gesture is delivered
only to the process that received the frame that opened it, and never revives a dead helper.

| type | action | gesture role |
|------|--------|--------------|
| 1 | touch start (x, y normalized 0–1) | opens |
| 2 | touch move (x, y) | continues — a move with no preceding down is not the gesture the tester made, and on the digitizer path the injected message is identical to a touch start's (`mask`/`contact` derive only from `isUp`), so a lone move lands as a fresh tap |
| 3 | touch end | continues — **injects `lastX/lastY`, ignoring the coordinates in the frame** |
| 4 | HID button (a=usagePage, b=usage) | self-contained — down→50ms→up completes inside the helper |
| 5 | legacy button (a=code) | self-contained — same |
| 6 | pinch start (x1,y1 = finger0, x2,y2 = finger1) | opens |
| 7 | pinch move | continues — as with type 2, a move with no preceding down is not the gesture the tester made, and that is the whole reason. Unlike type 2 the injected message *does* differ from a down (`injectTwoFinger` passes `direction` separately as well as deriving `eventType`), so the "reads as a fresh tap" argument does not apply here |
| 8 | pinch end | continues — **injects `pinchLast*`; `TouchHelper.pinchEnd()` sends all-zero coordinates precisely because the helper does not read them** |
| 9 | key press | self-contained — modifier down/up completes inside the frame |
| 10 | button down (a=usagePage, b=usage) | self-contained |
| 11 | button up (a=usagePage, b=usage) | self-contained — the helper keeps no record of which buttons are down, so a paired down is not a precondition |
| 13 | touch cancel (coords unused — `lastX/lastY`) | continues — lifts the touch with a digitizer event masked Range\|Touch\|Cancel, which the app receives as `touchesCancelled`, not a tap (#1115; measured on Xcode 26 and 27.1, UIKit and SwiftUI). The helper records whether the down went out on the digitizer path; a mouse-path touch, or a cancel event that cannot be built, is lifted with an up instead, so a touch is never left down. **With nothing down it is dropped**: a cancel sent with no touch in progress crashed backboardd in another tool, which is also why `TouchHelper` writes it only while its own `touchDown` is set — `ownsGesture()` stays true after a gesture ends. It releases ownership, so the client's end that follows writes nothing |

When changing the Swift source, **always update both locations simultaneously**:
1. `src/touch-helper.swift` — stdin protocol changes
2. `src/TouchHelper.ts` — byte layout in the frame builders (`coordFrame` / `buttonFrame` / `twoFingerFrame`) and in `sendKey`, which builds its own

---

### Helper death and recovery

`touch-helper` can die on its own, and when it did the session accepted no further input for the
rest of its life while the stream kept flowing — the viewer tapped a screen that updated normally
and nothing happened (#482). `TouchHelper` now replaces the process **when it dies** rather than on
the next input — immediately, when the spawn budget below allows it — so the first tap after a death
does not pay the helper's start-up cost (`xcode-select -p`, two `dlopen`s, a `SimServiceContext`
device lookup).

Five things about it are easy to undo by accident:

- **Running is not usable, and the helper says which it is.** It announces itself on stderr once it
  holds its HID client and is about to read stdin (the `info: touch-helper ready` line it writes to
  stderr in `touch-helper.swift`). Measured on a real
  simulator: **186–247ms** after spawn (n=5), and a gesture written before that announcement lands
  **nothing** — the frames sit in the pipe and are drained in one go when it finally starts reading,
  collapsing a swipe into microseconds. So `isReady()` requires the announcement and `isRunning()`
  does not, and they answer different questions: writes are gated on the first, replacement
  decisions on the second. Gating replacement on readiness would spawn a second helper while the
  first was still starting.
  This window is not only reached after a death. `DeviceBoot` starts a fresh helper on every
  boot, so **a client that acted on `device:ready` at once landed inside it** — an MCP caller tapping
  as soon as `boot_device` returned, and a flow whose first step was an input (#1114). So a boot now
  holds `device:ready` until the helper is ready (`SessionInput.awaitReady`, ~185ms measured, overlapping the
  stream connect), up to `TOUCH_READY_WAIT_MS` (5s, the helper's own start-up deadline); past that it
  announces the device anyway, and the input is refused as `channel-starting` as before. It does not
  fail the boot, unlike a multi-panel device's helper: here the stream works without input, and a
  device with a picture and no boot answer would be worse. Restarting the helper on every boot is kept
  rather than reusing a ready one: a simulator shut down or erased between two boots leaves the old
  helper's HID client pointing at a device that is gone, ready and injecting nothing.
  A helper that never announces itself is replaced after `READY_DEADLINE_MS`. Without that,
  running-but-never-ready has no exit at all: nothing asks for a replacement because it is running,
  and every input is refused because it is not ready, so a wedge in the CoreSimulator device lookup
  would strand the session until the device was rebooted. The replacement goes through the same
  death path, so the rolling window bounds it.
- **A pid is what says the exec succeeded.** When the binary is missing, non-executable, or the
  wrong architecture (#464), libuv still returns an open stdin pipe and reports the failure a tick
  later. Measured: `stdin.writable` is `true` on a process that does not exist, and
  `stdin.write()` returning `false` is indistinguishable from ordinary backpressure. `spawnHelper`
  checks `proc.pid` and is the only gate — a process without one never becomes the active helper,
  and recovery from an exec failure is therefore lazy — the next self-contained frame retries.
  Not because node stays silent (it does emit `'error'`, which is why that branch attaches its own
  logger) but because the branch returns before wiring `handleDeath`, so nothing eagerly replaces
  a process that never lived.
- **A gesture belongs to the process that *received* its opening frame.** Because replacement is
  eager, a mid-gesture death normally leaves a healthy process standing by — so checking liveness
  is not enough. `TouchHelper` records the process that took the opening frame and refuses the rest
  of the gesture if it is no longer the current one. Writing a touch end to a fresh process would
  release the touch at (0,0), because that process's latches are zero, **and report it as
  delivered**.
  The ownership is recorded **only when the opening frame was actually delivered**, and that
  condition is load-bearing rather than defensive. Recording it unconditionally looks equivalent —
  "if the open failed there is nothing live to record" — and stops being equivalent the moment
  readiness exists: during the start-up window the open is refused while the process is alive and
  about to become ready, so identity would then pass and the continuation would reach a process
  that never saw the down. This was removed once as untestable and put back after a review found
  the case.
- **Replacing is bounded by a rolling window** — at most 3 spawns in any 30s. Deliberately not a
  count of consecutive fast failures: the helper's start-up is expensive, so "died too fast" cannot
  be separated from "died slowly" without guessing how long start-up takes, and a helper that
  reliably dies just past that guess would reset such a counter every time and churn a process
  every few seconds for the life of the agent, with no input and no user involved. The window
  bounds it whatever the lifetime, and it self-clears, so a session that briefly could not start a
  helper is not left without input until the device is rebooted.
- **A helper must never outlive the reference to it.** `DeviceBoot` stops the outgoing helper,
  and `DeviceTeardown.endSession`'s callers `retire` the session's boots (`SessionBoots`) so a boot still awaiting simctl cannot install one onto
  a state that reconnect has already dropped. Both used to leak a single child process; a
  self-reviving one would respawn for the life of the agent with nothing left to stop it.

Every write reports whether it reached a helper that is ready to inject — not whether the device
acted on it, which HID is fire-and-forget about — and `SessionInput.ackInput` answers on that rather
than on `touchHelper !== null`. The wrapper object outlives its process, which is what made
the original failure silent.

Verified on a real simulator (iPhone 17 Pro, iOS 26.5), with an idle screenshot pair byte-identical
as the control: killing the helper while idle and swiping again opens Spotlight, so input recovers
without a reconnect; a gesture attempted inside the start-up window reports failure on every frame
and indeed changes nothing; and killing it mid-gesture leaves `isReady()` true — the replacement is
genuinely up — while the terminal frame is still refused, after which a fresh gesture works, so no
touch is left held.

Build: `pnpm --filter @tapflowio/ios-agent build:swift-helpers touch-helper` (see "The committed Swift helpers" below).

---

### screencapture-helper interface

```bash
screencapture-helper <fps> <udid|booted> [jpeg|h264] [--panel <w>x<h>]
```

Reads the `com.apple.framebuffer.display` port directly via SimulatorKit IOSurface callbacks. `fps` must be above 0 and at most 240 (the send interval is 1/fps less 1 ms). The 3rd arg picks the codec (default `jpeg`); `h264` uses VideoToolbox (`VTCompressionSession`, baseline, B-frames off, periodic IDR, BT.709), with low-latency rate control at native size only (`maxSize == 0`, #1444): it took 5–7 ms off a tap's answer there and nothing at the 1280 tier. Its stream uses long-term references and declares reorder=0 itself; the measurements and the decoder checks are beside `createH264Session`. **An odd screen (iPhone 16's 1179×2556; 1125 wide on X, Xs, 11 Pro) is encoded one pixel larger, its last column repeated** (`targetDims`): low-latency mode makes the session and then refuses every frame of an odd size (-12905), and the default encoder rescales it to 1178, blurring one-pixel lines. The stream cannot say 1179 (4:2:0 crops by 2), so the viewer works it out from the chrome and leaves the extra column out (`nativeFrameSize`, dashboard; with no chrome it stays). A low-latency session that refuses its first three frames gives way to the default encoder, and the refusal's status is logged (`h264FrameFailed`); check a new encoder setting on an odd screen too, since an iPhone 17 Pro (1206) hid this one.

Output framing (length-prefixed):
- **jpeg**: `[4-byte BE len][JPEG bytes] ...`
- **h264**: `[4-byte BE len][flags:u8][Annex B NAL] ...` — `len` counts the flags byte; flags bit0 = keyframe (IDR). Keyframes carry SPS+PPS prepended.

**stdin commands**: a single `0x01` byte forces an IDR on the next H.264 frame. The relay sends this (via `stream:request-idr` → `ScreenCaptureStreamer.requestKeyframe()`) for drop-to-keyframe recovery, so the stream resyncs fast instead of waiting for the periodic IDR; JPEG ignores it. A line `panel <w>x<h>` switches a multi-panel device's capture, for both codecs.

**Env**:
- `TAPFLOW_JPEG_QUALITY` (0–1, default `0.8`) — JPEG quality; the LAN bandwidth ↔ design-QA fidelity trade-off. Lower = fewer relay→browser drops on LAN, but more artifacts.
- `TAPFLOW_IOS_CODEC` (default `h264`) — H.264 is the default on the IOSurface path; set `TAPFLOW_IOS_CODEC=jpeg` to opt out (force JPEG). H.264 also requires the browser to report it can decode it (`device:boot` `acceptH264`, from `canDecodeH264()`); old/unsupported browsers (~5%, no WebGL2) fall back to JPEG automatically (this fallback is iOS-only — see [`contributing/legacy-browser-fallback-ios-only.md`](../../contributing/legacy-browser-fallback-ios-only.md)). The MjpegStreamer fallback is always JPEG — it asks `simctl io … --type jpeg` explicitly, having
produced PNG under a `CODEC_JPEG` stamp until that argument was added. No in-repo entrypoint passes
`intervalMs`, which is what selects it, but it is a public export and a consumer can. Set on the agent process. The codec is signalled per frame in the TFFE envelope (byte5 bit0).
- `TAPFLOW_IOS_H264_BITRATE` (bits/s, default `8_000_000`) — H.264 `AverageBitRate` (soft target). Reduces scroll bandwidth to fit a WiFi LAN and avoid sustained relay backpressure; matches the Android 8 Mbps cap (scrcpy and the emulator gRPC encoder). Lower = fewer LAN drops, more motion blockiness. **Do not add `DataRateLimits` (hard cap)** — it corrupts frames (tearing) under high motion.

When the Swift binary interface changes, **always update both locations simultaneously**:
1. `src/screencapture-helper.swift` — argument parsing changes
2. `src/ScreenCaptureStreamer.ts` — `args` array + frame parsing

Build: `pnpm --filter @tapflowio/ios-agent build:swift-helpers screencapture-helper` (see "The committed Swift
helpers" below). In a checkout the agent runs a build of the edited source by itself, so a change can be tried
before `bin/` is rebuilt.

---

### XCUITest tree runner (UI tree backend)

The iOS UI tree comes from a resident **XCUITest runner** that runs *inside* the simulator and serves the accessibility tree over HTTP. It is window-agnostic — no Simulator.app window is required — which matches tapflow's headless simulator operation (`simctl boot` does not auto-open a window in current Xcode, and streaming reads the IOSurface directly). This replaced the macOS AXUIElement helper, which needed a Simulator.app window and so failed on the headless path (the AX bridge only exists while the window is on screen). Still no WebDriverAgent — this is a self-hosted XCTest target.

- Source: `xctest-runner/` — xcodegen `project.yml` → **committed `.xcodeproj`** (no xcodegen at runtime).
  - `TreeHost` — minimal host app the UI-test target attaches to.
  - `TreeRunner` — the UI-test target: `TreeServer.swift` opens an `NWListener` HTTP server; `TreeServerTest.swift` starts it and blocks so the process stays resident.
- Protocol: `GET /health` → the token the host passed (readiness, and proof the runner is ours); `GET /tree?bundleId=<id>` → the app's `XCUIApplication.debugDescription` (text), then, while SpringBoard shows an alert (a permission prompt, a sign-in), a `TAPFLOW_SYSTEM_ALERT` line and that alert's debugDescription — no app's tree holds it, and every tool in #1095's benchmark taps it by name; `splitSystemAlert` takes it off before the app's body is validated (its query chain names SpringBoard) and its elements are listed after the app's, divided by the app's window. Asking whether one is up costs 23–28 ms a read (iOS 26.5, measured); reading one, about 0.4 s; `GET /field?bundleId=<id>` → the keyboard-focused text field as JSON (Flow Capture, #1135), or `{reason}` when there is none, more than one, or no app. **The tree's `value:` is not a field's value**: debugDescription prints it unquoted and cuts it at 18 characters (measured), so `/field` reads `XCUIElement.value` itself — whole, commas and Hangul still composing included, 40–90 ms against the tree's 0.2–0.5 s. A secure field's value never leaves the runner (it reads `•••`, and its length is a secret too), and an empty UIKit field, which echoes its placeholder as its value, comes back empty. `XCUITreeReader.readField` parses it and never logs the body. `GET /reach?bundleId=<id>&targets=<base64 JSON>` (#1125) answers where a touch meant for each element lands: the element is found again by identifier or label, narrowed to the type the client read it as (`rawRole`; a web link is a `Link` and a `StaticText` with one label and frame, #1420), and the nearest clipped frame (two tied with the same frame are one element listed twice, React Native's text, #1499, and a hittable copy answers), `isHittable` decides covered, and the private `hitPointCoordinate` gives the point — **in the device's portrait coordinates even for a landscape app** (measured: (0.4805, 0.5) tapped there hit the row), so it is sent to the touch path as it is. Apple's hit test does not see an overlay with no accessibility node (a plain UIView scrim reads hittable, by design); a Capture flow's `expect` is what catches the tap it takes. **Nor does it see a SpringBoard alert**: an app element under Maps' location prompt read `reachable, atCentre` (iOS 26.5), so while one is up an element is looked for in the alert first (its answer stands unless it is `missing`, so an app's "OK" beside the alert's is still looked for in the app), and an app element is `occluded` by it anywhere on the screen: the alert is modal, its window covering the screen with a dimming layer. Unmeasured: an app drawn in landscape under an alert, so the alert is left out of the tree there (`readTree`); reach still answers `occluded` for the app's elements. ~130 ms per element, measured on Xcode 26.6 and 27.1. The app observer answers most targets first ("The UI tree from inside the app", below); the runner answers what it hands back. The simulator shares `localhost` with the host (WDA pattern), so the host reaches the in-simulator server directly.
- **One runner per simulator, on a port the runner picks.** The host passes `TEST_RUNNER_TAPFLOW_TREE_PORT=0` and `TEST_RUNNER_TAPFLOW_TREE_TOKEN` (xcodebuild strips the prefix; without it nothing arrives). The runner prints `TAPFLOW_TREE_READY port=<n>` once it is listening, and the host reads that line from xcodebuild's stdout (so no `-quiet`, and the pipe is drained for the runner's life), then requires `/health` to answer with its token. A fixed port let a runner that lost its port still look ready, while another simulator's runner answered every request: measured, not theoretical.
- `XCUITreeReader.ts` builds the runner (`build-for-testing`, cached under `xctest-runner/build/`, gitignored) and rebuilds when `build/tapflow-runner.stamp` no longer matches the runner sources, the checked-in project and `xcodebuild -version`. It launches one runner per device (`test-without-building`, resident), then fetches `/tree` from that device's port. Faults on one device (a refused read, a start that never answered) drop only that device's runner. `xcuiTree.ts` parses the debugDescription text into the unified schema — lists an exact repeat of an element once (React Native puts each text in the tree twice, #1499), reads a label across the lines it spans (the continuation is printed from the first column with no address, so the subtree ends at the **last** `Path to element:`, never at the first line without one — a label can hold that line too), and is kept a **pure function** so it stays unit-testable against the `xcuiTree.test.ts` fixture (Open Q9: a future Xcode format change fails there). What `/tree` returns for each app state (not installed, not running, background, launching, empty, running) on Xcode 26.6 and 27.1, and which shapes `validateTreeBody` rejects without ever having seen them, is in [contributing/ios-tree-runner-responses.md](../../contributing/ios-tree-runner-responses.md): read it before changing that guard.
- Queries by bundleId: the reader needs the foreground app's bundleId, tracked in `AppUnderTest` on `app:launch` and on a successful `app:install` (a person may open the app from its home-screen icon rather than with Launch) — deliberately outside `DeviceState`, so it survives a relay reconnect that rebuilds that map. `ScreenReads.readTree` throws an actionable `PlatformError` if no app has been launched — never a silent empty tree.
- Frames: debugDescription frames are points; the parser normalizes them 0-1 against the `Window` frame (same coordinate space as the touch path). A tree is read from inside the app first when it can be answered identically, and the runner reads the rest: "The UI tree from inside the app" below.
- Lifecycle: started when an automation client (flow runner, MCP) boots the device, and kept until a person boots it (`unkeep`); otherwise on the first UI-tree or reach query, and **released once no request has been in flight for 30 s** (`RUNNER_IDLE_MS`, counted from the last request in flight, so a Match or Verify replay is not cut off). A recorded person's boot does not warm it: their keyboard and field reads come from the app observer below. **An attached runner costs the app, not only memory**: measured on Food Truck (iOS 26.5), the app lagged visibly with the runner attached and no query running, and was smooth with it gone; each `/keyboard` query also held the app 70–155 ms. Before anything new keeps it attached during a person's session, read [capture-lag-attached-runner.md](../../contributing/capture-lag-attached-runner.md). The memory was written here as about 650 MB per device; measured 2026-11-08 on iOS 26.4–26.5 it was 66–269 MB for the runner plus 46–92 MB for its xcodebuild (RSS). Killed on that device's shutdown, before an erase boot, and for every device on disconnect. `/keyboard` and `/field` stay in the runner for an agent's own checks; the agent no longer asks them.
- `enabled`: debugDescription does not expose it, so elements default to `enabled: true`. If fidelity needs it, switch to the private snapshot API (plan Open Q9).
- `secure` / `focused` (Flow Capture, #1125): `secure` is `type === 'SecureTextField'`, stated `true` or `false` on **every** input so that an input without it means "unknown" to a consumer deciding whether typed text may be written down. `focused` comes from `Keyboard Focused` in the line's **trailing flags only** — the whole line would match a quoted label containing those words — and only on an input: a tab prints `Selected, Focused` and is not where typing goes. Measured on iOS 26.5 / Xcode 26.6 and iOS 27.0 / Xcode 27.1, UIKit and SwiftUI alike: `SecureTextField, …, placeholderValue: 'Password', value: •••, Keyboard Focused`.

When changing the tree output shape, **update both locations simultaneously**:
1. `xctest-runner/TreeRunner/TreeServer.swift` — server / debugDescription source
2. `src/xcuiTree.ts` — the parser + refresh the `xcuiTree.test.ts` fixture

After editing runner sources, regenerate the committed project (the runner binary itself is built on first use by `XCUITreeReader`):
```bash
cd packages/ios-agent/xctest-runner && xcodegen generate
```

---

### App observer (Flow Capture's keyboard and field reads)

`src/app-observer.m`, linked into `bin/libtapflow-nethook.dylib`, answers the relay's `ui:keyboard:request` and
`ui:field:request` from **inside the app under test**, with no accessibility client: UIKit's keyboard notifications
for the soft keyboard's frame, the responder chain for the focused field; and the UI tree, as "The UI tree from inside
the app" below describes. `src/AppObserver.ts` is the host side. The
XCUITest runner answered these before, and an attached runner made the app lag (see the runner's lifecycle above). The
observer answers in the runner's own shapes, so `toKeyboardState` and `toFocusedField` read both. It also types on request
(`insert.*` files), as "Typing goes in from inside the app" above describes: the one place it writes into the app.

- **It rides on the network layer's injection, not its target.** `DYLD_INSERT_LIBRARIES` is set at every boot by
  `SimulatorNetwork.arm()` (with or without the host system extension), so the code is in every process; it activates
  only in the app `TAPFLOW_OBSERVE_BUNDLE` names, which the agent sets **at install** as well as before Launch, so an
  app opened from its home-screen icon is observed. Its own variable: naming the network target also opens that
  control's verdict window (`SimulatorNetwork.target`) and would unsettle an app already running.
- **No UIKit or CoreGraphics at link time.** Every process in the simulator loads the dylib, daemons included, and the
  gate runs after load. UIKit is reached at run time, after the gate: class names, selectors, the string values of its
  constants, rects as four doubles. The gate has network-hook.m's refusals (an embedded NUL in the bundle id, a udid
  that does not fit).
- **No Objective-C in either gate** (`tf_main_bundle_id`, `src/main-bundle.c`). The constructors run before `main`,
  with no autorelease pool, and `+[NSBundle mainBundle]` autoreleases: `fileproviderd` and `GSSCred` abort on it
  (`autoreleaseNoPage` → `_objc_fatal`, inside the pool push itself, so `@autoreleasepool` does not help), measured
  on iOS 26.5. Both gates read the bundle id whenever a target was named, so with Capture on (`TAPFLOW_OBSERVE_BUNDLE`)
  both daemons crashed in a loop — 95 reports in one day — and WebKit's navigations, which wait on them, never
  finished: Safari and every web view stayed white, the app's own WebView included. It surfaced with app
  accessibility on at boot (more processes start), which first read as accessibility being the cause; turning it
  on in a running device changed nothing, and the crash reports named the library. So a process that is not
  directly inside an `.app` (`tf_exe_in_app_bundle_decision`, the executable's path) stops before any bundle is
  read — no daemon is, and no target ever is anything else — and an app's identifier is read through
  CoreFoundation, which autoreleases nothing. Verified with Capture on: no daemon report after the boot, Safari and
  the sample app's WebView load, the observer names taps, the network hook installs in the app.
- **Asked by file, answered by file, in `/tmp/tapflow-observe-<udid>` (0700).** The host's /tmp is the simulator's
  (measured), so the agent writes a nonce and the bundle it asks about to `request` by rename and that app, watching
  the directory, answers `<nonce>.json` (0600), which the agent reads and removes; an answer whose nonce or bundle is
  not the one asked is dropped. Only the app named answers: every app observed since the boot watches the same
  directory, and one sent behind another kept answering for a few seconds (iOS 27.0), first or over the right answer. 3–4 ms a request, measured; a Darwin notification needed a `simctl spawn` per request, 441 ms. The agent
  asks one request at a time per device (a keyboard probe and a field read are often asked together), each answer
  carries both, and a read that waited in that line longer than the relay waits (4 s) is answered unknown without
  asking. `prepare()` makes the directory 0700 (`chmod` too: `mkdir` leaves one that exists as it was) and empties it of
  answers and requests at every boot; the background marker stays, since a device picked up again may hold the app
  suspended, and a new process clears it itself. The request is taken back once answered or given up on, since a process started within 2 s answers one
  left behind; an answer that lands after its asker gave up is removed 3 s later, and any answer (or `.tmp`) older than
  5 s is swept at each request. So a non-secure value outlives its read by a few seconds at most.
- **No answer is not the home screen.** A suspended app cannot answer, so the observer leaves a `background` marker on
  `DidEnterBackground` and clears it on `WillEnterForeground`. Marker present, or no process for the app
  (`launchctl list`): `away`, the runner's "not in front" (`shown: null`, `onHome: true`; field `no-app`). Running and
  silent: unknown (`shown: null`; field `failed`). `DidEnterBackground`, never resign-active, which a permission alert,
  Control Center and the app switcher also send (measured on iOS 26.5 and 27.0). On iOS 27 another app's cold launch
  delays the background by 7–9 s, but the other app shows nothing until then (screenshots once a second, measured), so
  nothing can be typed there in the window.
- **Each answer carries the app's state, because answering does not mean being in front.** An app keeps running for a
  while after it leaves the foreground: measured on iOS 27, it answered 3 s after Home, past its own
  `DidEnterBackground`. So `keyboardOf` reads `applicationState`: background is "not in front"; inactive with the
  keyboard up is unknown (Home was pressed and the app has not reached the background — 0.5–2 s, measured — and a touch
  on the home screen there must not be judged against that keyboard); inactive with the keyboard down is down, so a
  permission alert's Allow stays an app tap. Shown only when the end frame overlaps the window by more than a point each
  way (EarlGrey's rule), so a hardware keyboard's accessory alone reads as not shown. An app still coming up (launched,
  or opened from its icon) gets up to 1 s to become active before it answers, and a request written before it was
  watching is answered at start if it is under 2 s old; on iOS 27 a cold launch can outlast the agent's 1.5 s, which
  reads as unknown.
- **A field read is trusted as not secure only from UIKit's text classes, and from a web view's page** (below) (`UITextField`, `UITextView` and their
  subclasses: SwiftUI's `UIKitTextField`, React Native's `RCTUITextField`). Any other first responder — a WKWebView, whose
  field lives in another process (it read `secure: false` on a password input), Flutter, a custom `UITextInput` —
  answers `reason: secure`, which flow-runner turns into a secret step. So does any field read while the app is not
  active: typing then goes elsewhere, a system sign-in alert's password field among them.
- **A web view's page is asked what it has focused** (#1454). Its responder is the WKWebView whether or not an input in it
  has focus (iOS 26.5), so `secure` alone answered a type with nothing focused as done, the field empty. The observer asks
  `document.activeElement` in the default client content world (the page's scripts cannot see or override it) and
  answers from the completion handler, never blocking the main thread. It looks through open shadow roots, since a web
  component's input reports its host. Nothing editable is `no-focus`. A secret is `secure` when any sign says so: type
  `password`, a password, one-time-code or card `autocomplete`, CSS or font masking, or a name or id like pin, otp or
  cvc, since a wrong guess must err toward secret (its value would otherwise be captured as plain text). A text input
  or textarea answers its value, as a UIKit field does. Contenteditable (an editable body included), a frame's
  element, a closed shadow root's host (a custom element, or a `div`-like one with no tabindex), other input types, a field under 2 points (a code editor's hidden textarea) and a page silent
  past the bound (500 ms, less what an app coming up already waited) keep `secure`.
- **A tap's lift waits for the switch under it** (#1537). `UISwitch` flips only when its own `UILongPressGestureRecognizer`
  began before the lift: 51 touches on iOS 26.5, no exception. A busy app begins it after `MIN_CONTACT_MS`, and the tap is
  delivered and ignored; a longer fixed contact only moves the point where that happens, and slows every tap. So after the minimum
  contact the agent writes `lift` (nonce, bundle, when the finger went down) and the app answers `<nonce>.json` once it has that
  touch, or after three turns of its main queue without it (a system alert's touch never comes to the app). Before a
  touch-down on an enabled switch is delivered the app writes `switch`, and again with `held` once the recogniser began.
  `AppObserver.awaitSwitch` lifts on the answer when there is no switch, on `held` when there is, and gives up at 2 s.
  - **Asked, not only told.** With the `switch` file alone, 4 of 6 taps on a slowed app were still ignored: at 50 ms it had not
    got the touch-down either, so there was nothing to wait for.
  - **No answer lifts 400 ms after the down**, or a tap on anything else would become a long press (0.5 s); counted from the
    down, since a person's own contact is part of it. A tap sent into a slowed
    app while it is still opening a screen can still be ignored there (2 of 3, 100 ms after the push).
  - Only an app whose tree answer said `lift` is asked, and not again after it let one pass, until its next tree. Never a
    finger that moved: a drag's lift follows its last move at once.
  - Slowed to the efficiency cores (`taskpolicy -b`): a UIKit switch 8/8 and Ice Cubes' in a flow 16/16, 0/8 and 0/8 without.
    At normal speed 0-1 ms more on a switch, 5-8 ms on anything else, 32 ms on a permission prompt.
- **Touch reports, while a person is recorded or an MCP client armed them** (record-time observation). The observer wraps `-[UIApplication
  sendEvent:]` (the original IMP kept, so other SDKs' wrappers chain) and, while a `touches` file is in the directory,
  writes `touch-<seq>.json` per touch-down: whether a list under it was still moving (`isDecelerating`, or the private
  `_isBouncing` at the end of a list, read **before** the event is delivered, since the touch stops the scroll), and the
  accessibility element and nearest button it hit (identifier, label — never a text input's — traits, frame), or only
  the surface for the keyboard, a web view or Flutter. **Whether the switch under the finger was on** (`on`, sent as the
  observation's `checked`) is `UISwitch.isOn` of the touched view's ancestor, read before delivery, not the element's
  accessibility value: SwiftUI gives a `Toggle`'s whole row that value, and a tap on the row's text changes nothing
  (iOS 26.4). It needs no app accessibility; a disabled switch and a control that is no `UISwitch` get none. The agent pairs each with the gesture it delivered (point and
  time, both on this Mac) and sends `capture:touched`, only to a relay that asked (`touchObservations` on the boot, or its `capture:observe`).
  **The time is when the touch happened (`down`), not when the app got it (`at`).** `down` is `UITouch.timestamp` (the
  HID event's) carried onto the realtime clock; it lands within 5 ms of the agent's own down (MacBook iOS 26.5 and Mac
  mini iOS 27.0, #1296). `at` is 2–25 ms later for most touches, but **a process's first touch reached the app 67–203 ms
  late** on a loaded iOS 27.0, after the down of a second tap 150 ms behind it at the same spot. By `at` that report is
  the second tap's, so a report goes only to the gesture whose down is nearest its `down` — among gestures begun before
  the app got it, since one begun after cannot have caused it; the agent notes its down just before writing it, so it is
  never after the app's — and the agent waits up to
  1.5 s after the lift for it (`TOUCH_REPORT_WAIT_MS`). A `down` more than 1.5 s before `at` is trusted only if it
  agrees (within 30 ms) with a gesture's: an app stalled that long, not a clock misread. **A report with no usable `down`** (an app process started with
  an older observer keeps it until relaunched) is paired by `at`, unless two gestures at its point began before it with
  neither yet paired: `at` cannot tell the first's late report from the second's own, so it is dropped and every gesture
  but the newest (whose own report may still come) counts as settled — left open, they would make every later report
  at that point doubtful, and a burst of taps would name nothing.
  Reports are judged in the order the app got them, and one with a single possible gesture claims it first. The verdict
  below still matches by `at`, which names the touch.
  **Cost, measured on Food Truck (iOS 26.5):** the hit test is the cost — 10–30 ms the first time on a screen, 3–5 ms
  after — so one is run 0.7 s after a touch lifts and after the app becomes active, when nothing moves (a touch cancels
  it), and the touch-down's own costs under 5.5 ms; the file is written off the main queue. Frame-count comparisons over
  a run were too noisy to resolve this (one "on" run drew more frames than "off"); time the hook itself instead.
- **Each touch's report is followed by the app's verdict** (`touch-<seq>-end.json`, P2a): whether the app *acted* on
  it — a control event it listens for (`allControlEvents`), an action sent, a list row selected, or a recogniser of its
  own reaching Ended — from the down until 1 s after the lift. Measured on iOS 26.5: every such signal lands within
  4 ms of the lift except a single tap waiting on a double tap (352 ms); a touch iOS counts as a repeat (`tapCount`, now
  in the down report) holds the one before it open. The agent matches the verdict by **seq and the down's `at`** (a
  seq restarts with each app process), never by point and time, and repeats the `capture:touched` with `acted`; the
  relay and flow-runner keep the later. **Absent `acted` is unknown, never "no"**, and that is what keeps it safe to
  propose leaving a tap out: a surface, a drag, a cancel, React Native's every-touch handler, a responder whose touch
  methods are defined in the app's bundle (measured both ways), a close more than 150 ms late, the app resigning
  active, or any of the five hooked methods missing on this iOS (three are private) all leave it out. The hooks are
  installed on the first recorded touch, never in an app nobody records, and each returns after the original when no
  report is open; `sendEvent:` measured the same with and without them (median 0.5–0.7 ms). A recogniser on the
  window, or UIKit's every-touch ones, is not the app acting (`_UIFlexInteraction` reaches Ended on a nav-bar tap).
  **A touch inside a web view lands on a plain `UIView`** under `WKContentView` (iOS 26.5), so the surface check walks
  the superviews; looking at the touched view alone missed every web touch.
- **App accessibility is on for a person Flow Capture records, a device an automation client booted (its in-app UI
  tree needs it, below), or a device an MCP client armed** (`AppAccessibility`, `ApplicationAccessibilityEnabled`).
  Each is a reason kept in memory, and each drops only its own: an MCP holder disarming leaves what the boot wanted.
  Without it SwiftUI and React Native build no accessibility nodes, so the observer can name neither a SwiftUI field's
  `.accessibilityIdentifier` nor what a touch hit (measured on iOS 26.5: Food Truck, Sample SwiftUI/UIKit, a React Native
  app — nothing off, every element named on; scroll smoothness the same either way). **It costs the app 13–21 MB**
  (footprint 10 s after a cold launch, iOS 26.5, 3 runs each, identical within 1 MB: Food Truck 38 → 58, Sample
  SwiftUI 27 → 44, Sample UIKit 23 → 36, a React Native app 32 → 53), and the simulator's other processes nothing
  more, against 110–360 MB for the runner the memory line was drawn for. It was left off in #1162 because
  it persists on the device and a dead agent could not restore it, so turning it on writes a host marker with the value
  it replaces (`/private/var/tmp/tapflow-app-accessibility/<udid>.json`), and the marker puts it back: at a boot that is
  not recorded, before a shutdown, and for a running device when the agent starts. A value already on is someone
  else's and is never touched. **A running app keeps what it launched with** (measured), so it is set at the boot, before
  any app runs; a recorded person who picked up a device with the app already running gets names from its next launch.
  **This and touch reports follow the relay's `observed` on `device:boot`**, which no memory gate touches: an earlier
  flag carried one, drawn for the runner, and turned observation off for the whole boot on a busy Mac — every `touched`
  gone, with nothing saying so. A relay that sends no `observed` (and no `capture:observe`) observes nobody. Decided at the boot for a person: turning
  capturing on mid-session, or a boot during a replay's pause, is observed from the next boot. An MCP holder arms a running
  device with `capture:observe` instead (L6a; `AppObservation.apply` is the boot's own setup, shared): the app reports touches
  from the moment its flag is written, and only element names wait for a new process, as above. Arming again keeps the
  watch, so a gesture in flight keeps its report. A request a newer boot overtook while it waited its turn sets
  nothing, and one that goes stale mid-write leaves the touch flag to whichever watch now holds the device: the flag is
  the device's, and a `capture:observe` is not ordered against a boot. Without it a field is told apart by placeholder and
  frame, failures that show as unread or a divergence, never a wrong flow. The home screen is outside the app too,
  hence the marker.
- **Verified with a probe app** on iOS 26.5 (MacBook) and 27.0 (Mac mini, Xcode 27.1): UIKit, SwiftUI `TextField` and
  `SecureField`, React Native fields, a WKWebView's inputs, the soft keyboard in portrait and landscape, a hardware
  keyboard, and the lifecycle above. The probe is not committed; the measurements are here.

---

### The UI tree from inside the app (#1505)

`ui:tree:request` is answered by the app observer first: `tfo_tree` (`app-observer.m`) takes the snapshot XCUITest's
own tree comes from, `observerTree.ts` turns it into the runner's elements, and `InAppReader.readTree` decides whether
to use it. The runner takes 0.2–0.7 s a read (Ice Cubes 718 ms) and, attached, slows the app (above); the observer
answers in 4–40 ms on the samples and 84–101 ms on Ice Cubes, the first read after a launch up to 240 ms (iOS 26.5 and
27.0). **The rule is that the two trees are identical, element for element, or the runner reads.** No client can tell
which answered; `reach` is answered the same way, below. Why this route and not another — every source measured, the
rejected ones included — is [contributing/ios-ui-tree-sources.md](../../contributing/ios-ui-tree-sources.md).

- **The snapshot is XCTest's, asked the way XCTest asks.** testmanagerd has the app run
  `-[UIApplication _accessibilityUserTestingSnapshotWithOptions:]` on its main thread with these options (seen with a spy
  inside the app while the runner read), so asking it in the app does the work the runner already made the app do,
  without the client. Wrapped in `_AXSetRequestingClient(2)`, XCTest's client type: without it the snapshot is
  VoiceOver's, missing Contacts' avatar buttons and with U+2060 in labels the runner's do not have.
- **The element type is attribute 5058**, `XCUIElementType`'s numbering except 1 (application) and 2 (window), with a
  label, key or pop-up carrying the button trait reported as `Button`, as XCTest does. A rule from class names and
  traits fitted the first 11 screens and missed 10 of 743 elements on the system apps; 5058 matched 2,214 of 2,214.
- **What makes the lists identical, each found by a fixture that differed**: the application is never an element (the
  runner prints it with no frame), frames are taken to the tenth of a point debugDescription prints before dividing,
  and CRLF becomes LF in every string, as `splitSystemAlert` does to the runner's whole body (Ice Cubes' server text).
  A frame on an exact tie in binary (x.25 and x.75 only) is rounded to even, as printf rounds it. The same `elementsFromRaw` then keeps, clips and dedupes both. `src/__fixtures__/observer-tree/` holds screens read
  observer, runner, observer, kept only when the two observer reads agreed: SwiftUI, UIKit, React Native and Ice Cubes
  on iOS 26.5 (Xcode 26.6; Ice Cubes' labels replaced, since its screens hold real people's posts), the samples and React Native on iOS 27.0 (Xcode 27.1), the keyboard up with a field
  focused on both, and the same keyboard screen on iOS 17.4 and 18.5.
- **The runner reads whatever this cannot answer exactly**, per read: an app not active (a SpringBoard alert over it,
  which the runner's read is what lists — measured with Calendar's prompts), no snapshot (below), a web view's page in
  view (an `AXRemoteElement` node: its elements are in WebKit's process, and the runner lists them; one with no frame
  counts as in view), more than 5,000
  nodes, a frame that is not a number (never made up; CGRectNull, an element with no frame, is read as the zeros the runner
  prints for it, which both then leave out — Ice Cubes' empty texts declined 23 of 35 reads before), an interface not upright or turning while the snapshot was taken (read before and after it, as the runner
  does; where a landscape app's accessibility frames land against the runner's is not
  measured), the app away, a device not armed at this boot, and a multi-panel device. A device shut down or booted again
  while the app was asked fails the read instead: a runner started then would boot it again. A web view out of view (a tab
  not shown) leaves the tree the observer's: the runner does not list its page either (measured on both samples).
- **The first tree after a launch is awaited longer (`LAUNCH_DEADLINE_MS`, 3.6 s) once the launched process has loaded its
  observer** (`started.<pid>`): it will answer when it is up, and the runner reads the same app, so handing over early only
  adds the runner's read. Ice Cubes on a MacBook answers 2.0-2.6 s after it is asked; giving up at 1.5 s gave the first tree
  3.7 s after the launch instead of 2.4 s. A process without the file (Rosetta) has the usual 1.5 s, and one that crashed or was sent
  away meanwhile is found by a check each second.
- **An app that let a tree request pass in silence is not asked by a read again until it answers** (`InAppReader.treeSilent`):
  silence costs a read the observer's deadline (1.5 s, longer for the first after a launch). Meanwhile its trees are the runner's, and one request is left for
  it in the background (`AppObserver.awaitAnswer`, up to `TREE_ANSWER_EXPIRY_MS`): a busy app answers it once its main
  thread is free, and that answer is what brings its reads back, not a guessed delay. A launch, an install or a boot ends
  the wait. An app that never answers in that time stays the runner's until then: one under Rosetta (an x86_64-only build,
  such as TheApp 1.10) never loads the arm64 observer. One behind the home screen at the end is asked again.
  One that answers the wait but then lets the next read pass, `TREE_COMEBACKS` times with no read answered between, has a
  screen slower than a read waits, and stays the runner's too. Two silences used
  to give an app up until its next launch, and on iOS 27.0 a launch alone made both: with app accessibility on, the first
  tree takes 1.6-2.2 s there against 0.5-1.0 s on 26.5 (idle Mac mini M2), and later ones 12-76 ms. A
  request never asked (one that waited in line past the relay's 4 s, or a directory missing), or answered with another
  request's answer or no tree, is `unanswered` and starts no wait, nor does a silence from a request asked before the app was launched again, and a tree that cannot be written as JSON (half a surrogate pair in a label) is answered `unencodable`
  rather than left silent.
- **Only on the iOS versions it was checked on** (`treeInAppSupported`: 17, 18, 26, 27 — every runtime current Xcode
  boots). A type number or a trait bit can move with a runtime and nothing on the device would say so, so a future
  version is read by the runner until the parity run passes on it and it is added. iOS 17.4 and 18.5 were checked on
  the samples' tabs, a scrolled list and the keyboard up with a field focused (Xcode 26.6), and decline the web tab.
- **The snapshot needs app accessibility**: an app launched with it on answers from about 0.6 s after the launch; one
  launched with it off has no such selector until a runner has read it (seen once on iOS 26.5: declined, the runner
  read, then answered). So an automation client's boot turns it on too. **The runner's test session writes it off
  whenever the runner ends, whatever it was before**: 0.35–0.4 s after our stop, a `kill -9` of xcodebuild, or of the
  runner in the simulator alone (measured on iOS 26.5, 2026-12-21); a write back afterwards holds. Nothing in the
  runner can prevent it, so the agent undoes it where it wants the setting on: `XCUITreeReader.onRunnerEnded` (every
  end on a device that stays up — never for a shutdown or an erase, which would write into a device going down) runs
  `AppAccessibility.afterRunner`, which waits 1 s, writes it back, and checks once more 1 s later; and every launch
  (`app:launch`, `open-url`, `launchApp`, `openUrl`) asks `ensure` first, bounded at 3 s, since a process keeps what it
  launched with. Measured end to end: off 0.1 s after the idle release, on again 1.7 s after it, and held.
- **Reach is answered in the app too, target by target, where the answer is the runner's** (`tfo_reach_answer`,
  `ScreenReads.reachTargets`, `observerReach.ts`). Asked only on a device whose trees the app answers and whose observer
  said so in a tree answer (`reach: 1`; one injected before it is silent to `reach:`). Targets go in `reach.<nonce>.json`
  beside the request, removed by the app when read and by the agent whatever the outcome (labels). In the app: the
  runner's `find` on the same snapshot — an identifier matches a node's identifier **or label** (`matching(identifier:)`
  does both, measured), else the label; narrowed only by the runner's own type names; at most 24, counted before
  clipping; unrounded frames over the first window, 0.02 / 0.002 / 0.0001 as the runner — then XCTest's points, the
  visible frame's centre and a 0.1 grid row by row, hit-tested in the app's windows front to back, reachable where the
  element hit is the target or contains it (compared by value through its own shallow snapshot; a nameless hit's
  subtree instead, since a full-screen container's values match too many ancestors). `atCentre` is the runner's: within
  1.5 pt of the unclipped frame's centre. **Handed back to the runner**, which the agent asks for those targets in one
  call: a target covered at every grid point (XCTest searches further — a dimming overlay was reached 5 pt from its
  edge), a hit inside the target or on nothing (a window that takes the touch with no element under it, by UIKit's own
  hit test, ends the search there rather than passing to the window behind), a target an ancestor's frame cuts, the
  application and windows aside (the visible frame here is the window's clip alone), a point the soft keyboard may cover (the app's hit test does not see
  the keyboard's window; until `DidHide`, the union of its begin and end frames), a system scroll bar (XCTest picks another point), and what a 1 s budget did not reach,
  counted from before the snapshot and checked at every point (one 50 ms slice per main-queue turn; a slice after the
  first takes the snapshot again, and the rest are the runner's if the screen changed). So `occluded` and
  `unknown` are only ever the runner's. The whole request is the runner's on an iPad (not measured: a floating keyboard
  posts `DidHide`), when the app is not active, turned (before or after the snapshot), shows a web page or a window of another frame, or is away or silent; a reach silence does
  not count against its trees, but the app is not asked for reach again until a tree answer says it answers it. A
  notification banner over the app is seen by neither hit test: with one over a row's centre the runner answered
  `reachable, atCentre` as the app did (iOS 26.5).
  Measured with `scripts/ios-reach-parity.mjs` (iOS 17.4, 18.5, 26.5, 27.0; the samples, React Native, a list under
  the tab bar, the keyboard up): no answer given in the app differed from the runner's; 13–283 ms in the app against
  1–17 s for the runner. On Ice Cubes (iOS 26.5), answered in the app since its frameless elements stopped declining:
  Settings 63 answers, none differing; the launch sheet over the timeline handed every target back at the 1 s budget.
- **A new Xcode is checked with `scripts/ios-tree-parity.mjs`** (and `scripts/ios-reach-parity.mjs` for reach), which reads observer, runner, observer on the screen
  in front and prints every element that differs; the fixtures are taken the same way. Not measured yet: landscape, an
  iPad, Food Truck.

### Where a touch landed (#1214)

For a recorded person's boot on a relay that announced `touch-landings`, the agent sends `capture:landed` for each
gesture: the app, the home screen, a system surface, a prompt, or another app. **It is read from outside the device,
with nothing injected**: every UIKit process logs, at default level, `Sending UIEvent type: 0; subtype: 0; to window:
<CLASS: 0x…>; contextId: 0x…` for each touch event it delivers, the class a public argument. `DispatchLog` streams that
line alone (`simctl spawn <udid> log stream --style ndjson` with a predicate), `touchLanding.ts` holds the rules as pure
functions, `TouchRecorder.place` pairs and sends. A device already up (picked up as it was, DeviceHub) is read the same.

- **Why not injected.** An earlier design put a `sendEvent:` hook into SpringBoard through the boot's
  `DYLD_INSERT_LIBRARIES`. It worked, and the log named the same process and window class in 23 of 23 touches on iOS
  26.5 (home, pages, App Library and its keys, Control Center, Notification Center, status bar, alert, banner, the app)
  and on 27.0 the same classes, a secure field's keys in the app's own process as on 26.5 — without putting a library in
  every process the boot starts, which is how the observer once
  crash-looped two daemons (App observer, above). The measurements are in the plan for #1214.
- **Measured delivery.** Each line reaches the pipe as its own chunk within 1 ms of the event's timestamp (iOS 26.5,
  spawned from Node as the agent does); the stream is attached ~1.4 s after the spawn, and a touch before that has no
  line. On iOS 27.0 a touch in the first seconds after the boot produced no line at all: SpringBoard was not dispatching
  yet. The `log` process: 38 MB, 0.18 s of CPU over ten seconds of swipes.
- **A line carries no touch phase**, so a gesture's moves and lift log lines too, and a lagging log (0.1–2.1 s on a
  loaded Mac mini, iOS 27.0) stamps them after the next gesture's down. `pickDispatch` takes the earliest line in
  [downᵢ, downᵢ₊₁) and places gesture `i` only when the one before it finished delivering first: its lag (first line −
  down), stretched for the lift (×1.5 + 50 ms: lifts trailed by 13–40 ms where first events trailed by 7–11 ms, iOS
  26.5), shorter than the gap from its up to `i`'s down, an unknown lag counting as too long within `MAX_DISPATCH_LAG_MS`.
  A wrong landing outranks every read in flow-runner; a missing one leaves the reads, so doubt sends nothing. A pinch's
  down is in the timeline though a pinch is not placed. **The lift margin is an assumption the measurements hold, not a
  bound**: over 130 gestures (iOS 26.5 idle; 27.0 just after boot and at load 51–104) a lift trailed its first line by
  at most 14 ms, and by 128 ms where the first line was 897 ms late.
- **A home-screen widget's renderer is not a landing.** It logs a touch beside SpringBoard's home-screen window, and on
  iOS 27.0 it logged a page swipe 28 ms after its down while a stalled SpringBoard logged it 800 ms after: taken first,
  the swipe was `other` with the renderer's id. `landsNothing` leaves it out with the system-gesture layer. Lag is per
  process, which is also why the margin above is measured on one.
- **Classification** (`landingOf`): the app under test, any window — its keyboard's keys land in its own process, a
  secure field's too (measured on 26.5 and 27.0). SpringBoard by window class: `SBHomeScreenWindow` home; status bar, the switcher's
  status bar over an app (a tap at the top of the screen, which the app never sees), cover sheet, Control Center, banner
  system; `SBAlertItemWindow` alert, or system while the app is away (an alert over the home screen is not the app's);
  `UIRemoteKeyboardWindow` takes the surface of the last SpringBoard landing within 30 s, and only while the app is away,
  so no key typed in the app is ever placed on the home screen (the relay keeps a thumbnail of a home-screen step).
  Spotlight and any other app are `other` with their id. **A class not in the table is unknown**: a new iOS that renames
  one gives no landing, which is what every touch had before, and `LANDING_SILENT_WARN` logs once when a stream that has
  spoken places nothing for ten gestures in a row — no line, an unreadable bundle, or a SpringBoard window it does not
  know; a touch left out on purpose (SpringBoard's keyboard over the app) does not count. A gesture's down stays in the
  timeline for the last 32, so a burst while the log trails is placed whole. With no app under test known (an agent restart), only SpringBoard and
  Spotlight are placed: the app's own touches would read as another app's.
- **Away is asked directly** (`AppObserver.isAway`: the background marker, then `launchctl`), not through `read`, which
  waits behind other reads, and **as of the touch's line**: a marker written after it (Home pressed since) means the app
  was in front. A check that fails keeps `alert`. The last SpringBoard landing is kept in event-time order, since
  gestures finish placing out of order, and a key takes only one from before it.
- **The bundle** of a line's process is the `CFBundleIdentifier` of the `Info.plist` beside its `processImagePath` (a host
  path), read once per path with `plutil`.
- **Lifecycle.** The stream lives in the touch watch: `TouchRecorder.replace` stops the one a re-boot replaces,
  `TouchRecorder.end` is the one way a watch ends (teardown, shutdown, a boot nobody records, disconnect). A stream that dies
  is started again at most 3 times in 30 s. Killing `simctl spawn` with TERM ends the `log` inside the simulator too
  (measured); an agent killed with -9 leaves both, so each start first kills this device's leftovers, found by `pgrep`
  and matched by the predicate. Lines older than 10 s are let go each second and all of them at stop, since they name
  what a person touched; stdout is decoded as a stream (a chunk can end inside a Hangul path). A spawn `error` ends the
  stream as an `exit` does, once. Under vitest the default reads nothing; a test passes `options.dispatchLog`.

---

### keyboard-helper interface

```bash
keyboard-helper <show|hide> <udid|booted>   # single-shot
keyboard-helper --daemon                     # stdin: "show <udid>\n" | "hide <udid>\n" → "ok\n" | "err <msg>\n"
```

The agent only runs the daemon: `SimctlWrapper` holds one `KeyboardHelperDaemon` and queues one command
at a time through it. The single-shot form is for hand-testing from a terminal.

Loads `CoreSimulator.framework` directly and calls `SimDevice.setHardwareKeyboardEnabled(_:keyboardType:error:)`.
No macOS Accessibility permission required.

- `show`: `setHardwareKeyboardEnabled(false)` — disconnects the hardware keyboard → software keyboard appears on text field focus
- `hide`: `setHardwareKeyboardEnabled(true)` — connects the hardware keyboard → software keyboard hides immediately

Build: `pnpm --filter @tapflowio/ios-agent build:swift-helpers keyboard-helper` (see "The committed Swift helpers" below).

---

### rotation-helper interface

```bash
rotation-helper <portrait|landscapeLeft|landscapeRight|portraitUpsideDown> <udid|booted>
```

Acquires the `PurpleWorkspacePort` mach port via `SimDevice.lookup:error:` and sends a `GSEventTypeDeviceOrientationChanged` event directly.
**No Simulator.app required. No Accessibility permission required.**

Values sent: `portrait=1`, `portraitUpsideDown=2`, `landscapeRight=3`, `landscapeLeft=4`. **The landscape
names are `UIInterfaceOrientation`'s, not the device's**: the record carries a `UIDeviceOrientation`, and
`3` there is `landscapeLeft`. Measured on Xcode 27 with `devicectl device orientation get`: what this helper
calls `landscapeRight` the device reports as `landscapeLeft`. `PURPLE_ARGS` in `DeviceRotation.ts` swaps the two
for the physical model; anything else that maps this helper onto a physical orientation must do the same.

Unlike the legacy `osascript` approach (bringing Simulator.app to the foreground and pressing Cmd+Arrow), this sets the absolute orientation directly, so it works regardless of the current state.

Build: `pnpm --filter @tapflowio/ios-agent build:swift-helpers rotation-helper` (see "The committed Swift helpers" below).

---

### The committed Swift helpers

`touch-helper`, `keyboard-helper`, `rotation-helper` and `screencapture-helper` are committed to `bin/` and npm
ships them as they are; the published package has no Swift source. **After changing one's `.swift`, rebuild and
commit the binary**: `build-swift-helpers.sh` (`pnpm --filter @tapflowio/ios-agent build:swift-helpers [name ...]`,
all four with no name) builds with each helper's flags, which live only there, and re-records
`swift-helpers-shipped.json`. `scripts/__tests__/swiftHelpersArtifactFresh.test.mjs` fails when a source or the
script moved and the binary did not, the same guard as `guest-helper`'s and the network hook's. The script is a
source of all four, so changing a flag means rebuilding all four.

- **Built from relative paths, in `packages/ios-agent`.** The bytes depend on the source path and the output's
  basename (swiftc names the module after it): built from an absolute path, the same source gave a
  screencapture-helper differing in 81 bytes. The script's output for the other three matched the committed
  binaries byte for byte when it was introduced.
- **`ScreenCaptureStreamer` never writes `bin/`.** In a checkout it runs the shipped binary while the sources hash
  to what the record holds, and otherwise builds the edited source with the script into `.build/swift-helpers/<hash>/`
  (gitignored), once per change. It used to compare mtimes and compile over `bin/`, which a checkout's mtimes
  decided either way and which left the committed binary rewritten by whatever toolchain ran the agent. The other
  three are not built at run time.

---

### IOSurface capture — frame-callback sends, timer keeps alive

A changed frame is sent from the simulator's frame callback as soon as it is drawn, rate-limited to the stream's fps;
a change inside the interval goes out at the interval's end through a one-shot deadline. A `DispatchSourceTimer` on
`captureQueue` still runs at the fps, because IOSurface callbacks do not come while the screen is static: it sends
keep-alive, does the once-a-second surface walk and boot check, and sends anything the deadline missed
(`screencapture-helper.swift`, `trySend`).

**Why** (#195): with the timer alone, a change on a still screen — a tap's response — waited 0–33 ms for the next
tick, mean ~15 ms. Measured with `scripts/ios-tap-to-frame.mjs` (procedure in
[`contributing/measurement.md`](../../contributing/measurement.md#tap-to-frame-ios)), sending from the callback took
7–9 ms off a tap's answer (back button −9.2, a row −7.4; block intervals 4.6–13.9 and 2.9–12.2 ms, ~103 samples
each, iOS 26.5), not the full 15 ms: the simulator sometimes draws a change with no frame callback and calls back on the next
draw. The hardware encoder's own 14–23 ms at native size was then the larger share; low-latency rate control (see the helper interface below) took 5–7 ms more off it.
Cost, measured the same night as three AB pairs of 60 s each with metrics off: helper CPU while scrolling 5.4–8.5%
before and 6.0–9.0% after (paired differences −2.0 to +0.5 points, inside the noise), 0.3–0.6% on a still screen
either way; 30.0 → 30.8 fps under continuous motion, the ~31 cap below, with ~3% more bandwidth. Tear-guard retries,
from the tap-to-frame runs' metrics (6000–8100 frames an arm, two runs), 6.0–8.0% of frames before and 6.8–9.3% after,
`exhausted` 0 in all: a copy right after a draw races less (6 in 2794), one at the interval's end a little more.

Rules that hold it together, each from the design review or a measurement:

- **Every encode goes through `trySend`**, the frame callback, the deadline, the tick, a forced keyframe and a panel
  switch alike, so no path sends two frames inside one interval. The interval is measured from `lastEncodeNs`, which
  nothing resets; a panel switch resets only static-skip (`lastSeed`) and keep-alive (`lastSentNs`). The interval is
  1 ms short of 1/fps (cap ~31 fps at 30): draws land on a ~16.7 ms grid, and an exact comparison refused a draw
  33.2 ms after the last send and made it wait a whole draw.
- **The deadline is one reused one-shot timer**, rescheduled, never `asyncAfter`, which cannot be cancelled. Its
  handler re-judges from scratch, and the tick re-judges too, so a deadline that never fires costs a tick, not a frame.
  A design that let the 30 fps tick collect changes inside the interval was rejected: a send from the callback moves
  the last-send time off the tick grid, and the ticks then alternate 33 and 66 ms under continuous motion.
- **Both callbacks are dispatched onto `captureQueue` in the order they come**, so a frame drawn after the surfaces
  changed is sent from the new surface, never ahead of the walk to it. No assumption is made about which thread the
  simulator calls them on.
- **Do not look the surface up in the frame callback.** It fires for every frame drawn (60 a second or more while
  anything moves), and walking the descriptors there cost ~3 points of a core while a video played (callbacks alone
  4.0%, callbacks that return at once 0.7%, measured). The answer does not change: the simulator draws each panel into
  one surface in place, and four rotations and an appearance change left the same surface id and size, with one
  surfaces-changed callback at registration (iOS 26). So `updateLatestSurface` runs on the surfaces-changed callback,
  on a `panel` selection, and once a second from the timer; the frame callback reads only the known surface's seed.
- **`encodeH264` waits for the previous frame before reusing its buffers** (`VTCompressionSessionCompleteFrames`).
  The encoder retains the buffer it was handed but does not stop the next copy writing into it; at a 33 ms gap the
  wait returns at once. And it reports failure, so a frame is marked sent only once it was.
- **Static-skip compares against the generation the copy holds** (`lastCopiedSeed`), not the seed read before it,
  unless the copy ran out of retries: then its seed was read after copying and the screen is left marked changed.

The helper is compiled with `-O` (`build-swift-helpers.sh`); unoptimised it cost ~2 points of a core more.

---

### Tear-free framebuffer snapshot (`copySurfaceStable`)

**When**: reading the framebuffer IOSurface to encode (both the H.264 and JPEG paths go through it).

**How**: don't encode the live surface. `copySurfaceStable` copies it into a private, reused
buffer and brackets the copy with `IOSurfaceGetSeed`; if the seed moved, the simulator drew
during the copy (possibly sheared) → retry (budget 4). `encodeH264`/`encodeJPEG` then read that
snapshot. The copy is a Metal blit (`GPUSurfaceCopier`, ~4% of a core while a video plays against ~7% for the memcpy),
**waited for before the seed is read again** — that wait is what keeps the bracket meaningful. A surface the blit
cannot take (not 32-bit BGRA, a row stride Metal cannot wrap — Metal aborts the process on one rather than refusing —
or no Metal) is memcpy'd, frame by frame; the helper logs each reason once.

**Why** (not obvious from the code):
- The simulator draws into a **single IOSurface in place** (the static-skip seed relies on that),
  asynchronously to our capture. Reading it mid-draw bakes a **horizontal tear** — top = old
  frame, bottom = new — into the encoded frame. It shows on **every tier and decoder** (native:
  VTEncode reads the surface directly; downscale: the scaler reads it) and recovers on the next frame,
  so it reads as "intermittent scroll tearing." Measured during heavy scroll: **~40% of frames
  raced** a write; all resolved within the retry budget.
- `IOSurfaceLock(.readOnly)` (and `CVPixelBufferLockBaseAddress`, which calls it) is **cooperative**
  — it does not block the sim's GPU writes, so locking alone does **not** prevent the tear. The
  seed check is what makes the snapshot coherent. **Do not "simplify" the copy back to reading the
  live surface.**
- This is distinct from the relay/agent **keyframe-aware backpressure** fix (orphan P-frames under
  drop): that is a transport-drop artifact; this is a source-pixel tear. Both can look like scroll
  tearing; they need separate fixes.
- Reuse safety: downscale reads the snapshot before the next send — VideoToolbox's pixel transfer has written its
  destination when it returns (no API says otherwise and `frameScale.test.ts` checks it), vImage is synchronous;
  native hands it to VTEncode,
  which takes 14–23 ms to return a frame at native size (measured, iOS 26.5), and `encodeH264` waits for the previous
  frame to finish before the next copy (`VTCompressionSessionCompleteFrames`), so the copy never rewrites pixels the
  encoder is still reading. `TAPFLOW_STREAM_METRICS=1` logs the retry/exhausted counts
  (and `capture-wait`, how long a change waits to be encoded) — formats and the full instrumentation surface are in
  [`contributing/measurement.md`](../../contributing/measurement.md).

---

### Keyboard HID path

Keyboard injection uses `IndigoHIDMessageForKeyboardArbitrary(usage, op)`.  
`IndigoHIDMessageForHIDArbitrary(target=0x32, page=0x07, ...)` is the digitizer (touch) path — iOS does not recognize it as a hardware keyboard, so the CapsLock HUD and Korean/English toggle do not work.

→ Detailed analysis (target differences, symptom patterns, SimKeyboardInputController symbols): [`contributing/simkit-internals.md` §5](../../contributing/simkit-internals.md)

---

### DeviceChromeLoader

**Device identification**: `load(typeIdentifier)` takes a `typeIdentifier`, not an instance name.
- ❌ `"iPhone 16 (tapflow)"` — user-assigned name, does not match simdevicetype files
- ✅ `"com.apple.CoreSimulator.SimDeviceType.iPhone-16"` — the canonical identifier returned by xcrun simctl

`SimctlWrapper` parses `deviceTypeIdentifier` into `Device.typeId` and passes it through.

**Screen size** (nine-slice path only; the composite path derives it from `PhoneComposite.pdf`):
`screenSizeFromDeviceType` reads `mainScreenWidth/Height/Scale` from the device type's `profile.plist`
(Xcode ≤26) and otherwise the `integrated` entry of `capabilities.plist`'s `displays` (Xcode 27, which
dropped the profile keys). Match on `displayType`, never the first entry: the same list carries `tvOut`,
`carPlay` and a 7680×4320 `scene`. No measured install carries both (Xcode 26.6 ships a
`capabilities.plist` without `displays`), so the order changes nothing today; the profile goes first so
Xcode ≤26 keeps its path. With no size, `load()` resolves `null`, and the dashboard then shows **no device at
all** — it mounts the iOS viewer only once chrome arrives, so the tester sees a skeleton with `device:ready`
already received. Nothing reports it.

**Loading is asynchronous and bounded** (it was `execFileSync` throughout and froze the agent for seconds on a
cold cache). Every tool runs through one runner with a per-call timeout and a whole-load budget; renders write
unique script files and rename their PNG into place, so concurrent loads cannot swap geometry or cache a
half-written image; results are kept per device type for the process; a failure, or a load that skipped a button, is not kept.

**Button layout**: `PhoneComposite.pdf` contains no physical buttons. Buttons are separate PDF assets; placement data is in `chrome.json`'s `inputs[]`.

Margin calculation (same logic as baguette `computeMargins`):
```text
left-anchor button:  margin.left  = max(imgWidth - rollover.x, 0)
right-anchor button: margin.right = max(imgWidth + rollover.x, 0)
```

Button center (expanded canvas): `left-anchor: margin.left + rollover.x`  
Render order: `behindBtns → composite → onTopBtns`  
Cache key: `tapflow-frame-v3-{chromeName}-c{expandedW}x{expandedH}.png` on the composite path, `tapflow-frame-nineslice-nb-{chromeName}-{screenW}x{screenH}-c{expandedW}x{expandedH}.png` on the nine-slice one. The expanded canvas size is in the key because the same chrome renders at different sizes once buttons expand it.

**Screen corner radius**: outer radius is read from `paths.simpleOutsideBorder.cornerRadiusX` in `chrome.json`.
```text
innerRadius = max(outerRadius - bezelInset, 0)
bezelInset  = max(leftWidth, topHeight)   // chrome.json images.sizing
```
`ChromeData.screenCornerRadius` is in 2× px units. CSS conversion in the dashboard's `lib/iosScreenLayout.ts` (and the recording composer in `IOSViewer.tsx`): `÷2 × displayScale`.

---

### WebSocket Binary streaming — transport choice

`ws.send(Buffer)` → Relay → `ws.send(data, { binary: true })` → Browser `e.data instanceof ArrayBuffer`. The codec is negotiated per frame via the TFFE envelope (H.264 default, JPEG fallback).

Why WebSocket instead of a WebRTC DataChannel:
1. **DataChannel instability**: `@roamhq/wrtc` silently closes the channel on messages ~236KB+.
2. **No P2P benefit**: tapflow has a fixed Agent → Relay → Browser path.
3. **HW decode doesn't need a Video Track here**: the browser decodes WebSocket frames directly — H.264 via WebCodecs (see dashboard), JPEG via `createImageBitmap`.

---

### Zombie simulator auto-recovery

A simulator's data dir can vanish from disk (an Xcode/macOS update prunes its runtime)
while `simctl list` still reports it `isAvailable: true` — the loss only surfaces when
`boot` runs, failing with "cannot be located on disk" / "data is no longer present".

`DeviceBoot` recovers in place via `bootOrRecover`: when
`isDeviceMissingError(e)` matches that signature it `erase`s the device (regenerating the
data dir) and retries `boot` once. Bounded — a second failure surfaces as
`device:boot-error`, never a loop.

**Why the guard matters**: `erase` wipes a device, so it runs *only* on the missing-data
signature — an unrelated boot failure (timeout, etc.) never erases a healthy device,
locked down by a negative test. Keep the match text-only and conservative; widen the
signature only with evidence.

---

### IOSAgent tests — streaming prerequisites

`SessionStream.start()` is called only inside `DeviceBoot.boot()`. Any test involving streaming or TouchHelper must go through the `device:boot` flow first.

```typescript
browser.send(JSON.stringify({ type: 'session:start', sessionId: agent.sessionId }))
await waitForType(browser, 'session:joined')
// `requestId` is **required** on device:boot and the relay drops a boot without one at the door —
// silently, since an uncorrelatable request gets no reply. Omit it and this wait simply times out.
browser.send(JSON.stringify({ type: 'device:boot', sessionId: agent.sessionId, requestId: 'rq-1', payload: { deviceId: 'dev-1' } }))
await waitForType(browser, 'device:ready')
// device:ready alone does not mean the mock exists yet — see below. Sync on the mock itself.
await vi.waitFor(() => expect(MockTouchHelper.mock.results.length).toBeGreaterThan(0))
const touchHelper = MockTouchHelper.mock.results[0].value
```

`mockSimctl(true)` (booted=true) reaches `device:ready` fastest, but it takes the same path as any other
boot — `device:booting` goes out before the handler's `try` on every call, and since #486 `simctl boot` is
issued for a device the list called `booted` too. Nothing short-circuits on the device already being up.

**`device:ready` is not a sync point.** It is sent as soon as the stream is handed off, before the helpers a test is usually about to read are observable — so `waitForType(browser, 'device:ready')` returning does not mean `MockCapture` or `MockTouchHelper` has been constructed. Always `vi.waitFor` on the mock you are about to read, never on the message alone.

There used to be a second reason: the relay replayed `device:ready` on `session:start` for any session whose device was up at registration, so the wait could latch an ack that belonged to no boot at all — that is what made the codec-negotiation test flake at ~2/10 suite runs. The replay now keys off whether the session announced a stream (relay `Session.readySent`), so a freshly registered `mockSimctl(true)` session no longer produces one. The `vi.waitFor` rule stands on the first reason alone.

---

### Multi-panel devices (iPhone Duo)

A device type whose `capabilities.plist` lists more than one integrated display is registered as
`formFactor: 'foldable'` and runs on a path of its own. `TypePanels` holds what is known per device type
before boot (each panel's frame, its native turn, `scaleBasis`); `panels.ts` reads the booted panels from
`simctl io <udid> enumerate`. **Every other device skips all of it** — no helper, no devicectl polling — and
an Xcode 26 host, which has no such device type, never reaches it.

#### Input goes through `guest-helper`, inside the simulator

On a multi-panel device the host's Indigo path has no live receiver for the cover's touches, and Indigo keys,
buttons and the Purple rotation event are dropped. So touch, keys, buttons, the hinge and the orientation
picker all go through `src/guest-helper.m`, an iOS-simulator executable started with `xcrun simctl spawn`
that dispatches HID events on virtual services it registers. Its stdin protocol is in the file's header.

- **Every private symbol for this device lives in that one file**, opened with `dlopen`. A runtime that
  refuses one makes it print `fatal`, and the boot fails with that reason — the device is shut down only if
  the boot brought it up. So does a helper that is not ready within `HELPER_BOOT_READY_MS` (60 s): one that
  dies without `fatal` is relaunched for ever, which a session can wait out and a boot cannot. Nothing is
  half-offered: no helper means no input, so the device is refused.
- **Before connecting, only two things are checked**: that `bin/guest-helper` exists and that `devicectl` is
  found. Either missing leaves every multi-panel device out of the list. Whether the runtime accepts the
  helper is known only at boot.
- **A boot that brings the device up stops the helper and forgets the readings of the boot before.** A
  simulator shut down outside tapflow (quitting DeviceHub shuts every one) left them in place, and the next
  boot waited out the old helper's respawn cooldown and started from the panel lit before the shutdown. A
  devicectl read still in flight at that moment is dropped too (`forget` bumps a generation).
- **It is a committed binary**, built by `build-guest-helper.sh` (any Xcode's iphonesimulator SDK, arm64,
  ad-hoc signed) and recorded in `guest-helper-shipped.json`; `scripts/__tests__/guestHelperArtifactFresh.test.mjs`
  fails when the source moved and the binary did not. Same pattern as the network hook's dylib.
- **A service registered is not a service usable.** A tap within 50 ms of registration is dropped, one at
  100 ms lands (measured, Xcode 27.1). Everything is registered at start and `ready` comes 300 ms after.
- **`GuestHelper` is `TouchHelper`'s lifecycle with three differences**, listed in its header: the process
  spawned is `simctl spawn`, not the helper, and the two do not die together, so the helper's own pid is
  killed separately and stale helpers are found with `pgrep` before each spawn; `fatal` is final; running
  out of the respawn budget is not.
- **`hinge` gets a 30 s answer deadline, not 10.** On a loaded 8 GB Mac the answer came after 10.8 s, the
  helper was replaced as wedged, and the next fold was dropped. A fold's success is the panel lighting,
  watched at the same time, never the helper's answer. (Until the timer was cleared on an answer, one that came in
  time was replaced at its deadline too, so the 10.8 s may have been that.)

#### Which panel is lit is read, never inferred

Both panels report powered on, and the host cannot tell from the angle it sent which one SpringBoard lit.
`PanelState` reads `devicectl device info displays` (the `active` panel), and that reading decides where
touches go, which panel is captured and which frame is drawn.
`FoldableDevices` holds what a multi-panel device has while it is up (its helper, its panels, the poll, the fold in flight)
across relay reconnects, and says what changed; the agent sends it to the sessions on that device.

- **A fold takes 4–6 s to light its panel**, so `setPosture` waits up to `FOLD_SETTLE_MS` (10 s). The
  sweep ending is not the fold landing.
- **A panel change nobody asked for is followed only after holding `PANEL_HOLD_MS` (4 s).** A Duo booted
  after an erase lit its unfolded panel for up to 3.2 s and went back to the cover, once in two boots
  (measured); followed, the viewer swapped to a dark panel and back. tapflow's own fold is confirmed at once.
- **Two postures, `closed` 0° and `open` 180°.** DeviceHub's half-open 130° lights the same panel as flat,
  so a third step would read as a press that did nothing; unfolding to 130 left DeviceHub drawing the device
  half open. Same reasoning as Android leaving out HALF_OPENED's twin.
- **Folds made outside tapflow are polled**, every 2 s while anything is moving and every 6 s once nothing
  has for 30 s. Each devicectl read costs ~0.2 s of CPU; a flat 2 s poll held ~18% of a core for as long as
  a session was open. A change the poll sees, or a fold or turn sent from tapflow, brings the 2 s poll back.

#### Capture, frame and scale follow the lit panel

The capture helper is pointed at the lit panel by size (`ScreenCaptureStreamer.selectPanel`); before that it
took the largest surface, which is the unfolded panel, dark while folded. Each panel has its own frame — the
chrome id `simctl io enumerate` gives it (cover `phone15`, unfolded `phone14`; Duo-only shapes, not iPhone
14/15). `ChromeData.scaleBasis` sizes both by the largest frame, so the cover is drawn at half the unfolded
device as DeviceHub draws it. Corner radii come from `capabilities.plist`'s per-corner values
(`screenCornerRadii`), because the cover is rounded outside and nearly square at the hinge.

#### Rotation is the physical orientation

`ChromeData.streamRotation` is the way the device is **held** — `devicectl device orientation get`
(`PhysicalOrientation`) — plus the lit panel's native turn (the unfolded panel is drawn turned 270, so
upright shows it turned 90). The glass turns with the body, as in DeviceHub; whether the picture stands up
is the app's business. Every read and write source measured, including the ones rejected:
[`contributing/ios-orientation-sources.md`](../../contributing/ios-orientation-sources.md).

- **devicectl's `currentOrientation` on a display is the UI's orientation, not the device's**, and does not
  move on the home screen however the device is turned. Do not build rotation on it.
- **Rotate is a quarter turn from a fresh reading** (`direction: 'clockwise'`), sent as the helper's
  `orient` with DeviceHub's labels and confirmed by reading back. Purple and `devicectl … orientation set`
  do nothing on the Duo (measured).
- **Single-panel devices are on the same model, through Purple** (`rotation-helper`, see below for its
  inverted names; `PURPLE_ARGS` maps them). The orientation is **read on every host**, at a session's boot
  and before each turn, and reported as read — never reset, so a reload or a second viewer joins the device
  where it is. **An Xcode 26 host's devicectl does not see simulators**, so there it is read inside the
  simulator: `guest-helper --orientation`, one backboardd MIG call (`_BKSHIDGetNonFlatDeviceOrientation`),
  0.33–0.42 s through `simctl spawn` (measured, iOS 26.5, all four Purple turns). The source is chosen by the
  host's Xcode, not tried in turn: on iOS 27.1 backboardd's value did not follow a DeviceHub turn, so it would
  answer portrait for a device that is not. **The helper is renamed for this** — it was `duo-helper` while
  it did only the Duo's input.
- **What it stands up, and why.** Only a device with nothing to report — no reading and nothing remembered
  (`PhysicalOrientation.note`, for a host where neither source answers: the helper is arm64-only); **every
  run's boot** (`runReset`), so a flow replays from the same orientation whatever a person left, and a held
  device's `device:run-reset` (Flow Capture's Match and Verify, #1139); and a
  session with no frame, which cannot be told the turn and whose viewer draws the device upright. A
  per-device memory, not a per-session one: per session is #910's shape, which the design review found. A
  device is read every time rather than marked unreadable after a failure — one failure right after a boot
  otherwise kept it on memory for the agent's life (review finding).
- **An older viewer's `landscape` target means 270** (`landscapeLeft`) on a single-panel device, because
  that viewer draws landscape as 270; met only there. Meeting it with either landscape — the Duo's rule —
  would show the device upside down in that viewer.
- Under vitest the default `PhysicalOrientation` rejects every read (no source answers), so a suite never
  reaches the host's devicectl or spawns into a simulator.

---

### Network on/off — three layers, and none of them ships alone (#607)

A simulator has no radio to switch off. It is host processes sharing the Mac's network stack, so
"offline" is assembled by `SimulatorNetwork`, and the reason that class exists is that **each
mechanism alone produces a result a tester would sign off on and be wrong about**:

| | what it does | what it alone gets wrong |
|---|---|---|
| **1. host content filter** (`ios-netfilter`) | drops that simulator's flows at the kernel, **except name resolution** | the app still believes it is online — measured: traffic dead, `NWPathMonitor` reporting `satisfied` for the life of the process — and a pooled connection keeps working |
| **2. injected dylib** (`bin/libtapflow-nethook.dylib`) | fakes the path status and **cuts the sockets the app already holds** | blocks nothing: faking `nw_path_get_status` does not stop `URLSession`, which reads the kernel's real path |
| **3. status bar** | stops showing service | pixels |

**Layer 1 leads in both directions, and the order is measured rather than chosen.** Going offline,
the dylib cuts open sockets the moment the condition file appears; if the filter were not already
dropping new flows at that instant the app simply reconnects — reproduced exactly that way, and the
reconnected socket then survived the rest of the session. Coming back, the filter has to stop
dropping *before* the app is told the path is satisfied, or the first thing it does with the good
news is fail.

#### It is a content filter, not a transparent proxy

`NETransparentProxyProvider` was built first and sees **zero** simulator traffic: 217 flows reached
its handler and every one was a host process. `NEFilterDataProvider` sees them. Do not re-propose
the proxy.

**A flow carries a bundle id and never a device**, so `Provider.swift` walks the flow's process up to
its `launchd_sim` and reads the UDID out of that process's **arguments** — not its executable path,
which is shared by every simulator on the runtime. The cache is keyed on `(pid, start time)`, not a
bare pid: `launchd_sim`'s pid is reused readily, and a bare key attributes flows to simulators that
no longer exist, which cuts a device nobody asked to cut with every log line agreeing it was right.
`asid` looks like a cheaper key and is not one — two simulators share an asid.

#### Layer 1 lets name resolution through, and that is the difference between 2 seconds and 35

**A dropped UDP flow tells its sender nothing.** No error, no reset — so a resolver whose query is
dropped waits out its own timeout, and the tester watches a spinner. Measured on an offline
simulator: a name already in the resolver's cache failed its connection in **6ms**, while a name that
had to be resolved took **25 seconds** in `curl` and left Safari on a white screen past **35**. That
is the symptom this whole section exists for — it reads as the toggle not working.

So `handleNewFlow` allows **outbound UDP** to port 53 whatever the rule says, which turns every case
into the fast one: the name resolves, and the connection that follows is dropped at 6ms. **After the
change, a request costs whatever its lookup costs** — `curl` between 0.3 and 0.6 seconds across runs,
Safari's error page at 2. The range is the measurement: a single number here would not reproduce,
because what varies is the lookup.

**It costs less fidelity than it looks like — but more than the first draft of this paragraph said.**
Layer 2 hooks POSIX `getaddrinfo`, so an app resolving that way still fails the way a real device
would. **`URLSession` does not resolve that way.** It goes through Network.framework, which layer 2
does not reach — measured in this session: the probe's `URLSession` timed out at `-1001` with layer 2
armed, which is what proved the POSIX hook is not on its path. So a `URLSession` app now resolves the
name and fails at connect, where a device with no signal would have failed the lookup.

That matters for one shape of app: one that treats "the name resolved" as "I am online". It will draw
an online banner over a device that can reach nothing. `network-hook.m` says of that hook that "the
specific failure is unobservable, so nothing is claimed about it" — this paragraph is what keeps the
rest of the tree from claiming it anyway.

What is unambiguously true is the other half: the traffic of processes layer 2 cannot reach at all —
WebKit, other apps in the simulator — used to hang for 25 to 35 seconds and now fails in about two.

**TCP/53 and inbound flows are not allowed**, and each exclusion is the reason rather than caution.
A dropped TCP flow already fails in 6ms, so opening TCP/53 would buy none of the fix while letting a
device reported offline hold a bidirectional connection to anything listening there — the shape a DNS
tunnel takes. And on an inbound flow the remote port is the *sender's*, so a peer sending from source
port 53 would otherwise reach a device the tester was told is offline.

**The port comes from `NEFilterSocketFlow.remoteEndpoint`, and that it can be read at all was the
question the change was gated on.** Measured on iOS 26.4: every flow reported a port, none
`unreadable`. The log records which property answered (`remoteEndpoint` or `remoteFlowEndpoint`), so
a future OS emptying one shows up as the channel changing rather than as a port that silently stops
being readable. The decision itself is a pure function in `Extension/FlowIdentity.swift` with Swift
tests and mutations behind it.

**Counted apart from `dropped`.** The state file carries `dnsAllowed`, because folding it into
`dropped` would blur the one number that says the filter is enforcing. A device whose app has
resolved a name and not yet connected shows `dropped: 0` with `dnsAllowed` rising, which is a normal
state rather than a failure.

**Encrypted DNS is not covered, deliberately.** DoT has a port of its own (853) and could be added;
DoH shares 443 and could not. Neither is there because nothing has measured whether a simulator whose
host is configured for either actually uses it, and widening the hole on a guess is the failure mode
this file keeps recording.

#### The host cannot revoke a connection it allowed

`handleNewFlow`'s `.drop()` reaches new flows only, and `URLSession` keeps one connection for a whole
session. Keeping every flow under a data verdict instead was built and measured unusable —
`peekInboundBytes: 8192` produced **0** data callbacks, `1` produced **815,869** in forty seconds
(one byte each) and still never an outbound callback on the app's reused connection. Apple is
explicit that allowing a flow is one-way. So the cut happens **inside the app**, in the dylib, with
`shutdown` rather than `close`: the owner sees the connection go away, which is what losing signal
looks like, and the descriptor's number is not handed back for something else to be opened onto.

#### Hooking is an inline patch, and it refuses more than it handles

`fishhook` rewrites indirect symbol pointers and so reaches only images **outside** the dyld shared
cache. Measured in a real `.app`: system frameworks call their neighbours with direct branches inside
the cache, so neither the socket layer nor the path layer was reachable — the hooks that appeared to
work were our own dylib's imports, which is also what made the first self-check a false positive.
`inline-hook.c` patches the target function's own body instead.

Four rules there are load-bearing, and each is a hole something already fell into:

- **`connect`/`sendto` are refused by design.** They share a 16K libsystem_kernel page with
  `mach_vm_protect`, so changing that page's protection un-maps the code performing the change — an
  instruction abort, measured three times, killing the app in its dyld initialisers.
- **The way back is published before the patch goes live.** `tf_hook_install` takes `original` as a
  parameter for that reason; a caller storing it afterwards leaves a window where another thread
  enters the replacement and tail-calls address zero.
- **Every hook, or none — enforced, not just stated, and there are now two sets.** There is no
  uninstall, so a refusal on the second target cannot undo the first. The replacements are neutered by
  `g_hooks_live` (the path set) or `g_reach_live` (the reachability set) until their own set is in.
  `nw_path_monitor_set_queue` is in the first for a reason of its own: without it a replayed handler
  has nowhere correct to run. **The two sets are not all-or-none with each other** — the section below
  is why.
- **A replayed handler runs on the queue its owner chose**, recorded from
  `nw_path_monitor_set_queue` (#640). Firing on tapflow's own queue instead could run a third-party
  handler concurrently with the framework's, and put UI work off the main thread — a crash in the app
  under test, blamed on tapflow.
- **Cutting a socket reads the descriptor twice and cannot pin it**, so the cut re-checks afterwards
  and logs a mismatch (#643). `ENOTCONN` there is the cut having worked, not a race — the first
  version of that check did not know the difference and flagged all four connections on its first
  real run.
- **No `SIMULATOR_UDID`, no activation.** Everything this library writes is keyed by it, and the
  host's `/tmp` is the same `/tmp` inside every simulator on the Mac.

#### `NWPathMonitor` is not the only API an app asks, and the other one needed its own set

`SCNetworkReachability` is what Alamofire's `NetworkReachabilityManager` and the older
`Reachability.swift` read, and **the path hooks do not cover it.** SystemConfiguration's modern
implementation does sit on Network.framework, but it gets there through the
`nw_path_create_evaluator_for_*` family rather than `nw_path_get_status`, so the hook that fakes the
path for `NWPathMonitor` leaves this API answering truthfully. (The family is
`nw_path_create_evaluator_for_endpoint` and its siblings — there is no bare
`nw_path_create_evaluator`, and an earlier draft of this paragraph named one.) An app built on either library showed **no offline banner at
all** — traffic dead, and the app never told.

**Faking the getter alone moves a number nobody reads**, which is the same lesson `nw_path_monitor`
taught and is measured here too. A consumer does not poll: it registers a callback, caches what the
callback last told it, and recomputes only inside that callback. Before `SCNetworkReachabilitySetCallback`
was hooked, `netprobe/` recorded the getter flipping to NOT-reachable within a tick while the listener
sat on `reachable` for the whole offline period, `fires=1` throughout.

So the set is five: `GetFlags`, `SetCallback`, and **both** ways a consumer can say where its callback
runs — `SetDispatchQueue` and `ScheduleWithRunLoop`/`UnscheduleFromRunLoop`.
`tf_push_reachability_update` replays each registered callout **where its owner asked for it**, on a
queue with `dispatch_async` or on a run loop with `CFRunLoopPerformBlock` plus a wake-up. Same #640
discipline as the path push, for the same reason.

**The run-loop half was nearly left out on a reason that was false.** A draft covered only the queue
and said the run-loop case could not be re-fired because we cannot know which run loop a callback
belongs to. `SCNetworkReachabilityScheduleWithRunLoop` is handed the run loop *and* the mode and
passes both through — the claim described a symbol nobody had looked up, and it had already reached a
limitation note in the user guide before anyone checked. It is written here because the shape recurs:
an unchecked "we cannot" is how a gap becomes documentation instead of a fix.

**The app's callout is wrapped rather than registered, and the reason is narrower than it looks.**
A review predicted that handing the app's own function to the framework would leave SC's *own*
callbacks unmasked, breaking the case a tester reaches first — device offline, *then* launch the app,
where the watcher records `last = tf_offline()` at start and never pushes. **Measured, that does not
happen**: with only the getter patched, SC's registration callback in exactly that scenario carried
`flags=0x0`. The inference is that SC computes the flags it delivers through the public getter this
file patches. The trampoline is kept for the weaker reason that survives — that behaviour is an
undocumented internal, nothing promises it holds, and the failure if it changes is a consumer told it
is online while its traffic is dead. The rationale beside the code says the same; it is written down
because a prediction that measurement refutes is worth keeping visible.

**The `info` pointer is retained, and so is the target, across a replay.** The framework retains
`info` for as long as the registration lives, so this must too — Alamofire hands over itself. And the
push takes its own references before dispatching: the path version snapshots into an `NSArray` which
retains what it replays, while here the target and `info` are raw pointers, and an unregister landing
between the snapshot and the async call would free both. That is reachable on the *correct* path — a
consumer told it is offline, tearing down the screen it showed, calls `stopListening()` from exactly
there.

**Why this set is separate from the path set, and in which direction.** The path set is
interdependent — faking the status without capturing the handlers tells an app a lie it is never
corrected about — and that argument holds *within* this set as well. It does not hold *between* them:
if these three cannot be patched, an `NWPathMonitor` app still gets a correct banner, where folding
them into one set would let one unpatchable symbol take layer 2 down for the apps it already served.

**The independence runs one way, and reading it as mutual is wrong.** These replacements read
`tf_blocking`, which is gated on the path set — so the reachability set additionally *requires* it,
and `tf_install` does not even attempt these patches when the path set failed. Patching them over a
dead layer 2 would take references on the app's objects and keep a target alive past the point the
framework would have destroyed it, in exchange for a replay that could never happen.

One gap is open and recorded rather than closed: **the agent cannot see this set fail.** The verdict
file is one boolean and, by the decision above, a reachability refusal does not make it false — so a
tester whose app reads this API gets no signal. That is no worse than before the set existed, but
whether the verdict should speak per set is undecided.

#### `netprobe/` is how any of this is checked

`packages/ios-agent/netprobe/` is a simulator app that reports the four mechanisms **separately** —
`NWPathMonitor`, `SCNetworkReachability` (getter and listener as two different lines), `URLSession`,
and `getaddrinfo`. Every number in this section came from it.

```bash
packages/ios-agent/netprobe/build.sh <booted-udid>
xcrun simctl launch --console <udid> dev.tapflow.netprobe
```

**Flip the device with the condition file, not the filter rule**, when the agent is running:
`touch /tmp/tapflow-offline-<udid>` exercises layer 2 alone and leaves layer 1's rule — and therefore
a running agent's view of the world — untouched. The arming steps are in the header of
`netprobe/build.sh`.

It is committed because the last one was not. `TFNetProbe` was built during #607, every measurement in
that program came from it, and it survived only as an unsigned binary on one Mac — so none of those
numbers could be reproduced by anyone else.

#### What the agent trusts, and what it must not

`state()` decides `available` from **three things, in order, and layer 1 is asked first**. Between
layer 1 and the verdict sits the plainest question of the three: **is the library on disk at all.**
It is `stat`ed rather than remembered, because `DYLD_INSERT_LIBRARIES` naming a path that does not
exist is ignored by dyld without a word — so a damaged install arms cleanly, launches the app
unhooked, and leaves `state()` asking for an app that is already running. The dylib's verdict
file answers for layer 2 — only the target app writes it, and the file is keyed by udid alone, so any
other process writing it would answer for an app that never ran (since #635 no other process
activates at all: the library is delivered simulator-wide, but the gate admits one bundle id).

What layer 1 is doing cannot be read there at all, and `state()` is synchronous — every re-join,
every `device:ready`, every capability `networkState()` — so it **remembers** the last judgment instead. Without
that memory one re-join repaints a Mac that cannot take devices offline as a healthy one, and the
tester's toast is the only trace left that anything went wrong.

`awaiting-app` is not an edge case: it is the state every iOS session is in between the device
booting and its app launching, because the library is armed at boot and can only name its target at
launch.

**A hybrid app's web half is not told it is offline**, and that is a limitation rather than an
unfound bug. WebKit's processes were measured never to load the library — dyld drops `DYLD_*` for
them — so a WebView renders no `navigator.onLine` banner. Its traffic still fails, because layer 1
works at the kernel for every process.

The container app's **exit 0 means the save was accepted and nothing more.** The framework hands
`vendorConfiguration` to the running provider afterwards with no acknowledgement, and the whole run
returns in 27ms. Each failure has its own code (1 activation, 2 load, 3 save, 4 approval timed out,
5 needs a reboot, 7 could not confirm) — `ios-netfilter/README.md` has the table.

**So the rule is written and then confirmed** (#639). `--confirm` asks the running provider over XPC
what it is holding — 0.26–0.74ms, measured — and `setOffline` refuses unless the answer says
`enforcing` and names this device. Refusing matters more than it sounds: layers 2 and 3 work without
layer 1 and neither blocks traffic, so applying them alone tells the app it is offline while every
request it makes succeeds, which is the sign-off this feature exists to prevent.

**An answer holding the previous rule is asked again, not refused on sight.** The provider is handed
the configuration after the container app exits, so the ask right behind a write can hear the rule from
before it. Seen on a macOS 27.0 Mac on 2026-09-15: the tester's first offline press was refused on
each of three tries (four refusals logged, `wanted offline, provider holds []` over XPC) and one online
press in three likewise, each drawn as a Mac that is not set up until the next press went through; a
synthetic run on the same host caught one add in ten holding the previous rule, settled 28ms later.
**The same lag also answers `enforcing: false`**, because every rule write switches the filter on: after
`--off` on that host, the first ask behind the next write answered not-enforcing five times in five and
the second agreed each time — so the first press on a device left running while the filter was
switched off was refused, without a log line. (A device booted after that is fine: booting writes the
rule, and the write switches the filter on.) So
`applyAndConfirm` asks again every `FILTER_XPC_RECHECK_MS` while an answer keeps disagreeing, up to the
confirmation deadline, and only a disagreement that outlasts it is refused. **Both outcomes say how many
asks they took** — a lag that resolved is logged too — so a Mac drifting toward the deadline shows up
before it starts refusing. Only an *answer* is asked again; a missing one goes to the file channel
below with whatever is left of the deadline, so the timeout in the next paragraph is never multiplied
and a failed confirmation holds the operation queue for about four seconds at most (the rule writes on
either side of it are bounded separately, by `FILTER_HOST_TIMEOUT_MS`).

**The confirmation's timeout is the mechanism, not a backstop.** A call made while the provider is
dead does not fail — measured 3/3, it blocks to the caller's own deadline, because launchd holds the
mach name while the process is away. One second: about thirty times a healthy round trip and an
eighth of the dashboard's request deadline.

**And after a replace that channel is simply gone, so there is a second one.** The retired extension
sits `[terminated waiting to uninstall on reboot]` still owning the mach name, so the new provider's
`NSXPCListener.resume()` fails with `Operation not permitted` — silently, because `resume()` returns
void — and `--confirm` answers `no listener` in 9ms while the filter is enforcing normally and
publishing a fresh state file. Measured 2026-09-03, on the ordinary upgrade path: every release does
this. The listener is vended once per process and the provider survives `--off`/`--install` on the
same pid, so nothing retries it.

Reading that as "not confirmed" is what put `filter-unavailable` in front of a tester whose filter was
working. `confirmEnforcement` now asks first and **falls back to the provider's state file** when the
ask fails — the channel `net-filter.ts` already preferred, for its own reason. The fallback answers
when the published rule matches what was asked for, or when the file was published after the write and
disagrees; a file that predates the write is not an answer, because that is the ordinary state for
about a pulse after every toggle. A stale file is never an answer, which is what keeps a dead
provider's last publication from reading as success.

**And enforcement can stop after the fact**, which no confirmation can cover. Measured: killing the
provider leaves the kernel passing that simulator's traffic for about 5.8 seconds before launchd has
it back, 23–27 requests getting through each time. `SimulatorNetwork` watches the provider's state
file while anything is offline and reports `enforcement-lost` — the one reason that invalidates work
already done, so the dashboard interrupts rather than re-colours.

#### Three things that will bite

- **`booted` on `DeviceState` is a cache, not the truth.** `initDeviceStates` clears it on
  `agent:registered`, which is every *reconnect*. Reading it as liveness shipped a regression twice
  in one PR. The wire path uses `deviceFor` and every capability entry point that can await uses
  `soleLiveDeviceId` / `soleLiveDeviceState`; both ask simctl before believing a device is down (#646).
  `stream()` is the one left on the cache, because it cannot await without changing `DeviceAgent` —
  the comment on `soleDeviceState` says what that costs.
- **Tests must never reach the real filter.** `arm()` runs on every boot, so a suite that boots a
  mock device was rewriting the host's live filter configuration once per boot test on any machine
  with tapflow's extension installed — silently, because the class *reports* a missing container app
  rather than failing. `IOSAgent` points its `SimulatorNetwork` at a nonexistent host binary under
  vitest, and `options.network` injects one.
- **Tests must never reach the real Lean mode store either.** It is the host directory every
  simulator's `launchd_sim` reads its disabled services from (`/private/var/tmp/...SimDevice.<udid>`),
  so a suite that booted a mock device with Lean mode on, or swept leftover markers on connect, would
  edit the overrides of the developer's real simulators — just as silently. `IOSAgent` points its
  `LeanStore` at a nonexistent directory under vitest, and `options.leanStore` injects one.

#### The filter's Swift has tests, and CI runs them

```bash
pnpm --filter @tapflowio/ios-agent test:netfilter            # run them
packages/ios-agent/ios-netfilter/run-tests.sh --mutate       # run them, then prove they hold
```

**Not part of `pnpm test`, on purpose.** That is vitest on `ubuntu-latest`, and wiring Swift into it
would break the suite everywhere else. It has its own job instead: `test-swift` on `macos-15` runs
`--mutate` and is part of the `ci` rollup, so the mutations are a required check rather than a
courtesy a Mac contributor performs. **This paragraph used to say CI could not run these at all**,
which was true until #759 and then stayed on the page — the same sentence survived in `run-tests.sh`'s
header and in `ci.yml` until a review went looking for copies of it.

**What is testable is what does not read the kernel or the filesystem.** Attribution walks the
process tree with `sysctl`, reads `KERN_PROCARGS2`, calls `proc_pidpath`; the heartbeat writes a file
as root; `NEFilterSocketFlow` cannot be constructed. None of that stands up in a unit test. Peel it
away and two files are left — `Extension/FlowIdentity.swift` for the flow half (the udid parse, the
DNS classifier, the audit-token readers, the attribution cache, the drop-count prune, the pulse rate)
and `Host/RuleArguments.swift` for the host binary's half (its flag vocabulary, the mode it selects,
the rule delta, and the branch that erases the rule). Both exist to be seams, which is why their
declarations are `internal` rather than `private` — `tests.yml` compiles them **into** the test
bundle, because neither target can be linked by one.

**`--mutate` is the half that matters.** Many of the tests assert that something is *not* found or
*not* allowed, and a test asserting absence passes when nothing happens — that is its definition, so
a green run is not evidence it holds anything
([contributing/test-and-guard-coverage.md](../../contributing/test-and-guard-coverage.md) rule 2).
The flag breaks the sources eighty-two ways and requires each one to fail a test. Its first draft could
not have done that: `run()` piped `xcodebuild` into `grep` and returned *grep's* status, so a mutation
that did not even compile would have been reported as killed.

**Every mutation is a cost paid on every push**, now that CI runs the flag, which is why the engine
is `swiftc` and `xcrun xctest` rather than `xcodebuild`. Measured on these same files: 1.9s a
build-and-run cycle against ~13.5s for one `xcodebuild test` launch on CI's runner, and the whole set
from 1049s to 222–246s across three local runs. The alternative was dropping mutations, and nothing about the coverage had to
change. Count them with `grep -cE '^mutate "'`, not `grep -c '^mutate '`, which counts the function
definition; a comment in `ci.yml` said thirty-six for exactly that reason, and
`scripts/__tests__/mutationCountsStated.test.mjs` now holds the stated counts against the real one.

**One mutation does not get faster, and it is a shape rather than an exception.**
`walk: no bound` removes a bound, so it fails nothing — it spins until `run`'s watchdog kills it at
20s, and reports as `killed (hung)` rather than as a plain kill. Any future mutation aimed at a bound
costs the deadline too.

**Two exit codes replaced a string search, which is the other half of the gain.** `xcodebuild test`
builds and tests as one action and reports one status, so telling a compile error from a failing
assertion meant counting `Test Case` lines in the log — a textual check this file had already got
wrong twice. Compiling and running are separate commands now, so `2` means it did not build and `1`
means a test caught it.

**And it has found something.** A mutation deleting `.filter { !$0.isEmpty }` from `parseUDIDs`
survived — not because the test was decoration but because the filter was: `split(separator:)`
defaults to `omittingEmptySubsequences: true`, so the line could never remove anything. A green suite
would not have said so.

**`tests.yml` is how you open these tests in Xcode, and nothing else reads it.** `run-tests.sh` hands
its own `SOURCES` array to `swiftc`, so the spec is no longer on the path CI takes — it is kept
because stepping through a failing Swift test in a debugger is worth more than the file costs, and
`scripts/__tests__/netfilterTestSources.test.mjs` compares what the two would compile. Without that,
a third pure file wired into one and not the other is silent in both directions: every mutation aimed
at it reports `BUILD BROKE`, which reads as the mutation having drifted, or the mutations pass and
only the project nobody runs in CI is stale.

**That check asks the script rather than modelling it**, via `run-tests.sh --print-sources`, and the
first version is why. It reimplemented the script's rules in JavaScript and expanded `Tests/*.swift`
through the same recursive walk it used for `tests.yml`'s `Tests` directory — but a shell glob does
not descend. Measured with a planted `Tests/Support/ExtraTests.swift` that cannot pass: xcodegen
compiled it, `swiftc` did not, the suite stayed at 80 tests and exited 0, and the check called the two
lists equal. The script now gathers the tests with `find`, so a subdirectory reaches both — the
divergence is gone rather than detected — and `Tests/**/*.swift` was not the fix, because macOS ships
bash 3.2 with no `globstar` and `**` degrades to one level.

**And an exit code is only a verdict if a test ran.** `xcrun xctest` exits **0** on a bundle holding
no `XCTestCase` and **1** on one it cannot load, so `run` requires a `Test Case` line before it reads
any status, and treats a bare 137 — a SIGKILL that was not the watchdog's — as `NO VERDICT` rather
than as a kill. `--mutate` starts eighty-three processes; one stray `pkill` would otherwise have
scored a surviving mutation as caught.

**It is deliberately separate from `project.yml`.** `project.yml` is one of the four enumerated
inputs to the extension's version stamp, so a test target declared there would make every test-only
edit bump `CFBundleVersion` — and that replaces the system extension on every self-hoster's Mac,
stopping all new connections while it happens. A new file at `ios-netfilter/`'s top level is not an
input unless `EXT_SOURCE_FILES` names it, so this spec is free. The generated
`TapflowNetFilterTests.xcodeproj` is gitignored, unlike the shipping one.

**Do not run bare `xcodegen generate` to check a build.** It rewrites both `Info.plist`s with the
literal `CURRENT_PROJECT_VERSION` from `project.yml` — `1` — discarding the committed
`CFBundleVersion` that `shipped.json` records. `build.sh` patches them back immediately, so the
release path is safe and only a hand-run generate leaves it wrong. Check `git status` afterwards.
`run-tests.sh` runs no `xcodegen` at all and does not touch them.

#### Building the system extension

Needs a paid Apple Developer account. Ad-hoc and self-signed builds do **not** load (measured
`code=4`), and un-notarized Developer ID is Gatekeeper-rejected.

```bash
export DEVELOPMENT_TEAM=<10-character Team ID>
packages/ios-agent/ios-netfilter/build.sh     # xcodegen → build → sign → notarize → staple
```

**The `CFBundleVersion` bump in `build.sh` is not decoration.** `OSSystemExtension` activation skips
the replacement when the version matches — keeping the old bundle and the running provider — and
returns success while nothing changed. xcodegen bakes the version in as a literal, which is why the
script patches both `Info.plist`s after generating.

**A replacement that goes unanswered is a released delegate, and it cost most of a day to find.**
`submitRequest` returns and no delegate method is ever called — not an error, not a refusal, not an
approval prompt. The host binary bounds it at 45s and exits 6, which is the only reason it is visible.

`OSSystemExtensionRequest` holds its `delegate` **weakly**. Replacing an installed extension makes
`sysextd` ask the app which one to keep — visible in the log as `initial activation decision:
requestAppReplaceAction` followed by `notifying client of activation conflict` — and if the delegate
has been collected by then, nothing answers and the framework cancels the connection. **A first
install never shows it**, because there is no existing entry to ask about, so this appears only once
you start iterating.

```bash
# what the failing case looks like
log show --last 5m --debug --predicate 'process == "sysextd"' | grep -i conflict
```

Two guesses are recorded because they were wrong and cost time: accumulated versions
`terminated waiting to uninstall on reboot` looked like the cause, but a restart cleared the list to
one and the next replacement stalled identically; `lsregister -f` changed nothing. Neither could have
helped — nothing was wrong with the system's state.

Every replacement does still leave the displaced version pending until reboot, so batching changes
into one build is worth doing regardless. **And that pending entry is not inert** — it keeps the mach
service name, so the replacement's `NSXPCListener.resume()` fails and `--confirm` answers `no listener`
until the Mac restarts (measured 2026-09-03; see the confirmation section above). That is a different
failure from the stalled activation this section is about, and the guess recorded as wrong up there
stays wrong: nothing about the pending entry stalls a *replacement*. **A self-hoster meets none of this** — they install once
per release. A contributor touching `ios-netfilter` meets it the same afternoon, which is why it is
here rather than only in an issue.

tapflow does not distribute this yet; #647 is that decision and the install documentation behind it.
Until then an agent without the extension reports the control unavailable rather than failing.
