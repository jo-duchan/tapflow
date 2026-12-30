# @tapflowio/protocol

## 0.39.1

## 0.39.0

### Minor Changes

- d2fad91: Flow Capture in the dashboard records going offline and back online as `setNetwork` steps, and Match and Verify switch the device as the person did. The device is left as it was when a replay ends or is stopped. The relay now answers a network switch for an agent that does not support it, so a flow fails at once instead of waiting for an answer.
- d39f170: `launchApp: { restart: true }` stops a running app and starts it again, keeping its data. `tapflow flow import --from maestro` writes it for a Maestro `launchApp` without `stopApp: false`, and puts a `clearState` at the start of a fully converted flow that opens the app first, unless the source clears the data itself or its first `launchApp` says `clearState: false` or `stopApp: false`.

## 0.38.1

## 0.38.0

### Minor Changes

- 5956865: On Android, `turnOn` and `turnOff` find an unnamed switch or checkbox by the title of its row, as in the Settings app and a Compose `toggleable` row. The UI tree gives such a control `rowLabel`. A `tapOn` by the same name still finds the title alone. A step on an unnamed Compose row, selected by `role` and `index`, no longer fails with `was not where the screen was read`.
- cb17f53: Flows can turn a switch or checkbox on or off with `turnOn` and `turnOff`: pressed only when it is not in that state yet, and failed when it does not change. The UI tree now gives a switch or checkbox that is off `checked: false`, which it used to leave out; an element without `checked` has no known state.
- bfe340f: On Android, Flow Capture says when it could not read what a tap touched, instead of naming the step from the screen alone without a word. Edit asks you to check the step, and marks it fragile when it taps a point, finds its element by its place, or taps a switch or checkbox. New agent → relay message `capture:missed`, sent only to a relay that names `touch-missed`.

### Patch Changes

- 09a22cb: A recorded touch's report (`capture:touched`) says whether the switch or checkbox the finger went down on was on, read before the touch changed it. Flow Capture writes `turnOn` and `turnOff` from it.

  <!-- changelog: internal — a field on the recording's touch report; Flow Capture writing turnOn and turnOff from it has the entry -->

- be79033: On Android, Flow Capture finds the switch a recorded tap touched by the title of its row, instead of taking the nearest switch with the same identifier when the list stopped at another place. When it cannot tell which one it was, the tap keeps its recorded point and is marked fragile.

  Two taps on one element are no longer taken for a tap and its retry when their recorded pictures are blank, or when the app reported the switch in different states.

## 0.37.0

## 0.36.0

### Minor Changes

- cdb02ef: A flow step `assertField: <value>` or `assertField: { value, exact, id, timeout }` checks what the focused field holds (#1486), polled until the timeout. `exact: false` checks a part of it, `id` the field's identifier. A failure says how what the field held differs from the value (empty, a prefix, other capitals, its length), never the value itself. A field that hides its text fails at once; a relay, agent or host that cannot read a field fails as the environment's.

  The relay answers `GET /api/v1/sessions/:sessionId/field` (`UiFieldRead` in protocol) to the session's holder only, with the field's identifier, placeholder, `secure` and value, never a secure field's value, and never logged. A person's session is answered to their browser's cookie only, never to their `view` PAT. A tool on the relay's own Mac, whose session is held as `anon`, is answered when the request is local and not a browser's (no cookie, Origin or `Sec-Fetch-Site`).

  `FlowDriver.readField` and `SessionDevice.readField` are optional; `RelayClient`, `SocketFlowDriver`, the MCP server's `run_flow` driver and the dashboard's Flow Capture channel implement them. `readFieldBody`, `predatesFieldRoute` and `FieldRead` are exported from both entries.

## 0.35.0

### Minor Changes

- f2dd932: `pressKey` with modifiers on Android presses the keys it was given, or fails as the device's limit (#1126). Android 13 and later hold a key combination as asked; below 13 a combination is refused with the new input error reason `device-lacks`, which flow-runner reads as a `DeviceLacksError` (environment, device kept), instead of being pressed without its modifiers. The exceptions, on every version: copy, paste and cut keep their own keys, and Shift on a key it does not change (Space, Enter below 13; Space on 13+, where Gboard takes Shift+Space as its language switch) is left out. `@tapflowio/protocol/keys` exports `KEY_NAMES`, the key names both agents know: a name off it is `unsupported` on either platform. Android now presses the keypad (its digits and point type the character, as on a Mac and iOS, since Android's Num Lock is off) and the modifier keys, and Lang1 switches the keyboard's language as Caps Lock does.
- ab12c09: Flow Capture matches a range recorded on an iPhone held sideways at the turn it was recorded at (#1428). Match turned the device to a landscape, which on iOS is always the notch-left one, so a range recorded with the notch on the right had every tap and swipe matched 180° across. It now turns the device, on Android as well, a quarter at a time to where the range began, waits for the app to draw itself turned before touching it, and where the app does not turn with the device, places each point where the person touched it in the app; a point laid out again (upright where it was sideways) is marked `turned` in Edit. `TouchObservation` gains an optional `interfaceTurn`: the app's turn at the touch, which the iOS agent reads off the touch in the app's window and the framebuffer.
- 8e2531d: Move the clipboard copy/cut fallback chord from the viewer into each agent's per-device clipboard queue (#421), and remove `sentinelParked` from `ClipboardErrorPayload` and `useClipboardBridge`.

  - `IOSAgent` and `AndroidAgent` now press the plain copy/cut chord inside `clipboardQueue` whenever a `clipboard:read` with `press` fails before parking a sentinel (a failed read of the original clipboard on iOS or Android gRPC, or Android's unsupported scrcpy backend).
  - `useClipboardBridge` no longer sends a fallback copy/cut `input:key` on `clipboard:error`, eliminating the in-flight race where a concurrent clipboard operation on the same device could park a sentinel and restore over the copy. The `unsupported` paste fallback on `clipboard:write` stays in place so scrcpy devices keep pasting on-device in the viewer without pasting stale clipboard text in headless callers.
  - **Upgrade note:** Update the agents alongside the relay to preserve the copy fallback. On a mixed-version setup with this release's relay and dashboard paired with an older agent, neither side presses the fallback chord, so a failed bridged copy has no fallback.

- 2085121: Typing the iOS agent could not confirm is reported as unconfirmed, not as refused. The agent now answers it with the new input reason `unconfirmed`: the text was sent and may still land. flow-runner reports it as "not confirmed" and counts it as the environment's failure, as it does a lost acknowledgement. Flow Capture's Match and Verify no longer type the recorded keys on top of a paste that may still land, which could type the text twice. The MCP server tells the AI agent to check the screen before typing again. `run_flow` now counts the failure as the environment's, as the CLI does, where it counted it as the app's. An MCP capture now counts that typing among the inputs it could not confirm, and so does typing whose answer never arrived (a timeout or a dropped connection); `run_flow` counts that one as the environment's too.

  A reason a client does not recognise now reads as `unconfirmed` rather than `channel-unavailable`. An unrecognised reason comes from a newer agent, and the advice to reconnect was wrong for most reasons a later release adds. An absent reason still reads as `channel-unavailable`. An MCP server from an earlier release, used with this iOS agent, adds the `channel-unavailable` advice ("reconnect the session") to the could-not-confirm message.

- 41163f3: iOS types through the app observer (#1404): the text is inserted into the focused field from inside the app, after the field's delegate is asked as a paste asks it (iOS 26's plural `shouldChangeCharactersInRanges:` first), and the result is checked there; the pasteboard and ⌘V remain for responders the observer does not type into (web views, Flutter) and for a device booted with an older observer. A request the app did not take in time is taken back and never followed by a paste. New input error reason `input-rejected` (the field's rules refused the text; nothing typed; a product failure, never typed another way). `input:type` gains an optional `replace`, sent by flow-runner and the MCP server's `run_flow` for `inputText` with `replace: true`, so the observer selects in the app.
- 853ee4c: iOS typing into a field that refuses pasted text (many one-time-code fields) was answered done with nothing typed, since the field drops the paste. It is now answered with a new input error reason, `field-refused`, without sending the paste. flow-runner types a text of digits only one key at a time in its place, and fails any other text, or a `replace`, as the app's failure (exit code 1). The MCP server's `run_flow` does the same, and `type_text` advises `press_key` for digits outside a Flow Capture. The app observer now finds a focused field that refuses every edit-menu action (React Native's `contextMenuHidden`), which it missed. A CLI or MCP server from 0.34.0 or earlier reads the new reason as `channel-unavailable`.
- a5534c7: The session watch page groups an AI agent's MCP Flow Capture into its own actions and each Verify, with the Verify's result, and offers a passing Verify's YAML to copy or download while the page stays open. New messages `session:capture-phase` (MCP holder to relay), `watch:capture-phase` and `watch:capturing` (relay to watchers), and `watch:started.capturing`; the relay passes phases on to the session's watchers and stores nothing.

  An agent that comes back to the device it is capturing on (`connect_device` again, after a dropped connection) has its touches observed again, and opening a capture on another device turns observation off on the first.

### Patch Changes

- 97aeb4c: The session watch page shows a device the AI agent found already running (#1402). The relay tells an AI holder in `session:joined` whether the device is streaming (`streaming`), and `connect_device` boots a running device that is not, so its stream starts; a device the relay knows to be off is still left for `boot_device`. When that boot is refused or takes longer than 30 s, `connect_device` still connects and adds a `watchNote` saying what to do.

## 0.34.0

### Patch Changes

- 6b18b4a: MCP Flow Capture on Android names an agent's coordinate tap by what it hit. An AI client's tap is down and up back to back, so its up always beat the agent's read of what the down hit and the observation was always dropped. The relay now marks a machine holder's touch end (`RelayedTouchEnd.machine`), and an Android agent observing touches holds that tap's up in the emulator's touch queue until the read answers, at most 250 ms after the down. A person's tap, a drag or a fling is never held. Needs the relay and the Android agent from this release.
- a86e16f: The QA session's app log follows the app, not the Launch button. The relay asks an agent naming `app-log-watch` to watch the installed app (`app:logs:watch` / `app:logs:unwatch`) for a person holding the device, never for an MCP client or a flow run. The agent keeps the watch across boots and installs and streams the app however it is opened: iOS by its executable's path (one `log stream` outlives each run and a reinstall), Android by its uid with each line's pid. It marks each run with `app:log:run` (`started`, `running` for an app already up, `exited`). The viewer keeps one log for the session with a separator line per run; only an install and a clear state empty it. Agents and relays without the feature keep the per-launch stream.
- beae76d: A UI tree carries the aspect of the space its frames are fractions of (`aspect` on `ui:tree:response` and the `/ui-tree` body), and Flow Capture reads a list's frame by it, so a list in landscape or on an iPad is told the way it scrolls.
- 31f10ca: Flow Capture keeps a picture of more steps, and says why a step has none. On iOS, a step taken while the app under test is not in front (the home screen or another app) keeps its picture, as a screen recording would, and so does the app's first touch while it is still starting when the keyboard is down right after it. A Range tile with no picture shows an icon, and hovering over it says why; an install's tile shows a download icon. `CaptureSnapshot` gains an optional `thumbnailRefusals`.
- cf26fe5: Flow Capture knows where each recorded touch went down on iOS too (`capture:landed`, #1214), read from UIKit's dispatch log in the simulator's system log, with nothing injected: the app, the home screen, a system surface (status bar, Notification Center, Control Center, a banner), a prompt the app raised, Spotlight or another app. A device already running when the session began is read too. The default range now lets a landing outrank the reads, so another app's sheet that iOS reads as "not the app" stays when the app follows it.
- eb484d9: Flow Capture knows where each recorded touch went down on Android (`capture:landed`, #1214): the app, the home screen, a system surface, a prompt the app raised, or another app. The default range keeps a permission prompt answered before a trip home and a sheet another app showed as the app opened, and still skips the Google feed. iOS reports it too, in this release.
- d0e49ea: Stream active app logs to the QA session viewer on supported agents.
- f5ff022: The session watch page and Flow Capture draw a pinch with its two fingers, a swipe over its own length and a long press held for its duration. `watch:action` gains optional fingers, durations and point space: a relay from before this sends none, and a dashboard from before this ignores them.
- 0cf0505: Report malformed shutdown payloads to the caller when the envelope is valid, echoing a supplied request ID and omitting it when absent.
- b06df9c: An MCP client can turn on record-time touch observation for the device it holds, without a boot, and get back what the agent observed for each touch it sent (`capture:observe`, `capture:observation`). The relay forwards the request to an agent naming `capture-observe`, keeps observation on across that client's own boots and the agent coming back, turns it off when the client goes, and keeps none of what was observed. MCP Flow Capture (`connect_device` with `capture: true`) uses it, in this release.

  <!-- changelog: internal — nothing in this release sends `capture:observe`; the MCP capture tools that use it come in a later PR of L6a, with their own changelog entry. -->

- ad8b4df: `tapflow flow run` asks the device for JPEG screenshots, which the Android agent now makes with macOS `sips`, so a large screen's screenshot stays under the relay's 5 MB limit. A flow whose screenshot was still not kept says why on the Flow Runs page; the relay records it as `screenshotNote`.

## 0.33.0

### Minor Changes

- 9a0ac35: Flow Capture records what each iOS touch hit, seen from inside the app. While a person's steps are recorded, the iOS agent turns on the simulator's app accessibility (put back afterwards from a host marker, never touched where it was on already), the app observer reports each touch-down — whether the list under it was still moving, and the accessibility element and nearest button it hit — and the agent pairs the report with the gesture it delivered and sends it as `capture:touched`. The relay keeps it in the capture as a `touched` entry; it asks for these on the boot (`touchObservations`), so an agent sends none to an older relay. Match and Export read them.
- 4f315a8: Each recorded iOS touch report now carries iOS's own `tapCount`, and is followed by the app's verdict on the touch: `TouchObservation.acted`, true when a control the app listens to fired, an action was sent, a list selected a row or a gesture recogniser of the app's ended, from the touch-down until a second after the lift; false when none did; absent when that cannot be known (a web view, keyboard or Flutter touch, a drag, a cancelled touch, React Native, a view whose touch methods are the app's own, a verdict closed late, or an iOS missing one of the hooked methods). The agent matches the verdict to the touch by its sequence number and sends a second `capture:touched` for the gesture, which the relay and flow-runner keep in place of the first. A touch inside a web view is now reported as the `web` surface: on iOS 26.5 it lands on a plain view inside the web view, which the surface check missed. Match reads `acted` to offer leaving out a tap the app ignored.
- 3b600c8: Flow Capture reads typing on Android and tells soft-keyboard taps from app taps (#1135). The Android agent reads the focused field through the uidump jar's new `Focused` class (`field-value`), sets typed text with `ACTION_SET_TEXT` at the caret (`input:type`, so `inputText` and MCP `type_text` take any text; ASCII still goes through `input text` with no field focused), holds Ctrl+A for select-all and Shift+Space for Caps Lock (Android 13+), and presses a field's IME action for the new `ImeAction` key code (Android 11+). Both agents answer `ui:keyboard:request` with where the soft keyboard is (`keyboard-state`; iOS through the tree runner's new `GET /keyboard`, carried into the touch space by the app's turn) and take `device:keyboard-set` with a done or error reply (`keyboard-set`): iOS writes the keyboard and restarts its daemon, Android switches Gboard with Shift+Space until its title matches, and only while it is up. `ui:field:response` carries the keyboard and its language. The relay reads the keyboard after each recorded input, one read at a time, and records it as `keyboard` entries, with a settled read once the person pauses; a tap that starts on the keyboard continues a run of typing. flow-runner judges each touch by those reads (`keyboardKey`, `imeAction`, `keyboard-unknown`), adds the `imeAction` step, and no longer refuses `replace` on Android before a run: a device that cannot select fails the step. The `paste-not-typeable` skip is gone. An iOS `flow run` boot resets the keyboard to its first language with its run reset.
- f4f59a5: Flow Capture records what a person really typed (#1135). While a person is recorded, the relay asks the iOS agent for the keyboard-focused text field at the start of each run of typing and once typing pauses (`ui:field:request`/`ui:field:response`, capability `field-value`); the answer, the field's whole contents (an app's or AutoFill's text included), goes into the capture only: no other socket receives it, and it comes back only to the person recorded, in their own snapshot of the capture. The agent reads it from inside the app (the app observer), whole, never a secure field's value. Flow Capture exports the typing into one field as `inputText: { text, replace: true }`, which selects what the field holds and types over it; a run whose field could not be read is marked `field-unread`. On Android `replace` needs Android 13 or later; an older device fails the step, since only the device knows its version. A device's keyboard language is reset when another person takes it (`device:keyboard-reset`, capability `keyboard-reset`, #1134); an app already running keeps the previous language until it is launched again. And the boot's keyboard sync restarts `com.apple.TextInput.kbd` (the daemon's name on iOS 26.4) before the old name, which no longer exists there.
- 41b8494: Flow Capture's default range starts at the first step taken in the app when the app was opened from its icon, leaving out the home-screen swipes and taps that found it. `KeyboardState` gains `onHome`: on Android, whether the window the keyboard would type into belongs to the device's home app (read from the same `dumpsys window InputMethod`, with the home package resolved once per device); on iOS, whether the app under test is not in front, from the runner's existing answer. The relay keeps reading after an input while the home screen is in front (every 500 ms, up to 20 reads), so the read before the first tap in a slow-starting app is not left saying home, and reads again once the agent reports an install, launch or clear-state done (`app:*-done`), since the read the command started answered about the screen before it. The Android agent resolves the home package again when a serial is bound to another emulator. `segment` marks each step with the last read before it, `defaultRange` skips only the home-screen steps straight after the clean start and stops at a step no read placed, and `no-launch-at-start` is not raised for a range that starts in the app.
- 61560fd: Flow Capture, second part (#1125). Flows gain `tapOn: [x, y]`, `longPressOn` with a point, and `inputText: { secret: NAME }`, typed from a value `tapflow flow run --secret NAME` reads from the environment and never logged. `@tapflowio/flow-runner/browser` adds the capture module the dashboard uses to turn a person's recorded steps into a flow, and `SessionChannel` gains `replayInputs` and `pasteText` for replaying them. `@tapflowio/protocol/capture` holds the record's types, and the relay keeps each gesture's last move when it thins a long record. A run missing a secret stops before a device is chosen (`run_flow` before its install), and Android's `inputText` no longer puts the typed text in an error.
- ae37d23: Flow Capture, first part (#1125). The relay remembers, in memory and for the length of the session, the steps a person takes on a device in the dashboard, so Flow Capture can save them as a flow. Each person turns it on or off with **Capture my steps** in the **Flow Capture** card in Settings → Default (`PATCH /api/v1/me/preferences`, on by default), and the device's info card says whether it is on. UI tree elements gain `secure` on every text field and `focused` on the one taking typing.
- 6b8bb08: Flow Capture's Match and Verify start from the reset `tapflow flow run` gives a device (#1139). The new `device:run-reset` (agent capability `run-reset`) resets a device the session already holds and answers with what it did (`device:run-reset-done`, a `RunResetReport`) or why it could not (`device:run-reset-error`, `reason: 'unsupported'` from the relay for an agent without it). iOS reinstalls each named app in place, copying the installed bundle aside first, so it starts as a run's fresh install does, then resets the keychain, privacy permissions, pasteboard, location and keyboard language; Android `pm clear`s the apps and, over gRPC, empties the clipboard. Both put a device taken offline back online, and turn it upright (on Android, an emulator over gRPC), reported as the new `RunResetItem`s `app-reinstall`, `network` and `orientation`. A reset cut short by a shutdown or a newer boot answers an error, never a partial report. iOS runs a keyboard set behind a reset in flight on the same device. The relay answers a `device:keyboard-set` or `device:run-reset` an agent rebind stranded, as it answers a boot. The dialog shows what was reset, falls back to clearing the app's data on an agent without the request, and a flow whose range began turned sideways gets `setOrientation: landscape` after its launch.
- 5bb81f5: Flow Capture keeps a picture of the screen each recorded step began on (1b-3b). The dashboard grabs the frame it draws as an input starts and sends a 160 px JPEG to `PUT /api/v1/sessions/:sessionId/capture/thumbnails/:requestId`, keyed by the step's first `requestId`; the relay holds it in memory beside the capture under a 1.5 MB cap of its own, only for an input the capture holds, once, cookie-only and owner-only, and drops it with the capture's seal and trim. A touch that began on the soft keyboard is never kept: that screen shows what was just typed. `CaptureSnapshot.thumbnails` lists the steps with a picture, read from `GET …/capture/snapshot/thumbnails/:requestId`. flow-runner's `RawStep.thumbnailKey` names each step's picture, and the dialog's Range strip shows it, marking a key on the soft keyboard as kept without one. The Range help now says the part starts at your first step in the app.
- fcc3c9b: Flows can press hardware buttons (`pressButton`), hold an element (`longPressOn`) and pinch (`pinch`). A flow pressing a button the device lacks fails before its first step, as an environment failure. A button the platform never has (`back` on iOS) fails before a device is chosen when `--build` or `--parallel --platform` names the platform; one that depends on the device (`lock` on iOS) is checked against the device before the first step. `@tapflowio/protocol/buttons` holds which buttons each platform can press, read by both agents and by flow-runner. MCP `tap` takes `holdMs` for a long press. On Android's adb fallback a held touch is now a long press rather than a tap, and `flow run` ends a gesture in progress when it leaves a session.
- e741247: Flows can turn the device (`setOrientation: portrait|landscape`) and fold it (`setPosture: folded|unfolded`). Both wait until the device reports the new state; a step the device cannot do ends as an environment failure, and a `--parallel` worker keeps the device. android-agent takes down the "Swipe up to continue" lock screen a fold puts up, unless the device was locked before or has a secure lock. The UI tree response carries `interfaceTurn` on iOS, read from the app by the tree runner, and `@tapflowio/protocol/screen` turns a point from the app's interface onto the device's portrait screen, so flow steps on an iOS app drawn in landscape land where the tree says.
- bee37cc: A touch lands where the device says it reaches its element, and a flow checks what the touch brings (#1125). protocol: `ui:reach:request`/`ui:reach:response`, `ReachTarget`, `ReachResult`, `UIElement.checked`/`selected`, `fromFramePoint`. agent-core: the `reach` capability. ios-agent: the UI-tree runner's `/reach` (`isHittable` and the hit point), and switch and selection state in the tree. android-agent: the uidump jar's `reach` mode (window layer and drawing order), and `checked`/`selected`. relay: `POST /api/v1/sessions/:sessionId/reach`, run records keep a step's `reach`, `reachNote` and `effect`, and the dashboard's Verify and Flow Runs show unchecked touches and touches that changed nothing. flow-runner: `tapOn`, `longPressOn` and `pinch` press the reached point, `scroll { until }` stops only at a reachable center, steps take `expect` and flows `viewport` (a flow carrying either cannot be read by an older flow-runner), `observeEffects`, and Flow Capture's swipe and point rules use reach. mcp-server: `run_flow` presses the reached point. cli: `flow run` says which touches were not checked.
- 24a5629: `input:touch:cancel` lifts an open touch without completing it (#1115). flow-runner sends it, followed by the end it sent before, when it leaves a session mid-gesture, so an agent that cancels shows the app a cancelled touch rather than a tap, and an older agent or relay completes the gesture as before. iOS cancels through the touch helper's digitizer event, Android through a palm on the gRPC slot (Android 11 and later), `ACTION_CANCEL` on scrcpy (not measured on a device), and a dropped gesture on the adb fallback; paths with no cancel lift with an up, as an end does. Agents announce `touch-cancel`, which the relay reads to keep the end that follows a cancel out of the watcher feed.

### Patch Changes

- d015a87: Flow Capture's keyboard read on an app that has no process (installed and not yet opened, the person on the home screen) is answered "not in front" once the app is 50 ms late, by asking for its process then, instead of after the 1.5 s deadline. Reads on the home screen took about 2 s, longer than a person takes between two taps there, so the default range kept the home-screen taps made before opening the app from its icon. The tap that opened the app is now left out too: iOS's touch report carries the touch's number in the app's process (`TouchObservation.seq`, optional), and a tap no app reported is taken for the icon's only when the next touch is the app's first; a touch the app reported is always in the app.

  <!-- changelog: internal — Flow Capture is unreleased; this fixes a regression in it before release -->

## 0.32.0

### Minor Changes

- 78a6545: The QA session device list follows the Mac without an agent restart: agents re-read their simulators and emulators every 30 s and send the list when it changed (`agent:devices`, to a relay that announces `'device-updates'` on `agent:registered`). The list is grouped by OS version with each person's favourites on top, and an Admin can rename or hide devices for the team (`PUT /api/v1/device-prefs`, `PUT`/`DELETE /api/v1/device-favourites`, migration 021). Hidden and renamed devices stay listed under their own names for MCP clients and runs. An Android emulator that is not running reports the version of its system image.
- f967adf: A tester can come back to a QA session. The QA page's URL carries `session` and `device` once a device starts; opening or reloading it rejoins that device, keeping the installed app, when the device is waiting for that tester. A device that is off, or on and not theirs, is offered for a fresh start instead of being booted unasked. The relay remembers who a device is waiting for after a person's connection drops, for as long as the existing idle countdown runs, and the device listing says so: `waiting` (the person's `name` — display name, else the email's local part — and email as `user`, with `remainingMs`, and `aiHolding` while an AI client borrows the device) to everyone, and only to that person `resumable`, `releasedAgoMs`, `waiting.yours` and `waiting.buildId`; `heldBySelf` when another tab of the asker's account holds the device live; and `endedBy` (`name` and email) when someone else took or shut down the device while it waited, kept on every listing until the idle window passes. A shutdown counts only once it is forwarded to the agent, and the countdown is cancelled when the device reports it is down rather than when the shutdown is sent. The dashboard shows a notice for an interrupted session on App Center and the QA page, asks before a teammate takes a device someone is coming back to, and tells the owner who took it when they come back within the idle window. A device waiting for a person is not a candidate for the relay's capacity shutdowns, as a person's countdown is already not one for a lease, and a `device:shutdown-done` that arrives after a boot went out behind its shutdown no longer ends the wait and countdown that boot's session started.
- 66fa54f: A viewer that reconnects to a device no longer wipes the app under test. Every install clears the app's data first (iOS uninstalls, Android clears), and the dashboard sent one on each `device:ready`, which a reconnect produces twice, so a Wi-Fi drop of a second cost the tester the app's state. `app:install` takes an optional `keepIfInstalled`: the relay then answers `app:install-done` itself when it last installed that build on the device, identified by build id and stored path, and joins an install of it already in flight instead of sending a second one. The dashboard sets it on every install after the first one of a session has landed, so picking a device still starts with a clean install. The relay drops its record on a shutdown, a cold boot or a ready that does not say, a full-erase or run-reset boot, and another install; a request joined to an install in flight is answered with an error when its agent leaves. `app:install-done` moves to `RelayOrAgentToBrowser`, since the relay now produces it too.

## 0.31.0

### Minor Changes

- 3f53fb4: An Android emulator streaming over gRPC now turns the way it is held, as iOS simulators do. The agent reports `AndroidChrome.bodyRotation` — how far the emulator's body is turned clockwise — and turns the body a quarter at a time on `input:rotate { direction }` with `adb emu rotate`, from a fresh accelerometer reading on the emulator console. It no longer writes `wm user-rotation lock`: the lock earlier versions set is freed once per AVD (a marker file beside the AVD), and a lock set after that is left alone. A boot that starts the emulator, and a flow run, stand the body upright; any other session joins it where it is held. `AndroidChrome.streamRotation` keeps its meaning, and a touch still means the screen Android draws, so MCP, flows and older dashboards are unaffected. `input:touch:start`/`move` and `input:pinch:start`/`move` take an optional `space: 'frame'`, which says the point is on the video frame as it arrives; the agent turns it by that frame's own orientation, so a viewer drawing the body can send a touch the moment a turn lands instead of waiting for the chrome to catch up. A `direction` never answers with a rotation lock, even while the gRPC stream restarts, and a lock tapflow writes on an emulator without gRPC is freed again by its next gRPC session.

  A flow run also stands an iPhone Duo upright, through its helper.

- 990b959: The iOS agent drives the iPhone Duo simulator (Xcode 27.1). It captures whichever panel is lit and sends that panel's frame, and taps, gestures, typing and the hardware buttons reach the lit panel. It folds and unfolds the device through the posture capability Android foldables already use, and follows a fold or turn made in Xcode's DeviceHub. Input goes through a helper the agent runs inside the simulator (`guest-helper`, Apple silicon). An install without the helper or without `devicectl` leaves the iPhone Duo out of the device list, and a runtime that refuses the helper, or a helper not ready within 60 s, fails the boot with the reason. While a session is open the agent reads the device's panel and orientation every 2 s, slowing to every 6 s once nothing has moved for 30 s.

  `ChromeData` gains `streamRotation` (the device's physical orientation, in quarter turns clockwise), `scaleBasis` and `screenCornerRadii`, and `input:rotate` can carry `direction` instead of `orientation`. All are optional. `scaleBasis` and `screenCornerRadii` are sent only for the iPhone Duo; `streamRotation` and `direction` apply to every iOS simulator.

  A button on the top edge of a device frame is now placed by the rule that matches DeviceHub on the Duo. The only single-panel frame with one is the iPad mini's (6th generation and A17 Pro), whose volume buttons move 5 pt along the top edge, the drawn button, its pressed image and where it can be clicked together.

## 0.30.0

### Minor Changes

- 724835d: An app can be launched with launch arguments and, on iOS, environment variables (#1047). A flow writes `launchApp: { arguments, env }`, and MCP's `launch_app` takes the same two inputs. Arguments are a map of strings, whole numbers, booleans and lists of strings: iOS receives them as `-key value` after the bundle id, which `UserDefaults` reads, and Android as intent extras typed by value. `env` reaches the app's process on iOS and is refused on Android, which has no such channel. A launch carrying either restarts a running app, since a running process has already read its arguments.

  Nothing is dropped silently. One check in `@tapflowio/protocol/launch` refuses the same keys and values at flow load, at the MCP tool, at the relay and at the agent: fractions, keys written with their iOS dash, environment names tapflow's network hook depends on, and launches longer than 8,192 characters. The relay advertises `launch-options` in `agents:listed.features` and refuses arguments for an agent without the `launch-options` capability; clients check the feature before sending, and fail a launch whose `app:launch-done` does not name the applied keys. Run records show argument values and mask env values.

- d5432ce: An app can have launch defaults in `tapflow.config.json` (#1047): `launch.<bundle id>` with `arguments`, `env`, and `envFrom`, which reads an environment value from another variable by name so a secret stays in `.env`. The relay merges them into every `app:launch` for that app (the dashboard's Launch button, MCP `launch_app`, a flow's `launchApp`), key by key with the caller's values winning. An invalid entry, an unset `envFrom` variable, or one naming the relay's own secrets stops the relay from starting; only the commands that start a relay read the section, so `tapflow doctor` and the agent are unaffected.

  Defaults a device cannot take are left out with a warning rather than failing the launch: env on an agent without the new `launch-env` capability (only iOS has it), everything on an agent without `launch-options`. A launch carrying only defaults is marked `defaultsOnly` to the agent, and Android launches without them when no single launcher activity resolves. `app:launch-done.applied` names what reached the app; `RelayClient.launchApp` and `TapflowClient.launchApp` return it, `FlowDriver.launchApp` may resolve to it, run records append the defaults' keys to the `launchApp` step, and MCP's `launch_app` result carries it.

## 0.29.0

### Minor Changes

- 1445649: The dashboard shows the per-Mac boot gate. A person whose boot is held behind another device starting on the same Mac sees "Another device is starting on this Mac. Yours starts next…", from the relay's new `device:boot-waiting` (correlated, with the time the boot goes ahead regardless). The Mac picker no longer recomputes an 80 % threshold: `agents:listed` carries each Mac's `admission` (`booting`, `overloaded`) from the relay's own join gate, so a Mac at high CPU while a device is starting there can still be picked, and the card says a device is starting. On a Mac short of memory the card stays open while it has a device up to rejoin, and the device list marks the ones the relay would refuse (`memoryRefuses`: devices it has not brought up itself).
- c5acd02: `device:lease` asks the relay to choose a device instead of naming one. In one step the relay picks a free device of the platform, or of the build's platform, makes the asker its holder and boots it. It takes a device automation left up first. Otherwise it boots one on the Mac with the most memory left that its boot gate, automation cap and resource checks would let through. Those checks are asked without being recorded, so a Mac passed over is not charged a refusal. A device of automation's on another tier counts as a boot, as the boot itself would judge it.

  It never takes a device in a person's idle countdown (including one an AI client handed back to them), one a person booted, one starting or stopping outside the relay, or one that was up before the relay booted it. The answer is `device:leased`, followed by the boot's own `device:ready` or `device:boot-error` with the lease's `requestId`; a lease that cannot be served gets `device:lease-refused` with a reason and whether waiting can help. `agents:listed` gains `features: ['device-lease']`, so a client can tell a relay that would drop the message.

  `RelayClient` gains `lease()`, which leaves the session again if the join or boot after the choice fails, `canLease()` and a `clientId` option, so the clients of one run are one holder. `AdmissionReason` gains `all-held`.

- c9f1ff8: The relay caps how many devices automation keeps running on each Mac (`TAPFLOW_MAX_AUTOMATED_DEVICES`, default half the Mac's memory in GB, 1–8; an Android emulator counts as two). Each session remembers who cold-booted its device (`lastBoot`), past the holder leaving. An automated cold boot past the cap shuts down the longest-running idle device automation started, once the gate lets the boot through; with none idle it is refused with the new `BootRefusalReason` `host-at-capacity`, which flow-runner and MCP wait out. An automated boot refused for `host-memory-critical` also shuts down one idle automation device, one at a time per Mac. An automation client that joined a device during a person's idle countdown restarts the countdown when it leaves.
- 1e41b29: The relay boots one device at a time per Mac. A boot holds the Mac's slot from the moment it is let through until the device has settled — its CPU flat across three reports, or a cap — because the boot is what slows the other sessions on that Mac. An automated boot (flow runner, MCP) that finds the slot taken is answered with `device:boot-error` carrying `reason: 'host-booting'`. A person's boot is never refused: it waits in the Mac's one reservation, ahead of any automated retry, for at most 60 s. While a boot holds the slot, the `session:start` CPU check is paused for that Mac. `tapflow flow run` waits out a refusal with backoff, letting go of the session while it waits, for up to `--admission-timeout` (600 s). flow-runner exports `retryAdmission`, `admissionRefusalOf` and `AdmissionRefusedError`; MCP's `boot_device` says the Mac is busy and to call it again.
- 64a7bc0: The boot gate refuses new devices on a Mac whose kernel reports critical memory pressure. Agents report `kern.memorystatus_vm_pressure_level` as `agent:resources.resources.memoryPressure` (`normal`, `warn`, `critical`; macOS only, absent elsewhere). While an agent on a Mac reports `critical`, the relay refuses automated cold boots there with `device:boot-error` `reason: 'host-memory-critical'`, and holds a person's cold boot in the reservation as it does behind another boot; the reading lapses 15 s after the last report that said so. `device:boot-waiting` carries an optional `reason` and is sent again when the wait's reason changes. flow-runner and MCP treat any `reason` on a refused boot as a busy Mac, including one they do not know (`AdmissionReason`, `'unrecognised-refusal'`), so a newer relay's reason is waited out instead of failing the run.
- d310508: `tapflow flow run` resets the device before its flows, and `--no-reset` turns that off. `device:boot` takes `runReset: { uninstall, clear }` (app ids), which a relay drops rather than refusing the boot when it is malformed; the agent carries it out after the device is up and before `device:ready`, and reports `runReset: { done, failed }` there as `RunResetItem`s. iOS uninstalls the apps the run will install, clears the files of the rest, waits for `simctl bootstatus` on a cold boot, then resets the keychain, `simctl privacy` grants, pasteboard and simulated location; Android `pm clear`s every named app and clears the clipboard over gRPC. `agent-core` adds `runResetSteps`, `resetApps` and `RESETTABLE_APP_ID`, which keeps an id that is not an app id away from `adb shell`. `RelayClient.bootDevice` now returns what the ready said (`BootOutcome`). Run records gain `device_reset_json` (migration 019), written as `requested` at creation and filled from `POST /api/v1/runs/:id/device` right after the boot; the run page shows it.
- d4055b4: A run can choose which background services an iOS simulator boots with. `device:boot.payload.serviceTier` (`{ name: 'stock' | 'lean' | 'slim', keep }`) asks for a tier; the iOS agent writes exactly that tier's launchd overrides before the boot — reverting the previous one first, so a device a run left slim comes back to a person on exactly the default tier — and restarts a running device that is on another tier. A boot that asks for none gets `agent.lean`'s tier, as before. Each device reports its current tier on register and on `device:ready`, and the relay counts a restart onto another tier as a cold boot for the per-Mac boot gate. `tapflow flow run --service-tier slim --keep push,photos` asks for it; flow-runner exports `parseServiceTier` and `SERVICE_FEATURES`; agent-core exports `sameServiceTier`. `LeanStore.apply` is now private: change a device's tier through `setTier`.
- 486b1d3: The UI tree carries a text field's placeholder as its own field, `placeholder`, and a bare-text selector falls back to it after label. A field with no label and no identifier could not be found by any selector before; `tapOn: "Nickname"` now finds it. The placeholder is the last stage, after a partial label, so a step that found an element before finds the same one now, and it never matches in part. A step that found nothing because the field had only a placeholder now sees it: `assertNotVisible` on that text, which always passed before, now fails while the field is on screen. iOS reads it from `placeholderValue`, which it keeps after a value is typed. The relay's inbound schema lists the field, so it reaches clients. Android is unchanged for now.

### Patch Changes

- fe644c9: `device:ready` carries an optional `payload.cold`: whether this boot brought the device up, as opposed to finding it already running. Both agents report it. The relay's per-host boot gate, in this release, charges a boot by it. Absent means unknown, never `false`.

- 0e18ee1: Follow-ups to service tiers. **The feature list is renamed from `allow` to `keep`** (`serviceTier.keep`, `tapflow flow run --keep push,photos`) before any release carried it: "allow push" read as granting the app a permission. `--service-tier stock --keep ...` is refused, since stock switches nothing off. The run record keeps the tier a run asked for (`serviceTier`, migration 018), and the run page shows it. The dashboard marks a running device a run left slim (**Most services off**) and says in the info card that a restart turns its services back on. `tapflow doctor` counts devices by tier (`on (2 devices: 1 lean, 1 slim now)`). And a simulator whose override marker cannot be read is put back on its plist defaults for every label a tier can touch, instead of having its current overrides recorded as the originals and left off for good: `LeanStore` takes the managed labels as its second constructor argument (`MANAGED_LABELS`).

## 0.28.1

## 0.28.0

### Minor Changes

- 9b68ce4: `session:start` takes `stream: false` from a client that does not read the device stream, and the relay then sends that holder no frames (video or audio); watchers are unaffected. The MCP server always joins this way, and the flow runner does when no stream listener is set before joining (`tapflow flow run` without video recording). An older relay drops the key and keeps sending.
- d17a75f: Watch a session an AI client is driving, read-only. `session:start` gains an optional `clientKind` (`dashboard`, `mcp`, `flow-runner`), which the MCP server and the flow runner now send. A session held by an AI client can be watched by a signed-in teammate through the new `watch:start` / `watch:stop`, answered by `watch:started` / `watch:refused` and followed by `watch:holder-left` / `watch:ended`. The device list names the AI client driving a device (`holder`), and an AI holder's `session:joined` carries `watchUrl`. All additive: an older client is simply not watchable, and an older relay ignores the new messages.
- acaf4dc: A session's watchers get `watch:action`: what its holder did, built by the relay from the input and app commands it passed on (tap or swipe at the gesture's end, key with character keys unnamed, button on release, typing as a character count, launch, install, clear-state, open-url without the URL) and from the holder's optional `session:activity` label. flow-runner exports `activityLabel(step)`, a step's name with typed text, URLs and character keys left out, and `onStep` carries it on a step's start; `RelayClient.activity` sends it. `tapflow flow run` and the MCP server's `run_flow` send one per step. The watch page lists the last 100 and marks taps and swipes on the device.

## 0.27.1

## 0.27.0

### Minor Changes

- 6f9c923: Devices carry an optional `formFactor` (`phone` | `tablet` | `foldable`) from the agent's register to `agents:listed`. The iOS agent reports it from `simctl list devicetypes` (`productFamily`), read once per connect with a timeout; a failed lookup falls back to the last answer, or to none on a first connect. A relay drops a value it does not know rather than refusing the register, and refuses a value that is not a string. The iOS viewer uses it to name an iPad's volume buttons by what they do: iPadOS raises the volume with whichever button is on the right or on top as held, so in landscape the tooltips swap where that differs from the physical names.
- 751fc4b: An Android device whose network state tapflow has never managed to read is reported as unknown, not as online (#667). If airplane mode could not be read when the device booted, or when a network toggle failed before any read had succeeded, the agent answered `offline: false`, so a device someone had taken offline in the emulator's own UI was drawn as on the network. `network:state` now carries a third payload shape, `NetworkUnobserved` (`{ available: false, reason: 'state-unconfirmed' }` with no `offline`), sent on `device:ready` and in reply to `network:set`; the reply to a viewer's re-join stays silent as before. The dashboard draws it as unknown and says the state could not be read.

  **Type-level breaking change.** `NetworkStatePayload` gains the member, so `offline` is `boolean | undefined`: code that assigns it to a `boolean` no longer compiles, and a truthy test reads the new shape as online. Narrow on `payload.offline === undefined`, not on `'offline' in payload`. Android's in-process `networkState()` now returns this payload where it used to throw for a device never observed. A released dashboard (0.20–0.26) draws the new shape as online, which is what it drew for the `false` it replaces.

### Patch Changes

- 2c5b184: `input:rotate` carries an optional target, `payload.orientation` (`portrait` or `landscape`), and both agents go there instead of toggling (#910). A toggle has a memory on each side, and the agent's was reset on every re-register while the device stayed put, so after an agent restart the viewer's undo turned the device landscape and every later press stayed inverted. Rotations are now queued per device, so a held shortcut or a boot racing the first press lands in order, and both agents stand the device upright when a session boots: iOS always, Android only when it is already locked to a turn, so an auto-rotating emulator is never newly locked. An agent without the field toggles as before, and the dashboard still sends its undo only from landscape, so a newer dashboard against an older agent behaves as it does today.
- 57e91d3: A device shutdown that fails now says so (#455). iOS answered a failed `simctl shutdown` with nothing and Android answered a failed `adb emu kill` with `device:shutdown-done`; both now send `device:shutdown-error`, which moves from `RelayToBrowser` to `RelayOrAgentToBrowser`, and when `adb emu kill` fails (or adb has no console for the emulator) Android checks the process table before answering. Both agents also answer a correlated shutdown for a session they hold no state for. The relay now hands a correlated shutdown's answer to the socket that asked when that socket does not hold the session (#567), and tells it the outcome is unknown if the agent goes away for good first. Upgrade the relay before the agents: an older relay drops the agent's new error, so a failed shutdown on an upgraded Android agent goes unanswered instead of being reported as a success.

## 0.26.1

## 0.26.0

## 0.25.0

## 0.24.0

## 0.23.0

### Minor Changes

- e63e410: Foldable devices. Taps now land where you press them on a device whose display is rotated — the emulator's gRPC input takes coordinates in the display's natural orientation, and the viewer normalises against the rotated picture it is showing, so the two axes were swapped on every unfolded foldable. Folded, they also land in the right place: the emulator scales injected touch pixels by its own display size, which stays at the unfolded panel's, so scaling by the panel the guest reports sent every tap 1.92x too far across. A toolbar control folds and unfolds the device, keeping the orientation you were in, and the device frame follows the screen when it changes. A session starts unfolded and upright rather than inheriting whatever the last one left. Screenshots and recordings save the picture on screen rather than the frame behind it — the emulator captures a foldable's panel in its own fixed orientation, so an unfolded device was portrait on screen and landscape in the file, with the cursor overlay a quarter turn from the finger. `PosturableAgent` (`agent-core`) and the `input:posture` / `device:postures` messages carry it, with posture ids and labels owned by the platform so a device that folds differently needs no change outside its own agent.

## 0.22.0

## 0.21.0

### Patch Changes

- 7d8eb4e: **Installing a build works when the relay is not on the same machine as the agent.** It never did. The relay sent the agent its own filesystem path and the agent opened it, which is only true when the two share a disk — so on the topology the guide recommends, a relay on a LAN box with agents on Macs, every install failed. A relay in a container failed the same way for the same reason.

  **And it failed by blaming the build.** `unzip` said `cannot find or open`, the agent threw that away, and what reached the browser was "check this is a simulator .app.zip". The archive was fine every time. The tool's own words are in the message now, and a download that fails is reported as a download failing — the three causes a person acts on differently (a bad archive, a relay that cannot be reached, a transfer cut short) had been collapsed into the one sentence that was wrong for all of them.

  The relay now mints a single-use credential where it has already checked who owns the session, and serves that one build against it. Nothing is added to any token's permissions: an agent still cannot ask for a build it was not told to install, and `tapflow start` — whose agent runs with no token at all — keeps working, which a permissions-based approach would have broken. The agent builds the address from the relay URL it is already connected to rather than from anything the relay claims about itself, because that is the one address known to be reachable.

  A truncated transfer is caught against a size that travels with the instruction rather than against `Content-Length`, which a proxy is free to drop — a check that reads an absent header passes while looking at nothing, and hands on a half a file to be reported as a damaged one. Downloads have a stall timeout, so a half-open socket fails instead of hanging forever and leaving a temp copy of the build behind; the Android install path gained the cleanup it never had. An agent too old to fetch builds is unaffected and installs exactly as before, and the relay says so once in its log rather than guessing whether that agent is somewhere else — it cannot tell, and a check that is wrong in both directions is worse than none.

  `@tapflowio/agent-core` gains `downloadBuild`, and `@tapflowio/protocol`'s `app:install` gains `buildTicket`, `buildName` and `buildBytes` — additive, so an agent that predates them keeps working on the field it already reads. Both are named here rather than left to ride the version bump because a third-party platform built on `AgentRegistry.register()` reads those changelogs, and this is the API it would use to support installs from a relay it does not share a disk with.

## 0.20.1

## 0.20.0

### Minor Changes

- 3f18f70: Gate the dashboard's Full reset toggle on an agent capability instead of the platform string.

  `AgentCapability` gains `full-reset`, `IOSAgent` advertises it, and `SessionInfo` now carries the
  agent's capabilities so the viewer can gate while picking a device — before any session exists to
  join. The old `os !== 'android'` check said "Android cannot" when it meant "this agent did not say
  it can", and got both directions wrong: an iOS agent too old to implement Full reset was still
  offered the toggle, and an Android agent that implements it later would still have it hidden.

- faeaae9: A viewer that reconnects now learns whether its device is on the network (#614).

  `network:state` is produced by the agent, and the relay replays only three things to a re-joining
  browser — so the network toggle had no value to render and would have shown a guessed position. The
  relay now asks the agent to re-read the device, from the same block that already asks for a
  keyframe, and the Android agent answers with an uncorrelated report.

  The relay asks only agents that announce `network-control`, so an agent without the feature — one
  predating this release, say — is never asked and a viewer never has to guess from a silence.

  Caching it in the relay would have been cheaper and wrong: the relay caches only what it can
  invalidate, and airplane mode changes when someone types `adb` in a terminal.

- 4901c8c: Add the wire contract for taking a device under test off the network (#607): `network:set` from the
  viewer, `network:state` and `network:error` back, and a `NetworkControlCapability` beside
  `DeviceAgent` for the agents that implement it.

  This is the contract, and it landed before the platforms so each one had something to build
  against; both of them and the control ship in this same release.

  **`network-control` in `capabilities` claims less than the other two entries do.** `clipboard` and
  `full-reset` are settled facts about an agent's own code, but that string is sent once at
  `agent:register`, before any device is booted or app launched — so it can only mean "this agent has
  the code". Whether the mechanism actually takes is per device and per app, and `network:state`
  carries that as `available` plus a closed `reason`. A single boolean was tried and rejected: with the
  capability gating the control, `available: false` would have been unreachable, and the state it
  describes — conditioned but no longer steerable — would have hidden the only control that could undo
  it.

  `offline` reports the **device**, not the request: one taken offline and then left unsteerable is
  still offline, and saying otherwise would render "online" over a device whose app reaches nothing.
  The payload shape and its reason set live in `@tapflowio/protocol` and are re-exported by
  `agent-core`, the rule that package already follows for `ClipboardErrorPayload`.

- d238c34: Stop drawing a working network control as a dead one (#607).

  `NetworkUnavailableReason` gains `awaiting-app`, for a device whose injection is in place and which
  no app has run under yet. That is not an edge case on iOS — the library is delivered when the device
  boots but can only name its target when an app is launched, so **it is the state every session is in
  until its app starts**, and it is the first thing a tester meets.

  It had been reported as `not-armed`, and that value means something else: nothing was delivered, and
  the remedy it prescribes is a reboot. Rebooting does not help here, and neither does the sentence the
  dashboard drew from it — _"tapflow can no longer change it"_ was wrong twice over. Nothing had been
  armed, so there was no "no longer"; and clicking the control **does** change the device, because
  traffic-level control works in this state. What does not work is telling the app, which is the half
  that needed saying.

  So the control now says what is missing — _"Launch an app through tapflow so it is told too"_ — and
  is drawn as what it is: actionable. It keeps its plain action name rather than the `Retry:` prefix,
  which claims a previous attempt that never happened, and a device taken offline here stays amber,
  because it really is offline.

  **A control tapflow cannot currently steer is drawn as unusable wherever the device is pointing**,
  where before it was drawn that way only at `online` and left washed out at `offline` — the same faint
  rendering that reads as disabled on a button that still works, in another hue. A device whose state
  has not been read yet is untouched by this and stays muted: it has had no attempt, so drawing one as
  a failure claims something that never happened, in the opening seconds of every session.

  That colour says the control is unusable **now**, and deliberately not that the device will never do
  it. The dashboard reads this one member and still ignores the rest of the set, for the reason
  recorded where it ignores them: every Android read failure currently arrives as `unsupported-device`,
  so a rebooting device and a permanently incapable one are indistinguishable here, and nothing the
  dashboard draws may tell those apart. `awaiting-app` is not in that set — an agent emits it only
  about a fact it knows — which is what makes it safe to read alone.

### Patch Changes

- cb04a51: Write the injected library's verdict file atomically, so a healthy app stops reporting that its state could not be confirmed.

  The library wrote the file with `fopen(path, "w")`, which truncates it in place. The agent reads that file on every `state()` call — the relay triggers one on `device:ready`, on a viewer's re-join and after every toggle — so a read landing inside the write is reachable on a session where nothing is wrong, and what it gets is half a file. The reader cannot tell that from a real answer, so the network control reported `state-unconfirmed` for no cause. It now writes beside the target and `rename`s onto it: a reader sees the whole old file or the whole new one.

  The dylib is a committed prebuilt with no recorded build recipe, so `packages/ios-agent/build-nethook.sh` now holds one. Its flags were recovered from the committed binary rather than remembered, and confirmed by a rebuild whose every section matched byte for byte.

  Two things that were invisible now report. `bin/libtapflow-nethook.dylib` is a committed prebuilt, and every test that exercised the network hook injected a _fake_ path — so editing the source and shipping the previous binary was silent. It is now recorded against its sources like the network filter next door, with the difference stated in the guard: a failure here is the contributor's to fix, because no signing key is involved.

  And the library itself had no diagnosis at all. `DYLD_INSERT_LIBRARIES` naming a path that does not exist is ignored by dyld without a word, so a damaged install launched the app unhooked and wrote no verdict — leaving the control asking the tester to launch an app through tapflow, for the whole session, while the app they launched was running in front of them. `tapflow doctor ios` now reports the library, and the agent says so instead of asking for something already done.

- 5e2fcc5: Split the network-control reason set so each member carries a remedy, and confirm that a simulator's rule is actually being enforced before reporting it offline.

  `unsupported-device` now means only what it says — the write was accepted, the read-back succeeded, and the device had not moved. Every other Android failure is `state-unconfirmed`, which a retry may fix. Two iOS members are new: `filter-unavailable` for a Mac that cannot take devices offline, and `enforcement-lost` for enforcement that stopped underneath a device that was already offline.

  On iOS the rule is now confirmed over XPC before the other layers are applied, and a request that cannot be confirmed is refused rather than half-applied — applying the app-facing layers alone tells an app it is offline while its requests keep succeeding. Enforcement is watched while any device is offline, so an outage that used to pass silently is reported instead of leaving a tester signing off on requests that succeeded.

  The dashboard says what to do per reason, stops offering a retry where a retry cannot help, and interrupts rather than re-colouring when a finished check has been invalidated.

## 0.19.0

### Minor Changes

- 87cd901: fix(protocol): app:clear-state must carry a bundleId, and flow-runner's sends are checked against the contract

  `AppClearState` declared `payload?: { bundleId?: string }` — looser than every producer **and** every consumer.
  `mcp-server` and `flow-runner` are its only senders and both supply a string, and both agents answer
  `app:clear-state-error` with `'bundleId missing'` when it is absent. So the declaration permitted a message whose
  only possible outcome was that error, and it compiled. Now `payload: { bundleId: string }`.

  **No in-repo producer changes** — both senders already comply and the dashboard does not send this message at all.

  **`minor`, because it is source-breaking anyway.** `AppClearState` is a published export and this package
  advertises `declare module` re-opening, so adding a required field breaks an out-of-repo producer that omits it.
  None is known to exist, but CONTRIBUTING's table is not conditional on one being known: any breaking change is a
  `major`, relaxed to `minor` before `v1.0.0`. This was written as a `patch` on the strength of the in-repo census,
  which is the wrong question — the census cannot see the consumers the bump exists to warn. Every package in the
  fixed group moves to `0.19.0` with it, which is the signal, not a side effect.

  `flow-runner`'s `engine.ts` no longer reaches `driver.clearState` through `flow.appId!`. `parseFlow` rejects a
  bare `clearState` with no flow-level `appId`, but `runFlow` is exported and does not parse — an embedder can hand
  it a `Flow` built by hand, and the assertion laundered that into `payload: {}` for the device to reject a network
  hop later. It fails the step with a nameable cause instead.

  `flow-runner`'s `RelayClient.send` takes `BrowserToRelay` instead of `Record<string, unknown>`, so its 15
  outbound literals are checked. `mcp-server`'s equivalent was already typed in `7637be3`; this finishes the pair.

  **Zero compile errors came out of it, and that is the honest result.** Every `sessionId` in that file arrives as
  a required `string` parameter, so the root cause that produced 30 errors when the agents were typed (#509) does
  not exist here. The value is regression defence, and `scripts/__tests__/clientOutboundTyped.test.mjs` is what
  carries it.

  That check took two attempts. Its first draft asserted the signature `private send(msg: BrowserToRelay)` — and
  review defeated it with a second helper, `private sendRaw(msg: RelayMsg)`, which passed all seven assertions with
  `tsc` and the package suite green while putting a misspelled type on the wire. Keying on a name is the failure
  `agentSendTyped.test.mjs` had already been through three times. So it now anchors where its sibling does:
  `JSON.stringify` appears once per file and the function enclosing it takes `BrowserToRelay`. Two further gaps
  review found in it are closed too — the file list is derived by inspection rather than hardcoded (the pair it
  started with excluded the **dashboard**, which has the most send sites of the three), and `BrowserToRelay` is
  asserted to still be a union of named messages, because appending `| Record<string, unknown>` to it passed all
  250 static assertions while making every literal in all three files accept anything.

  Two comments corrected while passing through, since a stale reason argues for the thing that was removed:

  - `test-utils`'s `SocketMessage` said its looseness accommodates each importer's richer view of the wire via
    `waitForType<T extends SocketMessage>`. #505 broke that — named interfaces have no implicit index signature, so
    no protocol type satisfies the constraint, and all 25 call sites already violate it invisibly because
    `src/__tests__` is outside the package's tsconfig. The looseness now blocks the richer views rather than
    accommodating them; it stays only because a narrowing nothing type-checks is decoration.
  - `mcp-server`'s AGENTS.md presented its loose _inbound_ as a settled decision. It is a deferral, tracked in
    #512 along with the live defect narrowing would catch.

- 4d4fe13: feat(protocol): `error` is the session-start refusal, and it names the session it refuses

  Closes #512's first finding, and ends a contradiction that sat in two files at once. `GenericError`'s doc
  claimed _"the escape hatch for a failure the relay cannot correlate to a session"_, while
  `SessionStartFailure`'s claimed the reason has **a single producer inside `handleSessionStart`**. Both cannot
  be true.

  The correlation work settled it by removing the general role rather than the specific one. A request naming no
  session is dropped at the relay's door, because answering it would ship a frame whose own required `sessionId`
  `JSON.stringify` erases — and `error` has no `requestId` either, so a caller could not attribute the answer and
  would wait out the same deadline silence costs. With nothing left needing an unaddressed failure, all five
  producers answer one specific join.

  ## What the address buys

  The join waiters in `mcp-server` and `flow-runner` matched `sessionId === undefined || sessionId === mine`, and
  with no such key **the left half was always true** — so any refusal resolved any pending join. Two concurrent
  `connect_device` calls and the first refusal woke the wrong one, reported as a failure that session never had,
  while the one actually refused waited out its deadline, because `dispatch` resolves only the first matching
  waiter. That is the defect; the escape was it.

  ## `extends SessionError`, not a bolted-on field

  The naming check forced the decision the plan had left open. `protocolMessageNames.test.mjs` asserts that a
  session-scoped failure declares `extends SessionError`, and its predicate is exactly this change: `'error'`
  already matched `/error$/`, and it survived only because it had no `sessionId`. Adding the field flips that.

  Joining the family is the honest answer rather than carving an exception: the shape is the base verbatim, and
  the base's own definition — a failure a _session_ is waiting on — is now exactly what `error` is. The check's
  note saying `error` _"cannot be a `SessionError`… that is the member's nature, not an exception"_ described a
  nature this change replaced, so the note is corrected in place rather than worked around.

  ## The name stays `GenericError`

  A first draft leaned toward `SessionStartError`, arguing that a narrowed role was the only chance to remove the
  naming exception. **Review refuted it.** The derivation rule splits the literal and PascalCases it, so `'error'`
  yields `Error` — which shadows the global, and that is the exception's whole reason. `SessionStartError` is not
  the derived name either, so it needs an exception entry just the same; `NAME_EXCEPTIONS.size` stays 6. The
  exception is removable only by renaming the **wire literal**, which this slice does not scope. Renaming would
  have touched every consumer plus `typeAssertions` and bought nothing.

  ## Skew is logged, not hedged

  A client newer than its relay sees unaddressed refusals, which now match nothing — so the join runs to its
  deadline instead of reporting why it was refused. There is no version handshake anywhere in this protocol, so
  the alternative was a fallback, and a fallback here is the ambiguity this work removes. Both clients log once
  per session instead: the same shape and the same reasoning as the input-ack skew record, that logging is not
  matching. Approved as part of the breaking change, in that direction specifically.

  ## What the design review changed

  Eight things, and two of them were premises the plan had asserted rather than measured.

  - **The scope in the program plan was wrong in three ways.** Its table called this slice _"`session:start`/`error`
    echo (#512 finding 1 · #444's seven reply sites)"_. The seven reply sites had **already gone** — the input
    slice's door predicate removed them, so what is left is #444's own body. "Echo" was rejected by the same
    file's decision log, which had already refused a correlator on `error` on the grounds that attaching one
    makes it a different message. And the general role was already dead in code while two comments still claimed
    it.
  - **Three consumers, not one.** The plan said the dashboard's filtering would newly affect
    `DeviceViewer`, `SessionList` and `useAgentSession`. `SessionList` has no session gate at all, and **`error`
    never arrives at `useAgentSession`** — every producer is `sendTo(ws, …)` to the socket that sent
    `session:start`, and that hook's socket only sends `agents:list` and `device:shutdown`. So the filtering
    affects one consumer, and it is a no-op there: no `error` the wire can deliver to that socket will be dropped.
    A planned test for "the dashboard receives another session's error" was deleted — the wire cannot produce it.
  - **`useAgentSession`'s `error` and `session:joined` branches are unreachable**, and `inboundDisposition` named
    it as handling both. Correcting that by _removing_ the name made the table stale in the other direction, and
    the reverse-direction check said so: `at` answers "which files compare `.type` against this", which is still
    true. The name stays and the reachability went into the comment — with what the first attempt got wrong.
  - **Stale prose was in six places, not two — and a second review found five more that the first pass had not
    reached.** The sharpest of the first six is `SessionList`, where three comments justify a serialisation guard
    on `error` carrying no sessionId, and #527 has that list joining before it shuts down as a client-side
    stand-in for a missing server check, so someone deleting the guard on the strength of the old comment would
    unlock the wrong row's badge. The sharpest of the second five is worse, because this change's own headline
    claimed to have fixed it: the retired _"send `error` instead"_ argument was still on `SessionError`, the
    interface `GenericError` now `extends`, 140 lines above the rewritten block — so the contradiction moved
    inside one file instead of ending, and a #444 implementer reading the base was told to do the thing this
    slice removed, with seven line numbers that had drifted onto a `break` and three comments. Two files were
    where the first pass looked; the six places it then found were the ones that mention `error` by name. What it
    did not do was re-read the **paragraph above each edit**, and four of the five survivors were exactly that.
  - **`typeAssertions` needed two edits and a relocation.** One line was in the must-compile section and failed
    under `pnpm --filter @tapflowio/protocol typecheck`, which `tsc -b` does not cover. And the `@ts-expect-error`
    being flipped was the file's **only whole-message excess-property assertion** — flipping it would have retired
    an assertion class as a side effect, so the guard moved to another message instead.
  - **Fixtures the compiler cannot see.** Two `mcp-server` fixtures send `error` through a fake relay typed
    `Record<string, unknown>`; they carried neither `sessionId` nor the already-required `reason` and passed only
    because of the escape. `flow-runner` had **no `error` fixture at all**, so removing its escape was untested in
    both directions — three tests now cover it.

  - **The remaining `msg.sessionId!` count was wrong, and its composition was the misleading half.** A first
    draft of this note said "the eleven left are all agent→browser forwards". There were **twelve**, and four
    were not forwards: `stream:register`, `device:shutdown`, `forwardUnacked` and `handleAckedInput` — whose
    assertion was **dead**, since L5c's door predicate had already narrowed that parameter to
    `sessionId: string`. Removing it leaves eleven, of which eight are forwards and three are request-side
    paths that deliberately carry no address gate. "All forwards" invited the conclusion that the request side
    was settled, while `device:shutdown` sits on it with no ownership gate either (#527). The count and the
    composition are now recorded next to the sites, with an instruction to re-derive rather than trust the
    sentence.

  ## Mutations

  Ten in the author's round, none surviving — and then **four more from review, all four alive**, which is the
  number worth reporting.

  - **`session:joined`'s address held nothing.** Pointing it at `session.deviceId` passed relay 620, ios 382,
    android 263 and the static suite, while **no client could join at all**: both clients match
    `sessionId === mine` strictly and the dashboard's gate drops the rest. This slice added four assertions that
    each _refusal_ names the right session and zero that the _reply_ does — and the reply is the half that was
    already strict, so it had the largest blast radius and the least cover. The agent suites miss it because they
    wait on the type alone.
  - **The mcp skew log's stated reason was free**, and its keying contradicted its own docstring. Adding
    `&& this.waiters.length > 0` passed 81, so nothing held the "recorded whether or not anything is waiting"
    claim — which exists for the refusal that arrives _after_ its join gave up, the one caller who has been told
    "timed out" with no cause. Worse, the record keyed on the literal `'a pending join'`, so it was once per
    **process** rather than once per session: against an old relay the first refused session logged and every
    later one was silent. Keying per session is not available — the frame carries no address and `Waiter` keeps
    its predicate as a closure — and naming one anyway is a guess between pending joins, which is the false
    attribution this slice removes. So it is once per **client**, which is the honest cardinality: an agent is
    per session, a relay is per client.
  - **`flow-runner`'s once-guard was free too.** Its fixture answered a single `session:start`, so "once" and
    "every time" were indistinguishable. The premise that flow-runner already held all three properties was
    two-thirds true.
  - **The gate's new reach over `error` was unpinned in both directions.** Exempting `error` passed all 329.
    Unreachable today because `useRelay` opens a socket per hook, but the unreachability expires with #527, and
    then a foreign `session-not-found` tears down a healthy viewer. Four on the relay's `error` exits — and the fourth, the `join()` catch, **survived at
    first**: it is reached only when `join()` throws for something the two checks above it do not cover, so no
    existing test touched it. Forced with a spy rather than left unpinned, on the rule the previous slice arrived at:
    an address no test can hold is one that will drift.

  Three more on the mcp client survived at first for a subtler reason — the foreign-address test does not exercise
  the `sessionId === undefined` escape, because that half only fires for a refusal carrying **no** address. The
  test that holds it is the unaddressed one, and it holds the skew log and its once-guard too.

- 513b17b: feat(protocol): correlate input acks, and refuse an input from a socket that does not hold the session

  Closes #499. Five requests carry a required `requestId` — the four terminal frames (`input:touch:end`,
  `input:pinch:end`, `input:key`, `input:button`) and `input:type` — and so do the four replies. The four pairs
  already correlated arrive at the speed a person clicks a button; a swipe is dozens of frames, which is why an
  ack that missed its own deadline being consumed by the **next** input's waiter was never a corner case.

  **Opening and move frames carry none, and neither does `input:rotate`.** Nothing acks them, so an id there
  would name a waiter that does not exist.

  ## Required on both sides, and the compiler holds more here than anywhere else in this work

  No producer of these replies sends one unsolicited — `ackInput` fires on terminal outcomes only,
  `ackNoSession` answers a terminal input for a session the agent lost, and the relay answers one it cannot
  dispatch. Six producers of `input:error`, every one behind a request. So both sides are required, unlike the
  lifecycle pair (#521) whose replies have genuinely unsolicited producers.

  That matters concretely: the relay's own `input:error` goes through `sendTo(msg: RelayOutbound)` and the
  agents' through `sendMsg(msg: AgentControlOutbound)`, so omitting the echo is a **compile error** rather than
  something only a test could catch. That is the position #521 could not reach, and it is exactly where the same
  defect had already shipped twice.

  `input:type-error` moved from `AgentToBrowser` to `RelayOrAgentToBrowser`, because the relay produces it now —
  the compiler refused the send until the union said so, which is the rule `relay/AGENTS.md` states.

  ## The eleven input cases became two clauses

  Written into the shared body, the correlator gate would have dropped every opening and move frame with it: no
  swipe, no pinch, no rotation, and nothing said. `correlatedRequestsGated` resolves fall-through by sharing the
  next non-empty body, so it would have read one gate as covering all eleven — the trap `#521`'s own comment
  documents, walked into one slice later. `TERMINAL_INPUT_TYPES` is deleted: the clause labels are the
  definition now, and a second source of truth for "which inputs are answered" is what this work removes.

  ## The sender must hold the session — on every branch, not just input

  Folded in rather than deferred, because it changes this layer's own reasoning: with the check, a foreign
  `input:error` cannot reach the dashboard, so the rule "the dashboard does not correlate" gets a durable reason
  instead of one a later slice deletes.

  Review then found that **input was one branch of ten.** The relay acted on every browser→agent command on the
  strength of the session existing — `clipboard:write` pasting attacker text into the victim's device,
  `clipboard:read` pressing copy or cut on it with the payload landing on _that_ tester's host OS clipboard,
  `session:end` deleting their session. `clipboard:data` has asked the mirror-image question since the bridge
  was written, with the reason beside it; the browser direction had none anywhere. And the hole was already
  documented in-repo: `SessionList.tsx` sends `session:start` before a shutdown purely to work around it, and
  its comment says so.

  So the check now covers the five acked inputs, `device:boot`, `open-url`, `app:install`, `app:launch`,
  `app:clear-state`, `clipboard:read`, `clipboard:write`, `session:leave` and `session:end`. Nothing in-repo
  relied on the old behaviour — every sender joins first, and the dashboard's app, deeplink and clipboard
  senders all live under the component that joins.

  `dispatchTarget` decides it once: session exists, this socket holds it, agent connected. That collapsed three
  conditions spread across seven `case` bodies as two each — with ownership in none of them — so the cases got
  **shorter**. The app-command handlers check ownership directly instead, after the session lookup and before
  the build lookup: the resolver also decides agent liveness, and using it there would move `agent offline`
  ahead of `Build not found`, changing which of two simultaneous problems the caller is told about.

  A refusal is **answered where a waiter exists** and dropped where none does. Answering is the load-bearing
  half: a session that has never acked reports silence as _success_, so dropping would report a command that
  never left the relay as having landed. `session:leave` and `session:end` have no reply, so they are dropped —
  the same asymmetry as the input frames nothing acks.

  `not-session-owner` is its own reason on this set's rule — one reason per thing a consumer must do
  differently — and it is the only member that can promise nothing reached the device, so the first whose advice
  says "retry after joining" without a hedge (#491). Two prose strings behind it (`ownershipRefusal`), because
  telling a caller the session is in use when it is idle steers it off a device it could have had.

  **`device:shutdown` is the one command left out of the ownership gate**, and the blocker is the dashboard
  rather than the relay:
  three of its four senders come from `useAgentSession`, whose socket never joins, so the gate would break going
  back and the unmount teardown. The question is whether that hook should join — #527.

  One diagnosis improved for free: `open-url` answered `'agent offline'` for a session the relay does not have,
  which is the wrong-diagnosis class #492 fixed for `device:boot` and `input:error` and had left here. The
  shared resolver corrected it, and the test that pinned the old prose says so.

  ## A second door predicate: the request must name a session

  CodeRabbit found that `isCorrelated` validated `requestId` only, so a command with no `sessionId` — or an
  empty one, which type-checks and which `mcp-server`'s bare `z.string()` tool schemas let a model produce —
  reached the reply builders and shipped a frame whose **required** `sessionId` `JSON.stringify` erases. Every
  consumer's session gate then discards it, so the caller waits out its deadline with the diagnosis in hand and
  no way to attribute it. `isAddressed` closes it at the same doors, with the same policy: not forwarded, not
  answered, logged.

  **Dropped rather than answered, and the note this contradicts is in this repo.** `SessionError`'s doc said
  "the only correct thing for it to send with no sessionId is `{ type: 'error' }`". That was written before
  requests carried a second correlator, and its own premise refutes it now: `GenericError` has no `requestId`,
  so a caller that receives one cannot attribute it and waits out the same deadline it would have waited out on
  silence. Answering was never the payoff — not shipping a frame that violates its own declaration is, and
  dropping achieves that more cheaply. Widening `SessionStartFailure` to carry an "unaddressed" reason was the
  alternative, and it is what L5d is for: that union's own doc says it has a single producer in
  `handleSessionStart`, so adding a member would make that false while pre-deciding what `error` is.

  Narrowing `dispatchTarget` to `sessionId: string` is what found the doors — exactly four compile errors, then
  the handler signatures carried the rest. **Seven `msg.sessionId!` assertions went away** on the request side
  as a consequence, which is the payoff `SessionError`'s doc predicted. Twelve are left, and reviewing L5d
  corrected the sentence that stood here: they are **not** all agent→browser forwards. Eight are; `stream:register`,
  `device:shutdown` and `forwardUnacked` are request-side paths that deliberately carry no address gate, and
  `handleAckedInput`'s assertion is dead — this slice's own door predicate narrowed that parameter, so the `!`
  counted itself into #444's body while asserting nothing. Still #444, minus one line L5d removes.

  Three places got the predicate and then **had it removed again**, because a mutation showed there was nothing
  observable to hold it with: the unacked input clause, `device:shutdown`, and the two session commands. In each
  the frame is dropped by the session miss anyway, so the gate bought only its log — one line per
  `input:touch:move` in the first case, which is the ~60/s the ownership warn had already been removed from that
  same method for. A line no test can hold is a line that will drift, and the reason is recorded at each site.

  ## The ledger records a _correlated_ ack

  `ackedSessions` gates whether silence is fatal, and it now records `input:done` only when it carries a
  correlator. `strict` licenses one inference — _silence here is an anomaly, not an agent that does not ack_ —
  and for an agent that never carries a correlator, silence at the waiter is **structural**: its acks can never
  match. Recording it would make every input after the first report a failure the agent had no way to avoid.

  Not a provenance question, which is what a first draft claimed: an id-less `input:done` is still the agent's
  word. What it lacks is attribution, and attribution is the waiter's question. Nor is the condition "an id
  _this client_ issued" — that needs a set of issued ids outliving their waiters, and since the late ack is
  precisely the one worth recording, the set would never shrink in a long-lived stdio process.

  The cost lands on agents predating the correlator, and it is not a revert of #457: `mcp-server/AGENTS.md`
  already documented that an agent whose acks never arrive keeps the optimistic path. This widens that
  exemption from "predating the ack protocol" to "predating the correlator". Because there is **no version
  handshake anywhere** in this system, an id-less ack is the only skew signal that exists — so it goes in a
  second set carrying no strictness, logged once per session. Dropped silently, the session would return to
  optimistic reporting, which from an operator's seat is indistinguishable from #457.

  ## Not closed: #517

  `input:keyboard:toggle` stays out, and not for the reason a first draft gave. It **has** a reply on iOS
  (`keyboard:toggled`) with a consumer that sets session state; what is missing is the **failure half** — the
  `.catch` only logs, so the pending flag never clears and the button latches off. Correlating a pair whose
  failure half does not exist leaves it half-correlated, and the missing half is platform-asymmetric, since
  Android's toggle has no device-side effect at all. #517 is the prerequisite.

  ## What the mutation round found

  **26 mutations, none surviving** — reached in three rounds, and what each round found is the story.

  Round one: nine mutations, **five alive** on a green suite. The correlator gate deleted (600 relay tests
  passed), the ownership check deleted (600 passed), both agents' `input:done` echo replaced with a literal,
  `ackNoSession`'s echo likewise, and a `sessionId` fallback added back to the waiter (77 passed). Every one was
  a test the plan had specified and this work had not written — the same blind spot as #521, where fixing the
  fixtures felt like finishing.

  Round two, after six new tests: the two review channels found **four more**, and the sharpest was not a gap in
  coverage but a new failure mode. `flow-runner`'s `tap`, `swipe` and `pressKey` await nothing, so setting their
  minted id to `''` left all 63 tests passing while every frame was dropped at the relay's door — a flow whose
  taps never left the relay reports **PASS**. The old code could not fail that way, because there was no id to
  get wrong. Also unpinned: the `input:error` half of both agents' `ackInput` (worse than a hang — an unmatched
  reply resolves _optimistically_, so a stated device failure reaches the caller as success), `input:type`'s
  correlation on all four producers and both consumers, and an **unheld** session accepting input from anyone.

  Round three: two of the tests written in round two were themselves Potemkin. Both staged a stale reply and
  then asserted the request count — 1 either way, so they passed with the correlator check deleted. Making the
  stale reply an _error_ is what made which reply resolved the call observable. Asserting a property needs the
  mutation that removes it to fail, and counting requests was not that.

  Six more mutations cover the widened gate, including one that collapses the two ownership prose strings into
  one (nine tests) and one that drops `Session not found` from the resolver (four).

  Two things caught by tooling rather than by me. `pnpm exec tsc -b` does not cover
  `protocol/tsconfig.assertions.json`, so four errors there passed straight through my checks until the
  pre-commit hook refused the commit. And lint reported `TERMINAL_INPUT_TYPES` dead the moment the clause split
  removed its last use.

  Promoting the request side hung both agent suites rather than failing to compile: 64 fixtures across
  `IOSAgent.test.ts` and `AndroidAgent.test.ts` send these inputs from inside `JSON.stringify({ … })`, where no
  annotation exists for a compiler to check. Third slice in a row on that surface — worth a rule for the agent
  packages, as the dashboard has, and out of scope here.

- 1ce516f: fix(protocol)!: invert `input:error` — `reason` is required, `message` is optional

  **This is a breaking wire-contract change**, shipped as `minor` because the package is pre-1.0 and
  CONTRIBUTING says breaking changes may land in a minor until `v1.0.0` is tagged.

  `input:error` declared `message: string` required and `reason?: InputErrorReason` optional. The
  package's own AGENTS.md states that split on purpose — `message` is free prose each agent owns,
  `reason` is the closed union consumers branch on — so the field a consumer was **guaranteed** to
  receive was the one it must not depend on, and the one it should depend on could be absent. Every
  consumer carried an unknown-reason branch for as long as that held, and "absence means unknown" had to
  be re-derived by each new one.

  That was the right way to _ship_ it in #490: an agent predating the field omitted it and nothing broke.
  It was never a correct end state, and the prerequisite closed with #492 — the relay used to be the one
  producer sending prose alone.

  ## What it costs

  **No producer had to change.** All six production sites already send a reason, two of them with
  `satisfies InputErrorReason` on the literal. The clients that read it through
  `Record<string, unknown>` are unaffected by the declaration — but the dashboard is a _typed_ consumer
  and did need editing: `message` becoming optional meant it rendered `(undefined)` into a toast, which
  is fixed here with a test on it.

  **What it buys** is an agent outside this repo, which can no longer omit the field, and a consumer
  written tomorrow, which cannot be handed a failure it has no way to branch on. Both absence branches
  stay, and now say why beside themselves: they exist for producers predating the field, which a required
  declaration corrects going forward and cannot retroactively fix.

  `message` is optional rather than removed — it still carries parameterised detail a closed union
  cannot (`unknown key code: KeyFoo`), which is a debug and forward-compatibility field. A structured
  `params` is the honest way to keep that once prose is demoted and is deliberately **not** added here:
  issue #485 is what will say whether a rendered UI misses the variable.

  `InputTypeError` keeps `reason?`, and that asymmetry is deliberate. Its agent-side producers answer
  with prose from a rejected `adb` or pasteboard write and have no reason to give; only the relay sets one.

  ## `SessionError` is now `SessionScoped`, and carries only `sessionId`

  TypeScript cannot narrow an inherited required member to optional, so making `message` optional on one
  member meant moving it off the base — onto each of the nine that keep it required. What is left is the
  one thing all nine share, and the name follows the shape.

  The `extends` is now the only thing stating the family relation, where the shared field pair used to
  imply it. `protocolMessageNames.test.mjs` gains an assertion that each member still declares `message`
  for that reason.

- a669e0a: feat(protocol): correlate device:boot and device:shutdown, with an optional correlator

  The lifecycle pair joins the four already correlated by `requestId` (`screenshot`, `ui:tree`, `clipboard`, the
  app commands). It is the first one whose correlator is **optional on every reply**, and that difference is the
  whole design — `device:ready`, `device:boot-error` and `device:shutdown-done` all have producers that answer no
  request at all, so absence has a real and permanent meaning: _this frame is not the answer to anything_.

  Consumers correlate when the id is present and fall back to `sessionId` + type when it is not
  (`mcp-server`, `flow-runner`). Precisely what that fallback carries is worth separating, because the two
  id-less cases arrive by different routes and only one of them is permanent:

  - **Android's mid-session `device:boot-error`** carries a `sessionId`, so it reaches a client waiter through
    the fallback. There is no request behind it and never will be, so this half does not expire.
  - **An agent predating the echo** likewise, on either reply. This half is compatibility slack.
  - **The relay's `device:ready` replay** does _not_ reach a client at all — it carries no `sessionId`, so the
    comparison ahead of the fallback excludes it, which is the point of the "not satisfied by the replay" test
    in both clients. It reaches the **dashboard**, and it gets there because `'sessionId' in msg` is false, not
    because of anything the correlator or the fallback does.

  What correlation buys on this pair is narrower than the obvious claim, and review caught the first draft
  making the obvious one. It does **not** let two concurrent boots both resolve: the agents answer a
  superseded boot with nothing at all (`bootSeq` returns silently at every checkpoint), so one of two
  overlapping boots times out either way. Both clients' `dispatch` resolves the first waiter whose predicate
  matches and then stops — so on `sessionId` + type alone, that single reply went to the boot registered
  **first**, the superseded one, and the boot that actually happened was reported as a failure. The
  correlator sends the reply to the request it answers. Same one timeout, correct attribution.

  ## What the design review changed

  The first draft made `DeviceReady.sessionId` required and had the relay stamp its replay, then argued the pair
  faced a forced choice: correlate strictly and break every agent predating the field, or keep a fallback and
  let a replayed ready satisfy an in-flight boot. Measured against a real `RelayServer`, that choice was
  manufactured by the draft itself. **The discriminator today is that the replay carries no `sessionId`**, and
  both boot waiters already depend on it — so requiring and stamping it is what deletes the working guard.
  Dropped from this change; `sessionId` on `device:ready` stays optional, and closing #516's deferral is its own
  later slice, which must carry a test pinning the _value_ stamped. There is none: with the stamp mutated to
  `session.deviceId` — a plausible slip on a line whose payload reads `{ deviceId: session.deviceId }` — the
  relay's 591 tests, the dashboard's 317 and the entire static suite still pass.

  The review also found the producer inventory wrong. `AndroidAgent.restartVideoStream` sends
  `device:boot-error` for a video stream that died mid-session and failed to restart, with no `device:boot`
  anywhere behind it. So that message qualifies for an optional correlator **on its own merits**, and the
  consumer that reads it — `DeviceViewer`, the only surface reporting a dead stream — must not gate on the
  correlator at all, or #426's symptom comes back.

  ## Optional means tests are the entire enforcement

  `<Pair>ReplyBody` cannot be built for a field an object may omit: `Omit<T,'sessionId'|'requestId'>` is
  satisfied by an object with no correlator, so the excess-property trick that catches a freshly minted id has
  nothing to bite on. And `scripts/__tests__/correlatedRequestsGated.test.mjs` derives its set from _required_
  declarations, so it does not see this pair — including the position that matters most: **the relay is itself a
  producer of `device:boot-error`**, answering a boot it cannot hand to an agent. An uncorrelated diagnosis
  there is read as unsolicited and discarded, and the caller waits out its deadline instead of failing. That
  exact defect shipped twice from agent code (`open-url:error`, then `clipboard:error` a slice later); here it
  sits where no check can reach, so a relay test holds it.

  Every echo, prohibition and fallback added here was verified by mutation — 23 of them, each failing only the
  tests that claim it: 5 on the relay, 7 across the two agents, 5 on the dashboard, 6 across the two clients.
  Two are worth naming. A _strict_ correlator gate on `device:boot-error` and a mere _presence_ check fail
  **different** tests, which is why both prohibition cases exist. And replacing an echoed id with a freshly
  minted one fails the echo test **and** the absence test — a shape that, one slice earlier, only the first of
  those caught.

  Those 23 shared a blind spot, and review found it: they all probed what the gate does **with** an id, so
  nothing held how ids enter or leave `bootIdsRef`. Four mutations survived the whole suite. The sharpest is
  `bootIdsRef.current.clear()` added to the `device:booting` branch — invited by the comment above it, since
  that is where every other per-cycle record is dropped, and fatal because both agents send `device:booting`
  _before_ the ready answering the same boot. Every real ready is then rejected while `setDeviceReady(true)`
  has already run: spinner cleared, device apparently healthy, app never installed, on the primary
  manual-testing path. The other three: the rebind boot's id never registered (so #426's recovery keeps the
  picture and loses the controls), the `session:joined` cross-cycle clear removed, and `mcp-server`'s
  `shutdownDevice` correlator left off the wire — where `toMatchObject` ignored the absent key and the
  mismatch test still passed against a hardcoded foreign id. All four are pinned now, each by one test.

  ## `DeviceBoot.requestId` is required, and 42 test fixtures said nothing about it

  The request side is asymmetric on purpose, and for a mechanical reason rather than a stylistic one: a
  request passes _through_ the relay, so one door gates and logs every sender at once, while a reply does not
  — the relay forwards it with `JSON.stringify` without inspecting it. Absence also has no legitimate meaning
  on a boot: nothing originates one but a browser. So `device:boot` is the pair's one required correlator,
  which is what puts it inside `correlatedRequestsGated` and makes the door gate reachable. `device:shutdown`
  stays optional because the relay sends that one itself, from its idle timer.

  Promoting it produced no compile error, and the reason is worth stating precisely, because the convenient
  version of it is false. It is **not** that the compiler cannot see the request side: all four `device:boot`
  senders go through a sink typed `BrowserToRelay` (`DeviceViewer.tsx:38`, `mcp-server/src/client.ts:182`,
  `flow-runner/src/RelayClient.ts:126`), so every one of them would have errored. They did not error because
  the earlier hunks of this same commit had already added the ids. The request side is exactly where the
  compiler works.

  What it produced instead was **two hung agent suites**. 42 fixtures across `IOSAgent.test.ts` and
  `AndroidAgent.test.ts` send `device:boot` through a real `RelayServer`; the door now drops them, and each
  test waited for a `device:ready` that never came. None was a type error, and typechecking the test folders
  would not have found them: those literals sit inside `JSON.stringify({ … })` at an untyped `ws.send`, so
  there is no annotation for a compiler to check. Three _documented_ recipes had the same shape and were
  updated too — `ios-agent/AGENTS.md`, `test-utils/src/socket.ts` and `test-utils/AGENTS.md` — because that
  first one is the file the 42 were copied from, so leaving it would hand the next contributor the same
  30-second mystery. The dashboard has a rule against untyped injected fixtures ("not `as never`, not a local
  shape") and the agent packages have no equivalent; worth one, and out of scope here.

  `case 'device:boot': case 'device:shutdown':` was one fall-through clause and is now two. Not cosmetic: the
  correlator on `device:shutdown` cannot be required, because the relay originates that message from its idle
  timer with no browser behind it — so a gate written into the shared body would have stopped the dashboard's
  four senders and the relay's own from reaching the agent, silently, in the one direction nothing replies to.

  `DeviceViewer` correlates `device:ready` only past the line that clears the spinner, which newly rejects a
  straggler ready from an earlier boot cycle — it used to release the current rebind and install on top of an
  install already in flight. It does **not** close the duplicate-install-on-re-join case that branch's comment
  describes: the replayed ready carries no id, so it is still accepted, and it has to be while an agent
  predating the echo answers the same way. Separating those two needs the replay to be identifiable on its own,
  which is the deferred `sessionId` tightening.

- e55371c: **Requires Node.js ≥ 22.** Node 20 reached end of life on 2026-04-30 and no longer receives security patches.

  Three declarations disagreed about what was supported, and none of them matched what was actually run. The manifests said `>=20.12.0`, the documentation said "≥ 20" — meaning 20.0.0 — and CI ran 20 while Docker ran 22 and the release job ran 24. There was also a band that was declared but unusable: every `undici` 7.x requires Node `>=20.18.1`, so 20.12 through 20.17 could not complete a development install regardless of what the manifests promised.

  The floor is now 22 everywhere, and 22 is a version that will be tested rather than merely claimed — CI runs the suite on both 22 and 24. That is the part that had been missing: `>=20.12.0` was declared for a year and never once exercised on 20.12, which is how it drifted below what the dependency tree already required.

  `tapflow`, `@tapflowio/flow-runner` and `@tapflowio/mcp-server` declared no `engines` at all and now do. `tapflow` is the package installed with `npm i -g`, so until now the CLI announced no Node requirement to the people most likely to need it.

  `tapflow doctor` moves with it and reports `Node ≥ 22 required` below the floor. Without that change it would have printed a green check on Node 20 while the package manifest called the same version unsupported.

  Node 22 is supported until 2027-04-30; Node 24 is the active LTS. Containers and the published image now run 24.

- e8b29b8: Check every message the relay receives against the contract, and make the inbound frame a discriminated union

  The outbound direction has been compile-checked since #419 — `sendTo` refuses a message outside its
  union. Nothing checked the inbound direction: the relay's `RelayMessage` was a flat interface where
  `type` was the only required member, so every field it read was optional by construction and every
  field it needed came with a `!`. That is how the two type systems could disagree about the same wire
  field — `format?` in the relay against a required `format` in the protocol — with nothing to report it.

  `@tapflowio/protocol/validate` is a second entry point, imported only by the relay, that parses an
  inbound frame into a discriminated union at the door. It is a parse rather than a cast on purpose:
  narrowing the union with `as` would have turned the relay's one visible `msg.payload as ChromePayload`
  into an invisible `msg.payload`, with the compiler vouching for JSON that arrived over a socket.

  What a user can observe:

  - **A malformed command is refused before it reaches a device, and the caller is told which field was
    wrong.** A `device:boot` with no payload, an `open-url` with no URL, an `app:install` whose `buildId`
    is an object — these were forwarded to an agent before, and the agent's own guard answered if it had
    one. The relay answers now, in the shape that request's waiter reads, so the diagnosis arrives sooner
    and does not depend on which agent is on the other end. A request that has no reply at all is dropped
    and logged with the field that failed. No client shipped here can produce any of these; a third-party
    one can.
  - **A command with no usable session id or request id is refused outright**, including the empty
    string, which type-checks and which an LLM driving the MCP tools could produce. Answering one is not
    possible — the reply's own required fields would be missing, and every client discards such a frame —
    so it is dropped with a log rather than turned into a caller waiting out its deadline.
  - **A key appended to a browser message no longer reaches a device.** Browser-origin frames are
    forwarded as the parse product, so anything the contract does not declare is gone before an agent
    sees it. Agent-origin frames are forwarded unchanged, so a field a newer agent adds still survives a
    relay that does not know it.
  - **Nothing else changes.** Every well-formed frame routes exactly as before.

  `@tapflowio/protocol` gains a `./validate` subpath and, with it, a runtime dependency on `zod` — its
  first dependency of any kind. The main entry is unchanged: still types only, still fully erased by
  `import type`, and it does not reach `zod`. A consumer that imports only `@tapflowio/protocol` gains
  nothing in its bundle and one package in its install.

  Agent payloads are deliberately not validated, and that is a decision with a reason rather than a gap:
  `AgentRegister.platform` is `string` — open, so a third-party platform can register through
  `AgentRegistry.register()` — while `ChromePayload` is a closed two-member union. A platform this
  project promises to support has no valid `session:chrome` variant to send, and refusing one would cost
  it bezel and buttons for the life of the session. The six messages the relay consumes are validated,
  each with a default for every field the relay previously read through a `??`, so an agent older than a
  field keeps working exactly as it did.

- 3f903c8: fix(relay): the session-state replay carries a sessionId, so two of the three can require it

  `session:chrome`, `session:deviceInfo` and `device:ready` were declared `sessionId?: string` while both
  agents stamped the field on every copy they sent. The relay was the only producer that did not: its
  replay of cached session state to a re-joining viewer (`handleSessionStart`) omitted it, and the three
  share one declaration with the forwarded copies, so `optional` was the honest thing that declaration
  could say about two producers that disagreed.

  **The disagreement was the defect.** When this surface was consolidated, two ways to tighten the
  _declaration_ were weighed and rejected. The third option was not considered: fix the producer. The relay
  stamps `session:chrome` and `session:deviceInfo` now and both are required. Closes the Major deferred
  on #503 for those two.

  **`device:ready` is deliberately left optional, and that is the interesting half.** Its `sessionId?` is
  doing correlation work by accident: `mcp-server` and `flow-runner` gate a pending `device:boot` on
  `msg.sessionId === sessionId` with no truthiness escape, so the unstamped replay is invisible to them.
  Stamping it makes a _replayed_ `device:ready` satisfy an in-flight boot — measured on a real relay with a
  silent agent, `boot_device` answers `{booted: true}` having received nothing, where the same harness
  reports still-waiting without the stamp. The replay is cached state addressed to a **join**, not an answer
  to a **boot**, and `readySent` is cleared by nothing while an agent is wedged-but-connected, which is
  exactly when a boot hangs — so the value is stalest precisely when it would be consumed.

  The defect underneath is that leaving a session does not clear its waiters: a _real_ `device:ready` after
  a re-join already satisfies the stale one, so this is pre-existing and stamping only widens the trigger.
  Filed separately. What makes this message tightenable is a request correlator, not another field.

  `minor`, because the two that changed are published exports and adding a required field is source-breaking
  for an out-of-repo producer that omits it. `CONTRIBUTING.md` makes any breaking change a `major`, relaxed
  to `minor` before `v1.0.0`, and that is not conditional on a consumer being known.

  **The dashboard's session gate got stricter as a consequence.** It read
  `'sessionId' in msg && msg.sessionId && msg.sessionId !== sessionId`. The middle check was never what
  carried the replay — the relay omits the key, so `'sessionId' in msg` already lets those through — it only
  ever admitted a key that was _present and falsy_. With it gone, `sessionId: ''` is a mismatch rather than
  a pass. That is defence in depth against the unvalidated-inbound gap (#444), not a live hole: measured, an
  agent-sent `''` never reaches a viewer, because every agent→browser forward resolves
  `sessions.get(msg.sessionId!)` against a `randomUUID` key and breaks on the miss.

  One correction to a reason recorded three times in this package: rejecting the `Omit`-mapping alternative
  was justified by "it breaks `useClipboardBridge`, which reads its replies through `Extract<>`". It does
  not — that hook takes the three replies as named members and says so in its own comment, and its only
  `Extract` is over `ClipboardRequest`, an outbound union the mapping would never touch. The outcome is
  unchanged, since fixing the producer made both alternatives unnecessary.

- 7ad6343: Answer a shutdown the relay cannot deliver, release every session a closing socket held, and let a viewer re-join a session it already holds

  Three defects that share a subject — who holds a session — and none of which needed the question that
  sounds like their root. The root question — **who should be allowed to drive a session** — is answered in this same release; see
  the note titled "A session belongs to whoever opened it". It could not be answered in this slice because the dashboard's four
  senders per tab are four connections, and a socket-shaped owner refuses the tab's own teardown.

  What a user can observe:

  - **A device shut down from an MCP client fails in a second instead of half a minute.** `device:shutdown`
    was the one browser command the relay never answered when it could not deliver it — a stale session id
    or an agent that went away produced no reply at all, and `shutdown_device` reported `Request timed out`
    with no cause after 30 seconds. It now says which of the two happened.
  - **A device list stops getting stuck on "Shutting down…".** The same silence left that row inert with
    both its buttons hidden for the life of the page.
  - **A tester whose browser reconnects lands back in their session instead of being thrown out of it.**
    Re-sending `session:start` for a session the socket already held was answered `session-not-found` — for
    a live session, held by the caller, that the device list reported as theirs two lines later. The viewer
    reads that reason as the agent having disconnected and takes the tester off a session that is fine.
    A re-join is idempotent now: same reply as a fresh join, and the session's cached state is replayed.
  - **Devices no longer stay booted with nobody watching them.** The relay tracked one session per browser
    socket while the relation is one-to-many — `mcp-server` runs a single socket for the whole process and
    joins a session per device. Closing it released only the last one joined; the rest stayed marked in-use
    for the life of the relay, with no idle timer, so their simulators kept running. All of them are
    released now, each with its own idle timeout.

  `@tapflowio/protocol` gains `device:shutdown-error` on the browser-inbound surface. It is relay-produced
  only: neither agent has a failure path that emits a message, so a shutdown that reaches a device either
  completes or times out. Its `requestId` is optional because the request's is — the relay originates
  `device:shutdown` from its own idle timer, and a reply cannot demand a field the request need not carry.

  `SessionManager.join()` returns its two expected failures instead of throwing them. It used to throw both
  as `ValidationError`, which left the caller's `catch` unable to tell an expected refusal from a bug — so
  it guessed a reason, and guessed wrong for the most common one. Nothing in tapflow depended on the throw;
  this affects code outside it that called `SessionManager` directly. `getByBrowserSocket` returns an array
  for the same reason the index changed.

- e84a2ea: fix: enforce union membership in both directions, not just narrowing

  The wire-contract program made every message's **fields** checked and left its **set membership**
  checked in one direction only. Narrowing was held by the compiler and held well — `sendTo` refuses a
  message outside its union. Widening was free: measured on `main`, adding `DeviceBooting` to
  `BrowserToRelay` left `pnpm typecheck` at zero errors and all 294 static tests green.

  ## The copy with the security consequence

  `AGENT_MSG_TYPES` in the relay is a hand-maintained second list of what an agent produces, and the
  door check closes a `browser`-role socket with 1008 for any member. The forwards it guards mostly
  resolve a session from the message and send to _that session's_ browser with no check that the sender
  is that session's agent — `clipboard:*` is the deliberate exception. So an agent→browser message added
  to the protocol and forgotten in that list makes a viewer drivable by anyone who knows a session id,
  with the type union claiming otherwise.

  Measured before this change: dropping `keyboard:toggled` from the set left both suites green.
  `clipboard:data` was held only because somebody had written that one test by hand.

  Types erase, so no runtime array can be derived from a union. What is available is the compiler
  checking two lists against each other, and that is what this adds — as type-level assertions, so a
  violated invariant is a compile error at the declaration rather than a test somebody has to run.

  Three invariants now hold:

  - the relay's `MessageType` covers every protocol literal and invents none. It was missing
    `stream:request-idr` — the exact drift `protocol/AGENTS.md` cites as this package's reason to exist,
    still alive in the copy underneath it;
  - `AGENT_MSG_TYPES` equals what the agent directions declare, both ways;
  - **nothing a browser may send is something an agent produces.** This is the one that catches widening
    without restating 63 literals, and it is the invariant the door enforces at runtime. Not blanket
    disjointness: `device:shutdown` is deliberately a member of both `RelayToAgent` and `BrowserToRelay`.

  ## And the half a type cannot state about itself

  A message declared in the protocol but placed in **no** direction reaches none of the above — it is
  absent from the union those assertions read, so nothing is ever obliged to know it. Types cannot
  enumerate their own declarations, so that one is checked as source text alongside the two facts
  `protocolMessageNames.test.mjs` already checks that way. All 65 declared messages reach a direction
  today.

  `AnyWireMessage` is new and public: the seven directions unioned, so a consumer can assert its own
  list is complete rather than merely correct so far.

- 2317d50: feat(protocol): open-url carries a requestId, and both replies echo it

  First pair of the request/response correlation work. `open-url` requests carry a `requestId` and
  `open-url:done` / `open-url:error` echo it, so a caller matches its own reply instead of matching on
  `sessionId` + message type and taking whichever arrives first.

  Nine request/response pairs correlate that way today, and it is the shared root of #499, #512's first
  finding, and the seven relay reply sites in #444. Three other pairs — `screenshot`, `ui:tree`,
  `clipboard` — already carry a `requestId` and have no such issues. This layer extends what works rather
  than inventing anything.

  **`requestId` is required on the reply, not optional, and the reasoning is worth keeping.** A first draft
  made it optional so that an agent predating the field would not falsify the declaration. Review measured
  that decision and reversed it:

  - Required yields **complete, precise** in-repo compile errors — ten, at exactly the ten production sites
    for this pair, nothing else. L4a's typed agent sends are what make the write side fully covered.
  - Optional needs a static check to replace the compiler, and that check **cannot exist.** Presence is
    checkable; the property is _provenance_ — that the id is the request's. A check built and run against
    the clipboard family (100% correlated today) produced seven false positives, because
    `respond({ sessionId, requestId, ...body })` puts the `type` literal and the id in different object
    literals; and it passed when an echo was replaced with a freshly minted id.
  - Absence would carry **two** meanings wanting opposite handling — "an old agent" and "not a reply at
    all". The relay's `device:ready` replay is a permanent producer of the second, and reading it as the
    first is the `{booted: true}` for a boot that never happened that #516 measured and refused to ship.
  - The repo had already decided this seven times: of the eleven messages declaring `requestId`, seven are
    agent-produced replies and all are required.

  The echo is enforced by a mix, and the mix is worth stating precisely because review measured 13 attacks
  and the type caught 3. **Omitting the correlator is a compile error** — from `requestId: string` being
  required on the reply interfaces, reached through the agents' typed send helper. **A freshly minted id
  written as a literal at the `respond(...)` call is an excess property** — that one is `OpenUrlReplyBody`,
  the reply minus the ids, mirroring `ClipboardReplyBody`. The agents spread `...body` **first** so that a
  body _variable_ carrying an id cannot override the real one; excess-property checking does not fire on
  variables, and an earlier draft had the ids first, which let a wrong id win.

  What the types do **not** cover: the agents' send helper accepts any `string`, so a site that bypasses
  `respond` type-checks. Each agent's echo tests are what catch that, including a **concurrency** test —
  hoisting the correlator out of per-request scope compiles clean, passes every other test, and answers two
  in-flight requests with the second one's id, which is precisely the class this layer removes. So each
  remaining pair needs its own echo tests; this helper does not remove that work.

  There is deliberately **no fallback** to `sessionId` + type. The `fixed` version group locks protocol,
  agent-core, both agents and the relay together, so the in-repo skew window is zero. An `open-url` with no
  `requestId` is dropped rather than answered — by both agents **and by the relay**, which is one policy
  instead of the two an earlier draft had: it answered with `requestId: msg.requestId!`, and that is not the
  `sessionId!` beside it in kind. `sessionId!` feeds a read, so a miss still produces a visible error;
  `requestId!` feeds a write into an outbound frame, where `JSON.stringify` drops the key and ships an
  `open-url:error` whose required correlator is absent — which every correlating consumer then discards,
  turning "agent offline" into a caller waiting out its full deadline. The relay drops such a request at the
  door now — before either branch, so forwarding and answering share one policy rather than two. General
  inbound validation is still issue #444's; this is one required field on one message, whose absence the
  relay can act on locally.

  **A reply from a third-party agent predating this field is dropped the same way** — the dashboard shows no
  toast and `mcp-server` / `flow-runner` wait out 15s. In-repo that cannot happen (the `fixed` group), but an
  independently installed older `mcp-server` or `flow-runner` will time out `openUrl` against a current
  relay. That is the upgrade note for this release.

  Two additions from an earlier draft were **removed** after review measured them inert: a `RequestReplies`
  / `ReplyOf` mapping with zero consumers repo-wide (deleting it left `tsc` and all 255 static assertions
  green — exactly the unenforced-mapping property its own doc comment criticised), and `OpenUrl` in
  `RelayToAgent`, whose stated reason was false: neither agent consumes that union, both still read a
  hand-written inbound literal, and removing the member changed nothing. They come back when a second pair
  needs them and something checks them.

  **Routing is unchanged and this does not fix it.** Replies are still delivered to whichever socket holds
  the session rather than to the requester, so an `mcp-server` deeplink on a dashboard-held session now has
  its reply dropped silently by the dashboard instead of toasted as a lie. Correct at both endpoints, still
  misaddressed in the middle — the relay already keys replies by `requestId` for `screenshot` / `ui:tree`
  via a pending map, and the same shape would fix it.

  **The dashboard was a producer nobody had counted, and correlating it fixes a live bug.** It sends
  `open-url` from `DeepLinkDialog`, and `DeviceViewer` toasts the reply — but a reply does not go to whoever
  asked, it goes to whichever socket holds the session, so the viewer was showing "Deeplink opened" for
  `mcp-server`'s deeplinks. The viewer mints and records the id now and toasts only its own. The id comes
  from `getRandomValues`, not `crypto.randomUUID`, which is secure-context only and therefore absent on the
  plain-HTTP LAN deployment that is tapflow's primary path.

  Also: `open-url` had **no test on the iOS side** — the whole change passed that suite because nothing
  exercised the handler, and `SimctlWrapper`'s test double had no `openUrl` at all. Both agents now cover
  the echo and the drop.

- 760e27a: feat(protocol): the app commands carry a requestId, and the relay carries it across a rebuild

  `app:install`, `app:launch` and `app:clear-state` now correlate by `requestId` like `open-url`, so a caller
  matches its own reply instead of matching on `sessionId` + message type and taking whichever arrives first.

  **Two of the three are not forwards, and that is the new part.** `open-url` was re-serialised whole, so the
  correlator rode along for free. `app:install` / `app:launch` arrive carrying a `buildId`, and the relay
  looks up the build and sends the agent a **different message** — so the id has to be copied across the
  rebuild or the agent's reply, which the relay forwards without inspecting, cannot be attributed to
  anything. `AppInstallToAgent` / `AppLaunchToAgent` declare it required, which makes _dropping_ the copy a
  compile error.

  **The reply direction is held entirely by tests, and the first version of this change had none of them.**
  Review made both relay `fail()` closures, the clear-state error exit and all six agent `respond` helpers emit
  a fabricated correlator, and every suite held its baseline exactly. A wrong echo is worse than a
  misattribution now that consumers gate strictly: the dashboard discards the reply and nothing clears
  `installing`, so the Launch control never appears, and the MCP caller burns its full deadline. There are
  assertions on all nine relay error exits, echo tests per pair on both agents, six concurrency tests (the
  mutation that hoists the correlator out of per-request scope was invisible to everything else), dashboard
  tests for both gates, and `mcp-server` tests that fail if the predicate reverts to `sessionId` — which it
  could, silently, before.

  **Nothing type-checks that the copied value is the request's**, and that is not for want of trying. Four
  candidate guards were built and broken: a branded `CorrelatedId` is laundered by any cast to the brand,
  because a brand names a _kind_ while provenance is a property of the _instance_ and TypeScript has no
  value-dependent types; a generic `Omit`-body helper does not compile without a cast of its own, which is
  worse than the literal it replaces since a literal at least gets its whole shape checked. So the reply side
  keeps its `<Pair>ReplyBody` — worth it there, with ~20 literal sites — and the request side is held by
  tests, one per handler, asserting the forwarded id is the one that came in.

  **`device:shutdown` was in this slice and came out.** It had no error type at the time (#542 added one
  later in the same release), and two properties this shape cannot express: the relay **originates** one itself when a browser socket closes (`DeviceShutdown` is a
  single interface shared by both directions, so a required correlator would force the relay to invent an id
  for a request nobody made — exactly what the door checks exist to prevent), and `device:shutdown-done` is
  consumed by `SessionList` as a **device-status broadcast** rather than as a reply to its own request. That
  second property is why `device:ready` was carved out too, so the two go together into the slice that
  decides what a relay-originated request and a dual-role reply mean. It also cannot have a meaningful
  concurrency test — the agents' shutdown handler returns early once state is gone, so a second request
  produces no second reply to correlate.

  **An agent older than this field strands the command, and that is the upgrade cost.** The earlier draft
  argued the skew window is zero because the packages share a `fixed` version group — but `fixed` makes them
  _release_ together, not _install_ together, and the agent runs on a tester's Mac installed separately from
  the relay. Such an agent's `app:install-done` has the key absent, the dashboard discards it, and "Installing…"
  persists with no Launch control. For `open-url` last slice the same skew cost a toast; here it costs the
  primary manual-testing flow. The relay's door checks log now, since otherwise all three hops are silent.

  **Door checks, one policy per request**: an uncorrelatable request is not forwarded, not rebuilt and not
  answered, since every reply these produce declares `requestId` as required. They go through a type
  predicate rather than a bare `typeof`, because a bare check narrows the property and not the object — the
  handler call would not compile — and because narrowing does not survive into a nested function, so a
  `fail()` closure built after the check sees `string | undefined` again, whose shortest fix is the
  `msg.requestId!` that was removed for `open-url` in the previous slice.

  `clipboard:read` / `clipboard:write` get the same door check, and `clipboard:error` stops asserting
  `msg.requestId!`. Not part of this slice's pairs — clipboard has carried a required correlator since it was
  written — but it had the identical defect, and leaving it would have made this change's own claim of one
  policy at the door false the moment it landed.

  The dashboard mints and records ids for its install and launch, like it does for deeplinks, so an
  `mcp-server` install on a session this viewer holds no longer flips its install state. The relay delivers a
  reply to whichever socket holds the session, not to whoever asked.

  One thing this does **not** cover, stated because "every exit carries the request's id" would be false: a
  throw out of the build lookup — SQLITE_BUSY, a closed database, I/O — unwinds to the message-loop catch and
  answers nothing at all. Pre-existing and unchanged.

### Patch Changes

- a5466b9: refactor(protocol): declare the agent→relay direction, and type every agent send

  An agent's outbound literal was the one part of the wire contract no compiler could see. The relay forwards
  replies with `JSON.stringify(msg)`, so nothing typed ever re-creates them, and each agent handed its literal
  straight to `ws.send`. #489 (an agent answering nobody) and #490 (a missing `reason`) both came out of that,
  and `scripts/__tests__/inputErrorReason.test.mjs` exists because a script had to stand in for a compiler.

  Seven message types were declared nowhere: `agent:register`, `agent:resources`, `screenshot:done`,
  `screenshot:error`, `stream:register`, `ui:tree:response`, `ui:tree:error` — the last undeclared direction.
  They are now `AgentToRelay` and `StreamToRelay`, and `AgentControlOutbound` is what the agents' typed send
  helpers take.

  `stream:register` is its own direction rather than part of `AgentToRelay`, mirroring `RelayToStream`: the
  relay assigns the role `'stream'` from it, not `'agent'`, so folding it in would make the union's name
  disagree with the runtime role — and would let a control socket claim to be a session's stream socket once
  inbound is narrowed by role.

  ## Two helpers, and why not one

  ```ts
  private sendMsg(msg: AgentControlOutbound): void { this.ws?.send(JSON.stringify(msg)) }
  private sendOn(ws: WebSocket, msg: AgentControlOutbound): void { ws.send(JSON.stringify(msg)) }
  ```

  `sendOn` takes the socket **as an argument**. Seven call sites sit behind an entry guard (`if (!this.ws)
return`) and are therefore compiler-proven non-null; reading `this.ws` inside a helper — or asserting it with
  `!` — would make those guards optional to the compiler and turn deleting one from a compile error into a
  runtime `TypeError`. One of them has a test whose subject is the window that guard covers.

  ## What the compiler found once it could see

  - **30 sends passed an optional `sessionId` into a field declared required.** The agents' dispatcher took
    `{ sessionId?: string }` while every message it dispatches is session-scoped. It now takes a required one,
    with the check moved to the socket boundary — a message with no `sessionId` did not come from the relay's
    forward path, which resolves the session before forwarding.
  - **`requestId` was read as optional in the clipboard cases and required in the screenshot and ui:tree ones**,
    for the same wire guarantee, in the same file. Now consistent. It is still an assertion about unvalidated
    JSON, as the other two always were; that is #444.
  - **The clipboard `respond` helper took `object`**, so all three clipboard replies were unchecked. Typed with
    `ClipboardReplyBody`, which is `ClipboardReply` minus the ids the helper merges.

  **Twenty-five `msg.sessionId!` assertions went away as a consequence**, along with the now-unreachable
  `if (!sessionId) return` inside each agent's `ackNoSession`. That is the same payoff #444 is after on the relay
  side, arriving here first: once the declaration is required, the assertion has nothing left to assert.

  `screenshot:error` and `ui:tree:error` are the first `*-error` messages that do **not** extend `SessionError`.
  They are request-scoped — the relay resolves them by `requestId` alone — and the convention check names them,
  which draws the family's boundary rather than widening it. `SessionError` is for a failure a _session_ is
  waiting on.

  Their `sessionId` is **required**, like every other producer field. A draft made it optional on the grounds
  that the agents pass through an optional id; that was true when written and false by the end of this change,
  which required it on both dispatchers. A field weaker than every producer describes a message nobody sends —
  and here it would also have removed the one field a symmetric ownership check could read, since the clipboard
  replies beside these verify `session.agentSocket === ws` before resolving and these two do not.

  The agents' helpers take `AgentControlOutbound = AgentToRelay | AgentToBrowser`, **not** a union that also
  includes `StreamToRelay`. An earlier draft merged all three, which handed back the exact hazard the direction
  split exists to avoid: `case 'stream:register'` calls `setStreamSocket(session.id, ws)` with no role gate, so a
  control socket that could type-check that message could take over the session's video path.

  `UIElement`, `UIElementRole` and `UIElementFrame` moved from `agent-core` to `protocol` — `ui:tree:response`
  cannot be typed without them and protocol is a leaf that cannot import agent-core. `mcp-server` had a
  hand-written mirror with a comment saying so; it is now a re-export.

  `scripts/__tests__/agentSendTyped.test.mjs` asserts nothing goes around the helpers, and it matches
  **serialization** rather than any spelling of `.send`. Three drafts keyed on `this.ws` were bypassed in review
  by renaming the socket — `streamWs.send(JSON.stringify(…))` walks past them, and that is not hypothetical:
  `streamWs` is in scope in `startBinaryStream` and the relay dispatches a text frame from a stream socket
  through the same agent cases. A commented-out copy of the canonical helper also satisfied the positive
  assertion while the real one took `msg: object`, leaving all 66 of that agent's sends unchecked with the check
  green. Both are closed, and a file in the agent packages that writes to a socket _and_ serializes now has to
  be listed with a reason.

- d63811f: fix: a screenshot's format is what the bytes are, not what was asked for

  An Android screenshot requested as JPEG came back as **PNG bytes labelled `image/jpeg`** (#508).
  `AdbWrapper.screenshot()` runs `screencap -p` and takes no format argument, so Android always produces
  PNG — but the reply echoed the _requested_ format, and the relay turns that field into the HTTP
  `Content-Type`.

  ## The part that is not cosmetic

  `mcp-server`'s `getImageDimensions` picks a parser **by format**. Handed PNG bytes and told they are
  JPEG, it scans for a JPEG SOF0 marker; in a few hundred KB of IDAT a stray `ff c0` is close to certain,
  so it returned a **wrong** width and height. Those numbers go into the response text the LLM reads and
  hands back as `tap`'s `screenshotWidth` / `screenshotHeight`, which are its divisors — so the tap lands
  somewhere else on the screen. The usual reassurance that decoders sniff magic bytes and render anyway
  does not apply here: this format is not deciding how to render, it is deciding how to measure.

  ## What changed, and what each edit is worth on its own

  - **`protocol`** now says what the request's `format` means: a **preference**, not a requirement. That
    asymmetry is the platform contract rather than slack — `DeviceAgent.screenshot()` takes no format
    argument, so no agent was ever asked to honour it. iOS happens to (`simctl io … --type`), Android
    cannot, and a third-party platform registered through `AgentRegistry` is free to produce whatever it
    can. Only `ScreenshotDone.format` describes an outcome, and even that is a claim.
  - **`android-agent`** answers `format: 'png'` unconditionally, because that is what it produced. On its
    own this fixes **no in-repo consumer** — it makes the HTTP `Content-Type` honest for anything reading
    the REST endpoint directly, and makes protocol's declaration true.
  - **`mcp-server`** reads the magic bytes instead of the request. This is the edit users feel, and it
    works against an agent that has **not** been upgraded — agents are separate processes on separate
    release lines and this protocol has no version handshake, so a self-hosted install running an older
    Mac agent is the ordinary case, not an edge one. When the format differs from what was asked for, the
    response says so; when the bytes match neither signature it falls back to the request and says that
    too, rather than presenting a guess as a reading.
  - **`relay`** logs a mismatch between the bytes and the agent's claim, and **does not overwrite it**.
    Correcting the field there would make the relay the authority on something only the agent can know,
    which is a contract change where this is a drift detector. It costs four bytes of a buffer the relay
    had already decoded. Without it the consumer-side sniff would hide a lying agent forever — #508 was
    found by a person noticing, and nothing reported it.

  The MCP `screenshot` tool keeps its `format` parameter: dropping it is a change to a published tool
  schema, and it is a working feature on iOS. Its description and the docs now name the platform
  difference.

  Not addressed: `relay/src/types.ts` keeps its own `format?: 'png' | 'jpeg'` while protocol declares it
  required — the drift that package exists to remove, and a separate slice.

- 42987e1: refactor(protocol): complete the browser-inbound surface by direction, and delete the dashboard's hand-copy of it

  A browser receives 28 message types. `@tapflowio/protocol` declared 17 of them — one of which does
  not go to a browser at all — and the dashboard declared its own copy of 24 in `lib/types.ts`. The
  twelve an agent sends were in neither, because the relay forwards them with `JSON.stringify(msg)` and
  so nothing on its typed send path ever mentions them.

  The two copies had drifted in four places, and nothing reported any of it: three error types were
  `sessionId?` in the dashboard against protocol's required, `session:joined.capabilities` was optional
  against required, four members were declared with no `sessionId` the wire always carries, and four
  more were missing outright.

  - `AgentToBrowser` — the twelve forward-only messages, shapes derived from both agents' send literals.
  - `RelayOrAgentToBrowser` — the ten with both producers, declared **once** and referenced by both
    directions rather than written into each. `device:ready` carries `sessionId?` here because the two
    producers genuinely differ: both agents stamp it, and the relay's replay to a re-joining viewer does
    not. (`session:chrome` and `session:deviceInfo` were in the same position and are required now — the
    relay stamps them; see the entry for that change.)
  - `BrowserInbound` — what a consumer should use. The dashboard's `RelayMessage` is gone; view code
    imports this.
  - `RelayToStream` — `stream:registered` goes to an agent's stream socket, not a browser.

  `scripts/__tests__/browserInboundRouting.test.mjs` now compares the relay's forward case labels
  against `AgentToBrowser` in both directions, because no compiler can: a forwarded message is never
  constructed by the relay, so `sendTo(socket, msg: RelayOutbound)` does not see it.

  Two silent drops surfaced once the dashboard read the real union. The clipboard bridge had declared
  its own `{ type: string; payload?: unknown }`, wide enough that a `clipboard:write-done` answering a
  read parsed as "no text" and cancelled the claim with nothing said; the same for `clipboard:data`
  answering a write. Both now report. Five test fixtures were also sending a `device:booting` with no
  `sessionId` — a message the wire does not produce, and one that bypasses the viewer's session
  scoping; they compiled because the injection ended in `as never`.

- 17a7484: fix(dashboard): tell the second tester the device is in use, and make an unhandled message a compile error

  `Session busy` reached the viewer and did nothing. The relay sends it when another browser socket already
  holds the session, so **two testers opening the same device** — the likeliest collision in a product whose
  premise is that the whole team opens a browser — left the second tab waiting on a `session:joined` that
  cannot arrive.

  Nothing reported it, because from the outside `error` _was_ a handled type. The viewer branched on the
  free-prose `message` and covered two of the three wordings the relay sends.

  `error` now carries a closed `reason` — the same split #491 gave `input:error`: `message` stays prose the
  producer owns, the machine field is closed. **Required here, unlike `InputErrorReason`**, because that
  one's producer set is open by design (a third-party platform registers through `AgentRegistry.register()`
  and may predate the field) while this one has a single producer: the relay, at three sites. So `sendTo`
  enforces it. The viewer switches on `reason` exhaustively, and a fourth reason is a compile error instead
  of another silent case.

  `busy-elsewhere` and `mac-overloaded` are dashboard-local stop reasons rather than new
  `SessionTerminatedReason` values, because in both cases the session is **alive** — widening the protocol
  vocabulary would let `session:terminated` carry a reason it can never mean. The copy record is keyed on the
  union, so it forced both wordings.

  The busy wording deliberately does **not** name another person. The relay answers `session-busy` whenever
  the session's browser socket still reads OPEN, and the commonest cause is the tester's _own_ previous
  socket: a sleeping laptop reconnects in 2s while the relay takes up to a heartbeat (30s) to notice the old
  one died. "Someone else is testing this device" would be false in exactly the case the viewer's own comment
  calls routine. Relatedly, the relay now checks occupancy _before_ the resource gate — with both true, the
  tester was told to pick a different Mac while the real reason went unreported — and skips the check for a
  socket re-joining the session it already holds, which is what `SessionList` does before a shutdown.

  `agent-resources-exhausted` also gained an exit. It only toasted, and the relay `return`s after sending it,
  so the tab sat on "Starting device…" indefinitely: making `reason` required stopped a case from being
  unhandled without making the handled cases _end_.

  **`SessionList` was dropping `error` too**, and the same shape of bug: `handleShutdown` sends
  `session:start` on its own socket, a refused join is answered there, and `device:shutdown-done` — the only
  message that clears `shutting` — never arrives. The badge read "Shutting down..." permanently and the gate
  on it hid both buttons, so the row went inert.

  ## The layer this belongs to

  Browser-inbound is 28 message types; the dashboard handled 22 and dropped 6. The three reasons for
  dropping — handled elsewhere, deliberately ignored, nobody wrote it — were **indistinguishable in code**,
  since all three look like an absent branch. `lib/inboundDisposition.ts` states one per message under
  `satisfies Record<BrowserInbound['type'], Disposition>`, so a message added to the wire breaks the file
  until someone picks a category. Measured: adding one produces `TS1360` at the table.

  Deriving the _reachable_ subset and obliging only that was designed and discarded, and it is the obvious
  idea, so both reasons are recorded in the file: `send()` is shared by four sockets that each open their
  own WebSocket, and a reply does not go to whoever asked — the relay forwards to whichever socket holds the
  session now, so "we never send `input:type`" is true per session, not per socket.

  Also corrects a false comment: `DeviceDetails` was documented as "what the viewer shows in its info card".
  Nothing reads it — both agents send `session:deviceInfo` and the relay replays it, while the viewer takes
  device name and OS from `agents:listed`. It stays on the wire because third-party agents send it.

- b5ea86d: feat(protocol): give `input:error` a machine-readable `reason`, so a caller can tell "retry" from "reconnect" from "never"

  `input:error` carried a human-readable `message` and nothing else, so three different situations
  arrived looking identical: an input that would land if retried in 200ms, one that needs a reconnect,
  and one that will never work. With nothing to switch on, a caller could only give up or blindly retry.
  (This is not the same gap as `mcp-server`'s optimistic timeout fallback, which fires when no ack
  arrives at all — that is #457.)

  `InputErrorReason` is a closed string-literal union in `@tapflowio/protocol`, and the set comes from
  **what a consumer must do differently** rather than from how many internal states an agent has. iOS
  has one input path; Android has three. Each agent maps its own states onto the smaller set, so the
  wire contract stays the same size while the platforms stay different.

  - **`channel-starting` is the reason that had no name.** iOS's input helper needs a measured
    186–247ms after spawn before an injected frame reaches the device, and `device:ready` can arrive
    inside that window — so a caller tapping as soon as a boot returned was told the channel was gone
    when it was merely coming up. It now says so, and says to retry.
  - **A refusal from a healthy channel is no longer reported as a dead one.** iOS's gesture-ownership
    guard answers `no-gesture`, which carries its own advice: the message was well-formed and the
    channel may be fine, but _this_ frame can never land, so the caller opens a new gesture rather than
    retrying or giving up. Ownership is checked before readiness, because a gesture whose opening frame
    was refused inside the start-up window owns nothing — reading readiness first told that caller
    "never retry" for the very case `channel-starting` exists to serve.
  - **iOS answers a terminal input for a session it lost state for** (#489), where all four terminal
    handlers used to return silently. Nothing answered, so the caller waited out its own timeout — and
    MCP's fallback reports that as success. Both agents now map it to `channel-unavailable`. Opening
    frames stay silent, since nothing is waiting on them.
  - **`message` stays free prose.** That is what lets iOS keep `unknown key code: KeyFoo` while adding
    `reason: 'unsupported'` — the machine field is separate, so parameterised wording survives.
  - `mcp-server` includes the reason in the error it raises. Acting on it — retrying `channel-starting`
    rather than failing, and dropping the optimistic fallback for reasons that say never retry — is
    separate work.

  The field landed **optional**, so an agent that predates it omits it and nothing breaks; absence means
  _unknown_, never _fine_, and a consumer meeting an unfamiliar reason must treat it as
  `channel-unavailable`. Making it required is the breaking step, and **a later slice in this same release took it**: as of v0.19.0 `reason` is required and `message` is optional. The paragraph above describes the field as it landed, not as it ships — see the root changelog for the upgrade-together note. There is
  deliberately no shared message table: one would be a runtime value, and the protocol entry point has
  to erase under `import type` so it never reaches the dashboard bundle.

- ef2dac8: refactor(protocol): give every wire message a name

  58 messages were anonymous members of a union, which meant two things could not be done. A single
  message could not be referred to — consumers reached for `Extract<Union, { type: 'x' }>`, one of them
  needing `extends { payload: infer P }` to get at a payload. And shared structure had nowhere to live:
  eight session-scoped failures carry the same `{ sessionId, message }` contract with no place to say so,
  and the comment explaining it floated above a union line.

  Each message is now an `export interface`, and the unions are unions of those names.

  - **`SessionError`** — the eight session-scoped failures extend it. Not for DRY (two fields) but so
    that "this is a failure addressed to a session" is something a reader and a check can see, and the
    contract note has a home. `error` does not inherit: it has no `sessionId`, which is the whole point
    of that member.
  - **Direction suffixes where a literal means two things.** `app:install` and `app:launch` travel in
    both directions with _different_ shapes — the browser sends `buildId`, the relay resolves it and
    sends `payload: { filePath, bundleId }`. Naming forced the split: `AppInstallToRelay` /
    `AppInstallToAgent`. `device:shutdown` is identical in both directions, so it is one interface both
    unions reference, which now says out loud that the relay forwards it untouched.
  - `GenericError`, because `Error` would shadow the global.

  **Names were derived from the `type` literals mechanically, not typed by hand.** The conversion's real
  hazard is a copy-paste that leaves two interfaces holding each other's literal, and `AgentToBrowser`
  has seven members whose shape is identical apart from the literal. A type-level equivalence check
  cannot see it — a union is a set, so which name owns which literal is not part of the comparison, and
  the routing check compares membership, so the literal set is unchanged. Measured: the swap produced
  zero errors from the nine equivalence assertions.

  So `typeAssertions.ts` carries one binding per message (`_InputDone: InputDone['type'] = 'input:done'`),
  and `scripts/__tests__/protocolMessageNames.test.mjs` asserts every message has one — plus that the
  eight failures declare `extends SessionError`, which no type can state about itself because every
  object with `{ sessionId, message }` is assignable to it.

  The conversion itself was proven with `Equals<Union, UnionOld>` against verbatim snapshots and then
  deleted along with them; that net was for the conversion window, not for keeping.

  **Two properties were given up, neither visible to that proof.** A named `interface` has no implicit
  index signature, so a message is no longer assignable to `Record<string, unknown>` — nothing breaks
  today because the three such sinks in this repo only ever receive fresh object literals, and the fix
  when one needs a typed value is to type the sink rather than widen the message. And an `interface` can
  be reopened by a consumer via `declare module`, which an anonymous union member could not. Both are
  recorded in `packages/protocol/AGENTS.md`.

- b459157: refactor(protocol): wire payload types are declared once, and a check keeps them that way

  Every wire payload type was declared separately in three to five packages, and they had drifted **in
  both directions**: `@tapflowio/protocol` was missing the `payload` field on `clipboard:error` that both
  agents send and the viewer reads, while the dashboard's `session:chrome` declaration was missing three
  fields its own `DeviceViewer` reads. Nothing checked either side, which is the situation
  `@tapflowio/protocol` was created to end — it had been half done.

  Protocol now owns them and everyone else imports: `ChromeData`, `ChromeButton`, `ChromeRect`,
  `AndroidButton`, `AgentResources`, `SessionInfo`, `Point`, and `ClipboardErrorPayload` (which moves out
  of `agent-core`, since neither the dashboard nor `mcp-server` can reach that package). `agent-core`,
  `flow-runner` and the relay re-export the names they published, so no consumer of those packages
  changes — including third-party agents built on `AgentRegistry.register()`.

  Three shapes were also the same thing under different names, which is how the duplication survived:
  protocol's `DeviceSummary` was `AgentDevice` in the dashboard and `DeviceInfo` in `mcp-server` and
  `flow-runner`, and that last name collided with the relay's own `DeviceInfo`, which is a _different_
  shape. `DeviceSummary` is now the one name; `flow-runner` keeps exporting `DeviceInfo` as an alias
  because the CLI imports it.

  **The comments moved with the types, and that mattered more than the types.** `ChromeData`'s fields
  were described accurately only in `ios-agent`, which produces them: the viewer lays out against an
  _expanded_ composite canvas (the device frame grown by the button margins), and protocol's copy said
  `compositeWidth` was "full PDF width including devicePadding" — a different quantity. Deleting the
  producer's declaration would have deleted the only correct description of the coordinate space three
  viewers compute against. Protocol's fields now carry it, with the two spaces named explicitly.

  A new check (`scripts/__tests__/protocolPayloadTypes.test.mjs`) fails if any package re-declares a
  protocol payload shape. It matches on **field sets, not names** — the inventory that planned this work
  grepped for names and missed two of the five copies of one shape for exactly the reason above, so a
  name-scoped check would have passed with all five standing and would be bypassed by a rename. It found
  two more copies during implementation: the relay's own `SessionInfo` and `agent-core`'s `Point`.

  No behaviour change: type declarations, imports and comments only. Every package's test count is
  unchanged.

## 0.18.0

### Minor Changes

- 7637be3: Add `@tapflowio/protocol`, one wire contract for the WebSocket messages exchanged between browser, relay and agents, and type every place that originates a message against it.

  Nothing checked those messages before. The relay built them as inline object literals passed to `JSON.stringify`, the dashboard's `send()` took `object`, and mcp-server's took `Record<string, unknown>` — so the definitions each package kept were descriptions, not contracts, and three of them had already drifted from the wire:

  - `stream:request-idr` was sent by the relay from two places while absent from its own `MessageType`.
  - `input:key` was documented as `payload: { key: string }`. Every sender and both agents use `{ code, modifiers }`, with `modifiers` a HID bitmap — so the field name and the type were both wrong.
  - `input:touch:end` and `app:clear-state` carried payloads from mcp-server that no definition mentioned.

  All three are fixed by the contract now describing what actually travels. The relay's 25 originating sends go through a typed `sendTo`, which also folds in the `readyState` check that was repeated at most call sites and missing at some. `Session.chromeData` is `ChromePayload` rather than `unknown`; the relay still only stores and forwards it, but a new platform now extends the union instead of the relay.

  No message changed shape on the wire. This is types only, and `@tapflowio/protocol` emits no runtime code — consumers import it with `import type`, so nothing reaches a browser bundle.

- 273c016: Tell an open dashboard tab when its session ends because the agent went away, instead of leaving it to spin.

  Restarting a device agent used to orphan the viewer: the relay deleted the session, the browser kept a live socket addressed to a `sessionId` that no longer existed, and everything it sent was dropped as unknown. The tab sat on `Waiting for first frame...` forever with no message, and only a manual page refresh recovered it.

  The relay now sends `session:terminated` (with `reason: 'agent-disconnected'`) to whoever is attached, before removing the session — after removal the socket reference is gone. The viewer reports it upward and the dashboard returns to the Mac list with an explanation, then refreshes the agent list immediately so picking the same Mac again does not try to join the dropped session.

  The relay also logs one line when an agent connects and one when it disconnects. It previously printed `Waiting for agents...` at startup and then said nothing either way, so a terminal gave no signal about whether an agent was attached.

  This is the first half of the fix. Rebinding the tab to the restarted agent's new session — so a restart is invisible rather than merely announced — is tracked separately.

### Patch Changes

- 2aebd34: Make an agent restart survivable for the tab that is watching (#426).

  The relay could already re-point a session at a restarted agent's socket (#458), but the trigger almost never fired. It required the old socket to still be registered when the new one arrived, and on a restart it never is: the close is processed in under 400 ms while a new agent takes about a second to register. Measured on a real simulator — the tab got the same bounce to the Mac list it got before any of this existed.

  So a closed agent socket no longer ends its sessions on the spot. They are held for 15 seconds (`TAPFLOW_AGENT_GRACE_MS`), which is long enough for the agent to come back and reclaim them, and the tab keeps its place. If it does not come back the window closes and the session ends exactly as before.

  The sessions stay where they are rather than moving to a holding area of their own — a returning agent is found by walking the sessions and reading the socket each one points at, so a session parked anywhere else could never be reclaimed.

  **`session:agent-away`** tells an attached viewer what is going on. Without it the tab would sit on a picture that stopped updating for the length of the window, which is the complaint #426 was opened with. The viewer drops the frame and says the agent went away; whichever answer follows — reconnected, or ended — replaces it. A genuinely dead agent is now better reported than before, not worse: the wait is explained, and only the news that it is over arrives later.

  Also, while an agent is away:

  - **Its devices are not offered.** A held session is not something anyone can pick, and listing it would draw a Mac card carrying the dead agent's last CPU and memory reading with no warning attached — the existing staleness badge keys off a 30-second-old sample, far longer than the window. It also prevents a duplicate card when a returning agent identifies itself differently, which is what happens when the upgrade that prompted the restart is the one that starts sending a machine id.
  - **Joining says so.** The join is allowed and answered with `session:agent-away`, rather than refused. Refusing looked simpler and was a trap: the viewer sends `session:start` once per reconnect and ignores a plain error, so a browser blip inside the window would strand the tab past any recovery.
  - **Nothing from the previous process is replayed** to a viewer that joins — its chrome, device info and readiness all describe an agent that is gone.
  - `device:boot` for a held session answers `agent offline` rather than `Session not found`. The id is valid, and retrying in a moment may well work.
  - A device that comes back under a different identity — which is what happens when the upgrade prompting the restart is the one that starts sending a machine id — ends the held session immediately rather than making its viewer wait out a window for a device that is demonstrably present.

  `agents:listed` has three other consumers, and a restarting Mac's devices are absent from all of them for the length of the window: `tapflow status` reads as no agents connected, and a one-shot `list_devices` over MCP or flow-runner returns nothing. Retrying after the window gives the normal answer. Shortening `TAPFLOW_AGENT_GRACE_MS` narrows it.

- f4235e5: Make app install/launch failures reach the caller that asked.

  Three paths through `handleBrowserAppInstall` / `handleBrowserAppLaunch` ended without a usable answer: an unknown session got a generic `error` with no `sessionId`, a missing build or bundle id got an app-specific error also without one, and an agent whose socket was not open got nothing at all — the `if` had no `else`. A dashboard viewer holds one session per socket, so an unattributed error still lands somewhere sensible and a human sees it. An MCP caller waits for the reply carrying its own `sessionId`, so all three looked the same from there: silence until the deadline. The caller was told "timed out" when the truth was "that build has no bundle ID".

  - **relay**: every exit from both handlers carries the request's `sessionId`, including `Session not found` — a generic `error` cannot be correlated by construction. An unreachable agent is answered immediately instead of being left to time out, matching what `open-url` and `clipboard:read` already do.
  - **relay**: `device:boot` gets the same treatment. A boot the agent never receives used to leave the viewer on "Waiting for first frame…" with nothing said. `device:shutdown` stays fire-and-forget — nothing waits on it, and inventing a reply type for it would grow the contract for a message no one reads.
  - **protocol**: `app:install-error` and `app:launch-error` now declare `sessionId` as required, and `device:boot-error` joins `RelayToBrowser`. Because `sendTo` is typed against that union, an omission at those call sites is a compile error rather than a silent gap. Messages the relay merely forwards, and the agents' own raw literals, stay outside that check — and nothing yet validates an inbound `sessionId` (#444), so this is a much tighter contract than before rather than an airtight one.
  - **relay**: `buildId` is checked before it reaches the query. `JSON.parse` does not honour `RelayMessage`, and an object or array there makes the driver throw — an exception the message loop used to swallow alongside genuine parse failures, leaving the caller with nothing. That loop no longer catches a parse failure and a routing failure in the same block, and it rejects payloads that are valid JSON but not messages (`null`, numbers, strings) before routing reads a field off them.
  - **dashboard**: the viewer ignores messages addressed to another session, and its local union carries the new field. Adding `sessionId` without a consumer that reads it would not have fixed a correlation bug.

- a391b85: Teach the viewer to recover from an agent restart — the receiving half.

  Restart a device agent today and the tab is told `session:terminated` and sent back to the Mac list. That is better than the silence it replaced (#446), but it makes the tester redo navigation for something that should be invisible.

  `session:rebound` carries the alternative: the relay keeps the session, re-points it at the new agent socket, and tells the viewer to ask for its device back. The relay cannot restart the stream itself — the codec negotiation and the downscale tier ride in the browser's own `device:boot` payload and exist nowhere the relay can see.

  The receiving half landed before the sending one, and on its own it changed nothing. The reverse order would have left the tab worse than it was: the viewer would drop a message it did not know, and `device:boot` is only re-sent from the `session:joined` branch, so there was no recovery path to fall back on — a frozen frame that looks live until someone refreshes. Both halves are in this release, along with the window that gives a restarting agent time to come back.

  On receipt the viewer tears down first, then re-boots:

  - Clears what a restart invalidates, including three flags `device:booting` never touches — `launching`, `swKeyboardPending`, `swKeyboardVisible`. Their acknowledgements died with the old agent. This was unreachable before: a dead agent unmounted the viewer, so nothing could outlive it.
  - Re-sends `device:boot` carrying `app-only`, never a reset. A restart is not a request to erase the device (#439).
  - Skips the reinstall when the build was already on the device. The simulator stayed up across the restart, and reinstalling would kill the app state the recovery exists to preserve. The skip cannot key off `installed` at that point — `device:booting` clears that flag and the agent sends it on every boot, so it is always false by the time `device:ready` arrives — so the state is captured when the rebind starts.
  - Restores `installed` when it skips. That flag gates the Launch control, and without `app:install-done` to set it the tester would silently lose the button.
  - Installs anyway when the rebind interrupted an install. An agent is at its most fragile mid-install, and there the app really is absent — skipping would leave a Launch button for something that is not on the device.
  - Counts pending rebinds rather than flagging one. A crash-looping agent rebinds repeatedly, each with its own boot and its own `device:ready`; a flag is spent by the first, and the second reinstalls. The count is also reset by `session:joined` and `device:boot-error`, so a rebind whose agent never answers cannot absorb a later ordinary boot and suppress installs for the rest of the mount.

  Also names the Launch button on both platforms. It was icon-only with no accessible name, so screen-reader and voice-control users had no way to reach it.
