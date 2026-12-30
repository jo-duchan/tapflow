# @tapflowio/flow-runner

## 0.39.1

### Patch Changes

- @tapflowio/protocol@0.39.1
- @tapflowio/agent-core@0.39.1

## 0.39.0

### Minor Changes

- d2fad91: Flow Capture in the dashboard records going offline and back online as `setNetwork` steps, and Match and Verify switch the device as the person did. The device is left as it was when a replay ends or is stopped. The relay now answers a network switch for an agent that does not support it, so a flow fails at once instead of waiting for an answer.
- b84aee7: A failed flow step says how busy the machine running the device was: its CPU use, how many times the step read the screen and the slowest read. `tapflow flow run`, the Flow Runs page and the MCP results show it, and it never changes a flow's result.
- 96c1e88: `tapflow flow run --retries <n>` runs a flow that failed on the app again, up to 3 times, and reports one that then passes as flaky; `--fail-on-flaky` exits 1 for it. The JUnit report, run records, a run's page and `get_run` say which flows were flaky. `tapflow migrate --ignore-running-devices net-filter` no longer reads the subcommand as the option's value.
- 5f14d0a: Flow Runs counts the flows that passed only on a retry, and a run's page lists every attempt of a flow that was run again. A failed flow's steps show their time beside their name. `tapflow flow run --retries` does not warn about how a flow starts when only device steps such as `setNetwork`, or another app's `clearState`, come before its `clearState`.
- 2a8ece1: A flow can take the device offline and bring it back with `setNetwork: offline | online`. The network is put back when the flow ends, passed or failed, and a cancelled run asks for it too. iOS needs the network extension on the Mac that runs the device.
- d39f170: `launchApp: { restart: true }` stops a running app and starts it again, keeping its data. `tapflow flow import --from maestro` writes it for a Maestro `launchApp` without `stopApp: false`, and puts a `clearState` at the start of a fully converted flow that opens the app first, unless the source clears the data itself or its first `launchApp` says `clearState: false` or `stopApp: false`.
- 7417cf4: New MCP tool `set_network` takes the device offline and brings it back, and AI Agent Flow Capture records it as a `setNetwork` step. `connect_device` says when the device is already offline, and a device the agent took offline is brought back when it disconnects or the server is told to stop.
- 5f0ea47: `tapflow flow run --summary <path>` adds a Markdown table of the results to a file, and `--dashboard-url <url>` links the run's page in CI too, in the log, the summary and the `runUrl` of `--result`. In CI, a refused token or a failed connection no longer prints the relay's host. Signing in to the dashboard from a link opens the page the link was to.
- 0ee5e95: Flow Capture's Verify offers to keep a check whose number differed from Match, and keeps one already set to ignore its numbers when the number grew too long to be a check. The engine takes `judgeByShape` with `observeEffects` and answers with `StepResult.byShape`.

### Patch Changes

- cfbbcb5: Android: a network switch waits up to 5 seconds for the device's network to go or come back before it is answered, and airplane mode left on is turned off before the device is reported ready.
- 70f9703: A failed screenshot, UI tree, tap-position or focused-field read judges the session by one rule. When the relay's connection closes during `run_flow`, the step ends at once as an environment failure that says to call `connect_device` again, even when the screen can still be read, instead of waiting out its timeout and reporting that no element matched. Boot advice left over from a session the client has left is no longer given.

  `connect_device` no longer fails on a session whose agent restarted or went away, saying the client no longer holds it.

  `tapflow flow run` ends a step at once when the relay's connection closes, as an environment failure (exit code `2`). It used to wait out the step's timeout and could end as a failure of the app (exit code `1`).

- c5890b4: A token file that holds only `null` is read as having no token, instead of throwing.
- Updated dependencies [4ad13ba]
- Updated dependencies [d2fad91]
- Updated dependencies [d39f170]
  - @tapflowio/agent-core@0.39.0
  - @tapflowio/protocol@0.39.0

## 0.38.1

### Patch Changes

- Updated dependencies [a006020]
  - @tapflowio/agent-core@0.38.1
  - @tapflowio/protocol@0.38.1

## 0.38.0

### Minor Changes

- 5956865: On Android, `turnOn` and `turnOff` find an unnamed switch or checkbox by the title of its row, as in the Settings app and a Compose `toggleable` row. The UI tree gives such a control `rowLabel`. A `tapOn` by the same name still finds the title alone. A step on an unnamed Compose row, selected by `role` and `index`, no longer fails with `was not where the screen was read`.
- 04a8ecf: Flows can check that a switch or checkbox is on or off without pressing it: `assertVisible: { id: wifi, checked: false }`. `tapflow flow import` converts Maestro's `checked` on a visibility check.
- 6fb8d17: Flow Capture writes a tap that turned a switch or checkbox as `turnOn` or `turnOff`, in the dashboard and through MCP. A tap that leaves the state as it was, such as one on a list item already selected, stays a tap.
- cb17f53: Flows can turn a switch or checkbox on or off with `turnOn` and `turnOff`: pressed only when it is not in that state yet, and failed when it does not change. The UI tree now gives a switch or checkbox that is off `checked: false`, which it used to leave out; an element without `checked` has no known state.
- bfe340f: On Android, Flow Capture says when it could not read what a tap touched, instead of naming the step from the screen alone without a word. Edit asks you to check the step, and marks it fragile when it taps a point, finds its element by its place, or taps a switch or checkbox. New agent → relay message `capture:missed`, sent only to a relay that names `touch-missed`.
- 9f29938: `turnOn` and `turnOff` take an `expect` for what else the press changes. It is not checked when the switch was already in that state, since nothing was pressed.

### Patch Changes

- dee357f: When the CLI or the MCP server cannot connect to a relay on another computer from a Mac (`EHOSTUNREACH`), the error now also names the macOS setting that can cause it: System Settings > Privacy & Security > Local Network.
- be79033: On Android, Flow Capture finds the switch a recorded tap touched by the title of its row, instead of taking the nearest switch with the same identifier when the list stopped at another place. When it cannot tell which one it was, the tap keeps its recorded point and is marked fragile.

  Two taps on one element are no longer taken for a tap and its retry when their recorded pictures are blank, or when the app reported the switch in different states.

- Updated dependencies [5956865]
- Updated dependencies [cb17f53]
- Updated dependencies [bfe340f]
- Updated dependencies [09a22cb]
- Updated dependencies [be79033]
  - @tapflowio/protocol@0.38.0
  - @tapflowio/agent-core@0.38.0

## 0.37.0

### Minor Changes

- 130e3ec: A selector can be written `{ text, timeout }`: the single-string selector with a wait, in Maestro's shape but not its matching. It resolves exactly as the string does and takes no other key. A flow in Maestro's layout, a bare list or an empty file now fails with the shape of a flow and an example, an unknown selector key lists the forms a selector takes, and the MCP flows guide says both, with a selector's `timeout` in seconds.
- 26945e5: `tapOn` and `longPressOn` take `at`: where inside the element the selector names to touch. `at: { role }` is the one element of that role inside its frame, found again on every run; `at: [x, y]` is a fraction of its frame. Flow Capture writes it, in the dashboard and through MCP, when the element tapped has no name of its own and a named control around it does (a SwiftUI Toggle's switch).

### Patch Changes

- 2d9725b: A captured tap on a SwiftUI Toggle's switch is written with `at`, so the flow flips it. The app reports the Toggle's row as what the touch hit, and the switch sits at the row's end, 2 pt past it, so the dashboard's Flow Capture and an AI agent's capture over MCP named the row and wrote a tap on its centre, which does nothing. A report around a smaller control the touch went down on (a switch, a button) now gives way to that control, named with `at`; a caption or an icon that runs past a reported cell still leaves the cell's name.
- c1c5428: Flow Capture no longer names a tap after the wrong one of two overlapping elements. A tap is named after the element the app reported it hit; when the app did not report one and two named elements overlap at the point, the tap is kept as its point and marked fragile.
- 8f25ce5: Flow Capture no longer reads an identifier that only arrived or left, on an element in the same place with the same name, as a change; it checks that element by its name and role, state included. SwiftUI gives a tab bar button its symbol's name as an identifier about two seconds after the screen is up, and the first tap after a launch wrote the whole tab bar into its `expect`. An identifier that changed is still a change.
- 876a989: Flow Capture on iOS no longer writes the soft keyboard into a tap's `expect`. Only the letter keys are marked as keys in the iOS 26 UI tree, so shift, return, emoji, dictation and the prediction bar became anchors; every element on or under the keyboard, the app's elements it covers entirely included, is now left out of what a touch brought and of the expected elements offered in the dashboard and to an AI agent.
- 8f54ad1: A tap on a screen that just appeared is no longer dropped while the screen slides in. iOS ignores a touch during a push, and its UI tree shows the new screen's final positions from the moment the push starts, so a tap reported as reaching a control that had just appeared could do nothing (an Ice Cubes switch, 2 of 14 runs). A `tapOn`, `longPressOn` or selector `pinch` now waits until 0.6 s after the screen last changed, on both platforms: after the step that changed it, or a read that found things moved, whichever is later. The wait is worked out once, when the element is found: movement a later read sees does not start it again. A screen no step or read changed does not wait, nor does a run's first touch unless the element only just appeared. The element is found again during the wait, ending as it does, so on an Android emulator a tap after a screen change with no animation costs about a third of a second more; the tap is never sent before the 0.6 s are over.

  A flow also checks a condition again sooner on a device that answers fast: `assertVisible`, `assertNotVisible`, `assertField`, a selector not yet shown and a touch's `expect` read again after twice the last read, between 100 ms and 500 ms, instead of every 500 ms. After a failed read the wait is 500 ms, and waits that judge whether the screen held still keep 500 ms. `pollIntervalMs` is now the most a check waits.

- d8af1a4: Flow Capture's Match taps a Toggle's switch on the right row after a fling. The tap was replayed at its recorded point, which a fling of another length had put on another row; it is now replayed on the row the app reported, searched for after a swipe, with `at` on its switch, placed where the touch lay in the row.
- bfe923d: An MCP `tap` made right after another tool call opened a screen waits until that screen can take it. Each `tap` and `run_flow` was a flow run of its own, so the wait a flow makes after a step that changed the screen (0.6 s, for iOS, which drops a touch while a pushed screen slides in) had no earlier step to count from, and a tap sent within about half a second of the call that opened the screen could be ignored. The MCP server now keeps the session's last action between calls and the run waits from it; a tap after another `tap` or `run_flow`, on a screen that did not change, still does not wait; after any other input (a tap by point, typed text, a key, a launch) it waits out what is left of the 0.6 s, since nothing read the screen before that input. Embedders of the flow engine can do the same with `EngineOptions.lastAction` and `FlowResult.lastAction`.
- c457f0e: AI Agent QA and Automation QA are stable: the MCP server, the flow format, `tapflow flow run` and Flow Runs no longer carry an Experimental label, so a tool, an argument, a flow key or what a field means no longer changes in a minor release. The `tapflow` package description now covers manual, AI agent and CI testing.
  - @tapflowio/protocol@0.37.0
  - @tapflowio/agent-core@0.37.0

## 0.36.0

### Minor Changes

- cdb02ef: A flow step `assertField: <value>` or `assertField: { value, exact, id, timeout }` checks what the focused field holds (#1486), polled until the timeout. `exact: false` checks a part of it, `id` the field's identifier. A failure says how what the field held differs from the value (empty, a prefix, other capitals, its length), never the value itself. A field that hides its text fails at once; a relay, agent or host that cannot read a field fails as the environment's.

  The relay answers `GET /api/v1/sessions/:sessionId/field` (`UiFieldRead` in protocol) to the session's holder only, with the field's identifier, placeholder, `secure` and value, never a secure field's value, and never logged. A person's session is answered to their browser's cookie only, never to their `view` PAT. A tool on the relay's own Mac, whose session is held as `anon`, is answered when the request is local and not a browser's (no cookie, Origin or `Sec-Fetch-Site`).

  `FlowDriver.readField` and `SessionDevice.readField` are optional; `RelayClient`, `SocketFlowDriver`, the MCP server's `run_flow` driver and the dashboard's Flow Capture channel implement them. `readFieldBody`, `predatesFieldRoute` and `FieldRead` are exported from both entries.

- dd68124: A flow an AI agent captures with `capture_flow` now carries the same checks of what each tap and long press did (`expect: { appear, gone }`) as one captured in the dashboard: its Verify watches every touch on two replays from a reset and writes what both saw. Verify always replays twice now, and each touch costs several seconds more per replay (a read until the screen holds still, then a confirming read 1.5 seconds later), more on Android, where each screen read takes a few seconds. flow-runner exports the shared rule (`agreeEffects`, `withoutSecretAnchors`, `effectsByVerify`); the dashboard's Flow Capture uses it unchanged. flow-runner's `EngineOptions` also takes an optional `clock` (`EngineClock`) for the settling waits, and `waitForStableScreen` a `clock` beside its timeout; both default to the real clock.

### Patch Changes

- 681ebe3: Flow Capture keeps the check for an effect that came up late, and a point touch's `expect` no longer passes without the screen before it (#1498, #1500). Verify read what a touch brought from the screen once it held still and kept only what a read 1.5 seconds later still showed, so an alert that came up between the two reads was no touch's effect, and the next touch (its OK) took the alert as gone on one replay and not the other: the two replays agreed on neither touch, and the saved flow checked neither. What the later read shows first now counts as the touch's effect once a read 1.5 seconds after it still shows it; that read is taken only when something came up late. Separately, a tap or long press on a point whose flow says what it brings passed when the screen before it could not be read and the screen after it already showed the effect; it now fails as the environment's before the touch is sent.
- d30e58f: `tapflow flow import --agent '<command>' --device <name> --build <id>` runs the given AI agent CLI once per Maestro flow with gaps, or per Appium, Espresso or XCUITest test file (`--from appium|espresso|xcuitest`, accepted only with `--agent`), and keeps a flow in `--out` only after tapflow's own `flow run` replays it with a reset and an install. Also `--agent-timeout`, `--limit` and `--yes`; a second run skips units already converted from an unchanged source. The summary lists the checks a converted test's flow does not carry over (`dropped` in the agent's result). Refused on Windows.

  `RelayClient.connect` takes an optional `handshakeTimeoutMs`, so a relay that accepts the connection and never completes the WebSocket upgrade fails the connect instead of holding it.

- c5757d3: `tapflow flow import --from maestro` makes a flow file with no config section, or with one that names neither `appId` nor `url`, a gap, subflows included, since Maestro refuses to run such a file.
- 21bf39e: While an MCP capture records, a tap by screen coordinates asks the device's reach of the element the latest UI tree puts under the point, before the touch, and a point the device says is covered is kept as a point (#1485). An iOS picker's rows are not in the tree, so a tap on one was named after the tab button beneath it.
- 5934a75: Report the underlying address errors or error code when a WebSocket connection fails with Node's empty-message `AggregateError` (#1463). When no relay is listening on `ws://localhost:<port>`, Node's dual-stack lookup (`::1` and `127.0.0.1`) rejects with an `AggregateError` whose own `message` is empty, leaving `tapflow status`, `tapflow flow run`, `tapflow agent start`, and the MCP server printing a blank error after the colon. Adds a shared `formatError` helper in `@tapflowio/flow-runner` that extracts distinct sub-error details, `cause`, or `code` (falling back safely to `name` or a non-empty string) and uses it across the CLI, `RelayClient`, and MCP server connect paths.
- Updated dependencies [cdb02ef]
  - @tapflowio/protocol@0.36.0
  - @tapflowio/agent-core@0.36.0

## 0.35.0

### Minor Changes

- f2dd932: `pressKey` with modifiers on Android presses the keys it was given, or fails as the device's limit (#1126). Android 13 and later hold a key combination as asked; below 13 a combination is refused with the new input error reason `device-lacks`, which flow-runner reads as a `DeviceLacksError` (environment, device kept), instead of being pressed without its modifiers. The exceptions, on every version: copy, paste and cut keep their own keys, and Shift on a key it does not change (Space, Enter below 13; Space on 13+, where Gboard takes Shift+Space as its language switch) is left out. `@tapflowio/protocol/keys` exports `KEY_NAMES`, the key names both agents know: a name off it is `unsupported` on either platform. Android now presses the keypad (its digits and point type the character, as on a Mac and iOS, since Android's Num Lock is off) and the modifier keys, and Lang1 switches the keyboard's language as Caps Lock does.
- b7f5f3c: A flow's `expect.appear` element with a `text` takes `ignoreNumbers: true`: the text matches with any numbers in place of its own, and the touch must show one such text, as it reads, on more elements than the screen before it did (#1148). Flow Capture's Edit sets it by clicking a number in a check's chip, so a check whose number differs between Match and Verify is kept instead of left out; a run's page offers the line with the key before the lines to remove. Refused on a `gone` check. A `tapflow` from 0.34.0 or earlier refuses a flow that uses it.
- 41163f3: iOS types through the app observer (#1404): the text is inserted into the focused field from inside the app, after the field's delegate is asked as a paste asks it (iOS 26's plural `shouldChangeCharactersInRanges:` first), and the result is checked there; the pasteboard and ⌘V remain for responders the observer does not type into (web views, Flutter) and for a device booted with an older observer. A request the app did not take in time is taken back and never followed by a paste. New input error reason `input-rejected` (the field's rules refused the text; nothing typed; a product failure, never typed another way). `input:type` gains an optional `replace`, sent by flow-runner and the MCP server's `run_flow` for `inputText` with `replace: true`, so the observer selects in the app.
- 853ee4c: iOS typing into a field that refuses pasted text (many one-time-code fields) was answered done with nothing typed, since the field drops the paste. It is now answered with a new input error reason, `field-refused`, without sending the paste. flow-runner types a text of digits only one key at a time in its place, and fails any other text, or a `replace`, as the app's failure (exit code 1). The MCP server's `run_flow` does the same, and `type_text` advises `press_key` for digits outside a Flow Capture. The app observer now finds a focused field that refuses every edit-menu action (React Native's `contextMenuHidden`), which it missed. A CLI or MCP server from 0.34.0 or earlier reads the new reason as `channel-unavailable`.
- 939abde: A step that failed on its `expect` carries `anchorFailure` (#1148): `not-shown` with every anchor still missing at the timeout, or `already` when the screen looked that way before the touch, and the step's whole `expect`. `tapflow flow run` sends it with the run record, the relay keeps it whole or not at all, and a run's page names each element and gives the lines to remove from the flow file, as Flow Capture writes them (`anchorsToYaml`). A step whose `expect` could not read the screen at all after the touch now fails as the environment's, instead of failing an `appear` as the app's or passing a `gone`.

### Patch Changes

- 268f292: MCP Flow Capture names each element an agent tapped as the dashboard's Flow Capture does (label first, then identifier), on the screen its Verify found the element in after the reset, and replays the renamed flow before returning it; the agent's selectors are kept if that replay fails. The engine's new `nameTouches` option gives each passed `tapOn` and `longPressOn` that name (`StepResult.named`). On iOS 27 SwiftUI gives a tab button its SF Symbol's name as an identifier on some launches only, so an agent's flow tapping by it failed on a later run.
- 83095ef: Flow Capture's Edit shows a "gone" check on the screen before the tap, and draws the element a check shows ringed over a dimmed picture, apart from hover and focus, whole at the screen's edge and also when no one can pick it. A captured long press keeps the tree it was made on, and a tap or long press its app's turn (`CapturedStep.interfaceTurn`).
- e84794e: Flow Capture writes `scroll { until }` with an exact label, and a tap with an exact label when another label on its screen contains it, so a search for "Row 2" no longer stops at "Row 20". The engine's `nameTouches` also gives `StepResult.namedUntil`.
- ab12c09: Flow Capture matches a range recorded on an iPhone held sideways at the turn it was recorded at (#1428). Match turned the device to a landscape, which on iOS is always the notch-left one, so a range recorded with the notch on the right had every tap and swipe matched 180° across. It now turns the device, on Android as well, a quarter at a time to where the range began, waits for the app to draw itself turned before touching it, and where the app does not turn with the device, places each point where the person touched it in the app; a point laid out again (upright where it was sideways) is marked `turned` in Edit. `TouchObservation` gains an optional `interfaceTurn`: the app's turn at the touch, which the iOS agent reads off the touch in the app's window and the framebuffer.
- 7e7326e: Flow Capture no longer requires a recorded swipe to be nearly straight before turning it into `scroll { until }` (#1218). The slant was measured in fractions of the screen, so the limit was about 13° for a vertical swipe on an upright phone and about 47° for a horizontal one, the other way round on a sideways screen, and a scroll made with a mouse often stayed a swipe. Its direction is now the axis it moved further along in pixels, using the screen's aspect; whether it was a scroll is still decided by what the screen did, and content that moved mostly on a slant stays a swipe. A full-screen list on an iPhone held sideways is no longer read as scrolling sideways: its way is the one more of its items line up in (sideways only when clearly more do; where neither does, the list's shape decides as before), counting a row iOS lists twice in one frame once.
- 2085121: Typing the iOS agent could not confirm is reported as unconfirmed, not as refused. The agent now answers it with the new input reason `unconfirmed`: the text was sent and may still land. flow-runner reports it as "not confirmed" and counts it as the environment's failure, as it does a lost acknowledgement. Flow Capture's Match and Verify no longer type the recorded keys on top of a paste that may still land, which could type the text twice. The MCP server tells the AI agent to check the screen before typing again. `run_flow` now counts the failure as the environment's, as the CLI does, where it counted it as the app's. An MCP capture now counts that typing among the inputs it could not confirm, and so does typing whose answer never arrived (a timeout or a dropped connection); `run_flow` counts that one as the environment's too.

  A reason a client does not recognise now reads as `unconfirmed` rather than `channel-unavailable`. An unrecognised reason comes from a newer agent, and the advice to reconnect was wrong for most reasons a later release adds. An absent reason still reads as `channel-unavailable`. An MCP server from an earlier release, used with this iOS agent, adds the `channel-unavailable` advice ("reconnect the session") to the could-not-confirm message.

- Updated dependencies [f2dd932]
- Updated dependencies [ab12c09]
- Updated dependencies [8e2531d]
- Updated dependencies [7b9b377]
- Updated dependencies [2085121]
- Updated dependencies [2048d88]
- Updated dependencies [41163f3]
- Updated dependencies [853ee4c]
- Updated dependencies [a5534c7]
- Updated dependencies [97aeb4c]
  - @tapflowio/protocol@0.35.0
  - @tapflowio/agent-core@0.35.0

## 0.34.0

### Minor Changes

- fcdbba0: `tapflow flow import --from maestro` converts Maestro flows into tapflow flows (#1094). Every flow gets a report in `.tapflow/import/` that lists each converted step, each removed command and each gap, with its file, line and source text, in a format that names no source tool. A flow is written only when its report has no gap. `runFlow` subflows and fixed-count `repeat`s are inlined, `${NAME}` is filled from the flow's `env` or `--env`, and typed `${NAME}` becomes a secret. `@tapflowio/flow-runner` exports `convertMaestroFlow`, `isMaestroFlowFile`, `isEnvName`, the report types and `flowToYaml`.
- 7c2671d: MCP Flow Capture (L6a): `connect_device` takes `capture: true`, and two new tools turn what the agent did on the device into a flow. `list_captured_steps` numbers the captured steps, says how each is named (the agent's element, what the touch was seen to hit, the tree, or a fragile point) and what each may expect; `capture_flow` builds a flow from the agent's choices only, resets the device as a CI run does (`device:run-reset`), replays it, and returns the YAML only when the replay passes. Text typed while capturing is a secret unless the field was read as not secure, and is never echoed back. flow-runner's `agentFlow` reports each written step's origin and writes `viewport` for a flow that touches a point; `firstPointStep` and `viewportOf` are exported.

### Patch Changes

- a86e16f: The QA session's app log follows the app, not the Launch button. The relay asks an agent naming `app-log-watch` to watch the installed app (`app:logs:watch` / `app:logs:unwatch`) for a person holding the device, never for an MCP client or a flow run. The agent keeps the watch across boots and installs and streams the app however it is opened: iOS by its executable's path (one `log stream` outlives each run and a reinstall), Android by its uid with each line's pid. It marks each run with `app:log:run` (`started`, `running` for an app already up, `exited`). The viewer keeps one log for the session with a separator line per run; only an install and a clear state empty it. Agents and relays without the feature keep the per-launch stream.
- 14a2bff: Backfills: #1197

  Depend on `ws` 8.23.0, which fixes a memory exhaustion by a peer that floods Ping frames and stops reading.

- 5d611f4: Flow Capture draws an Android emulator's touches on Match, Edit and Verify, and does not name a tap by a label that is only an icon font's glyph.
- beae76d: A UI tree carries the aspect of the space its frames are fractions of (`aspect` on `ui:tree:response` and the `/ui-tree` body), and Flow Capture reads a list's frame by it, so a list in landscape or on an iPad is told the way it scrolls.
- cd2a99f: Flow Capture marks a step whose screen Match did not compare because you went on with Continue anyway when most of it was different: Edit shows it as **fragile** and says its screen was not compared. `CapturedStep` gains an optional `notCompared`.
- 956bc93: Flow Capture's default range leaves out the steps taken on the Google feed beside an Android home screen while finding the app, not only those on the home screen (#1194).
- dc06fad: Flow Capture's default range leaves out the tap on the app's icon even when the person moved faster than the keyboard reads and none placed that tap, as long as the step before it was on the home screen and the app reports the next touch as its first (#1224).
- 54fb477: Flow Capture's Match reads a rotate step's orientation once the device's chrome shows the turn, instead of the orientation from before it, and a turn left upside down is said to be left out for that reason.
- cf26fe5: Flow Capture knows where each recorded touch went down on iOS too (`capture:landed`, #1214), read from UIKit's dispatch log in the simulator's system log, with nothing injected: the app, the home screen, a system surface (status bar, Notification Center, Control Center, a banner), a prompt the app raised, Spotlight or another app. A device already running when the session began is read too. The default range now lets a landing outrank the reads, so another app's sheet that iOS reads as "not the app" stays when the app follows it.
- eb484d9: Flow Capture knows where each recorded touch went down on Android (`capture:landed`, #1214): the app, the home screen, a system surface, a prompt the app raised, or another app. The default range keeps a permission prompt answered before a trip home and a sheet another app showed as the app opened, and still skips the Google feed. iOS reports it too, in this release.
- 02c27e2: Flow Capture (the dashboard's) no longer writes a value typed as a secret into a step's name. A tap, long press or pinch named by an element whose text holds a password or a value made a secret in Edit is written by its point and marked fragile (`secret-name`), a `scroll { until }` to such an element as the swipe it was, and a step with no such form is left out (`holds-secret`). flow-runner keeps each named touch's unnamed form on `CapturedStep.unnamed` and exports `withoutSecretNames`; the dashboard applies it to what Edit shows, verifies and exports, builds its secret list with `secretPieces`, and leaves out of Export any `expect` anchor Verify saw holding one (Verify's engine hides only the secrets the flow types, not a removed step's). A step said by its point keeps Match's look of its effect, and typed text a secret's value left out can still be made a secret. Both captures (this and MCP's) now read only strings that can hold typed text: a key code, a button, an orientation, a bundle id, a role or a scroll's direction is never matched, so a one-character secret no longer takes those steps with it.
- e7ba642: `capture/agent.ts`: an AI agent's capture (the MCP server's record of its taps, swipes, typing and `run_flow`s, with the trees it read) turned into a flow without a Match replay, and the agent's judgement of it — a range, steps left out, expectations from those offered, secrets' names — applied with a comment in the YAML saying what was left out. `flowToYaml` takes that comment. The MCP server's `capture_flow` uses it, in this release.

  <!-- changelog: internal — nothing in this release calls agentSteps or agentFlow; the MCP capture tools that do come in a later PR of L6a, with their own changelog entry. -->

- b06df9c: An MCP client can turn on record-time touch observation for the device it holds, without a boot, and get back what the agent observed for each touch it sent (`capture:observe`, `capture:observation`). The relay forwards the request to an agent naming `capture-observe`, keeps observation on across that client's own boots and the agent coming back, turns it off when the client goes, and keeps none of what was observed. MCP Flow Capture (`connect_device` with `capture: true`) uses it, in this release.

  <!-- changelog: internal — nothing in this release sends `capture:observe`; the MCP capture tools that use it come in a later PR of L6a, with their own changelog entry. -->

- ad8b4df: `tapflow flow run` asks the device for JPEG screenshots, which the Android agent now makes with macOS `sips`, so a large screen's screenshot stays under the relay's 5 MB limit. A flow whose screenshot was still not kept says why on the Flow Runs page; the relay records it as `screenshotNote`.
- b1f532e: A flow's video records each touch the runner sends, and the Flow Runs player draws them over the picture on the video's own clock.
- Updated dependencies [6b18b4a]
- Updated dependencies [a86e16f]
- Updated dependencies [14a2bff]
- Updated dependencies [beae76d]
- Updated dependencies [31f10ca]
- Updated dependencies [cf26fe5]
- Updated dependencies [eb484d9]
- Updated dependencies [d0e49ea]
- Updated dependencies [f5ff022]
- Updated dependencies [0cf0505]
- Updated dependencies [b06df9c]
- Updated dependencies [ad8b4df]
- Updated dependencies [b21f873]
  - @tapflowio/protocol@0.34.0
  - @tapflowio/agent-core@0.34.0

## 0.33.0

### Minor Changes

- 7f3b9f6: Flow Capture's Match ends with a review when the app did not respond to some of the recorded iOS taps (`acted: false`): one line says how many will be left out, Continue alone leaves them out, and the line opens onto a checklist, each row showing the screen it was tapped on, to keep any. A tap Match saw change the screen, or one right before typing, is never offered. Left-out taps show in Edit as not in the flow, with a button that puts one back, and are not replayed by Verify or exported. flow-runner adds `noResponseTaps`, `leaveOut` and the `no-response` skip reason. A tap made again right after on the same named element, at least a second apart and not a double tap or a field, the recorded screen not a cell different between the two (upright only), is dropped before the replay (`DropReason` `'retried'`; flow-runner adds `retryCandidates` and `dropRetried`, the dashboard confirms by the recorded pictures). A dropped tap says "Not replayed" inside its Range tile. The dashboard's disclosures (App Center releases, trace steps, Edit's step details, the upload's Override version) open and close with motion: they are shadcn's Accordion and Collapsible now, on Radix. When the step after a tap looks different and that tap left the replay's screen unchanged where the recording's changed, Match replays the tap once more before stopping (`MatchHooks.tapDidNothing`); Verify and flow run are unchanged.
- 62aed39: Flow Capture's Match replays an iOS tap that the app named when it was recorded on that element, through the engine's own `tapOn` (and `scroll { until }` in the direction of the swipe before it, then back), instead of at the recorded point; such a tap and the swipe before it are judged by the element, not by the picture. A tap made while a list was still moving is left out before the replay (`RawStep.dropped: 'stopped-scroll'`, skipped as `stopped-scroll`), shown dimmed in Range and named when the step after it differs. `segment` joins each touch with the app's report (`touched`); flow-runner exports `recordedTarget`, `recordedSelector`, `scrollDirectionOf` and `selectorFor` for the dashboard.
- 3b600c8: Flow Capture reads typing on Android and tells soft-keyboard taps from app taps (#1135). The Android agent reads the focused field through the uidump jar's new `Focused` class (`field-value`), sets typed text with `ACTION_SET_TEXT` at the caret (`input:type`, so `inputText` and MCP `type_text` take any text; ASCII still goes through `input text` with no field focused), holds Ctrl+A for select-all and Shift+Space for Caps Lock (Android 13+), and presses a field's IME action for the new `ImeAction` key code (Android 11+). Both agents answer `ui:keyboard:request` with where the soft keyboard is (`keyboard-state`; iOS through the tree runner's new `GET /keyboard`, carried into the touch space by the app's turn) and take `device:keyboard-set` with a done or error reply (`keyboard-set`): iOS writes the keyboard and restarts its daemon, Android switches Gboard with Shift+Space until its title matches, and only while it is up. `ui:field:response` carries the keyboard and its language. The relay reads the keyboard after each recorded input, one read at a time, and records it as `keyboard` entries, with a settled read once the person pauses; a tap that starts on the keyboard continues a run of typing. flow-runner judges each touch by those reads (`keyboardKey`, `imeAction`, `keyboard-unknown`), adds the `imeAction` step, and no longer refuses `replace` on Android before a run: a device that cannot select fails the step. The `paste-not-typeable` skip is gone. An iOS `flow run` boot resets the keyboard to its first language with its run reset.
- ee33923: Flow Capture's dialog (#1125). **Capture flow** in a QA Session's toolbar turns the steps a person took into a flow YAML in five steps: pick the range, replay it on the device from a clean start to name what each step touched, edit the steps (remove one, rename a secret, see which are fragile, turned into a scroll or left out), verify the flow with selectors only on the engine `tapflow flow run` uses, and export the file. The dashboard ships inside the relay, so it is released under `@tapflowio/relay`. flow-runner: a recorded run of typing is replayed as typed text, and Caps Lock is no longer read as upper case.
- 9dc02e5: A `label` selector takes `exact: true`, which matches only an element whose whole label is the same, never a label that contains it: "Total $32.00" no longer passes on "Total $32.001". Flow Capture's Edit uses it (1b-3c): a tap step shows the screen right after the tap, where clicking an element adds it as what the tap should bring, written as an `assertVisible` with `exact: true` right after the tap. An input, the on-screen keyboard, and text holding a secret's value cannot be picked, and an element already there before the tap or a time is warned about. A step found by its place among elements alike carries a "by position" badge. flow-runner adds `expectedFor` and `mentionsSecret`. A `tapflow` from before this release refuses a flow using `exact`.
- f4f59a5: Flow Capture records what a person really typed (#1135). While a person is recorded, the relay asks the iOS agent for the keyboard-focused text field at the start of each run of typing and once typing pauses (`ui:field:request`/`ui:field:response`, capability `field-value`); the answer, the field's whole contents (an app's or AutoFill's text included), goes into the capture only: no other socket receives it, and it comes back only to the person recorded, in their own snapshot of the capture. The agent reads it from inside the app (the app observer), whole, never a secure field's value. Flow Capture exports the typing into one field as `inputText: { text, replace: true }`, which selects what the field holds and types over it; a run whose field could not be read is marked `field-unread`. On Android `replace` needs Android 13 or later; an older device fails the step, since only the device knows its version. A device's keyboard language is reset when another person takes it (`device:keyboard-reset`, capability `keyboard-reset`, #1134); an app already running keeps the previous language until it is launched again. And the boot's keyboard sync restarts `com.apple.TextInput.kbd` (the daemon's name on iOS 26.4) before the old name, which no longer exists there.
- 41b8494: Flow Capture's default range starts at the first step taken in the app when the app was opened from its icon, leaving out the home-screen swipes and taps that found it. `KeyboardState` gains `onHome`: on Android, whether the window the keyboard would type into belongs to the device's home app (read from the same `dumpsys window InputMethod`, with the home package resolved once per device); on iOS, whether the app under test is not in front, from the runner's existing answer. The relay keeps reading after an input while the home screen is in front (every 500 ms, up to 20 reads), so the read before the first tap in a slow-starting app is not left saying home, and reads again once the agent reports an install, launch or clear-state done (`app:*-done`), since the read the command started answered about the screen before it. The Android agent resolves the home package again when a serial is bound to another emulator. `segment` marks each step with the last read before it, `defaultRange` skips only the home-screen steps straight after the clean start and stops at a step no read placed, and `no-launch-at-start` is not raised for a range that starts in the app.
- 563aac1: `@tapflowio/flow-runner/browser` gains what a host other than `RelayClient` needs to replay and verify a flow (Flow Capture, #1125): `parseUITreeResponse`, `SessionChannel`'s `seed` and `treeQueryFailure`, `waitForStableScreen`, `isSecretName`, and `flowSteps` starting a captured flow with `clearState` when the app's bundle id is known. `FlowDriver.screenshot` and `FlowResult`'s screenshots are typed `Uint8Array` (a Node driver still returns a `Buffer`; `RelayClient.screenshot` is unchanged).
- 37e6c44: Flow Capture's Match compares the screen each step is about to act on with the picture of the screen it was recorded on (1b-3b), and stops at a step that looks different, showing both, until the person goes on (**Continue anyway**), goes back to Range (moving a start still at its default back over the steps taken in the app before it, never past the last clean start) or edits what matched. flow-runner adds the comparison as pure functions (`screenDiff`, `statusBarRect`, `sameShape`, `SCREEN_DIFF_THRESHOLD`), `stepsBeforeRange`, and `RawStep.keyboardRect`, where the on-screen keyboard was as a step began, in the picture's space. Edit what matched after Stop no longer carries the stop's message into Verify.
- 61560fd: Flow Capture, second part (#1125). Flows gain `tapOn: [x, y]`, `longPressOn` with a point, and `inputText: { secret: NAME }`, typed from a value `tapflow flow run --secret NAME` reads from the environment and never logged. `@tapflowio/flow-runner/browser` adds the capture module the dashboard uses to turn a person's recorded steps into a flow, and `SessionChannel` gains `replayInputs` and `pasteText` for replaying them. `@tapflowio/protocol/capture` holds the record's types, and the relay keeps each gesture's last move when it thins a long record. A run missing a secret stops before a device is chosen (`run_flow` before its install), and Android's `inputText` no longer puts the typed text in an error.
- ae37d23: Flow Capture, first part (#1125). The relay remembers, in memory and for the length of the session, the steps a person takes on a device in the dashboard, so Flow Capture can save them as a flow. Each person turns it on or off with **Capture my steps** in the **Flow Capture** card in Settings → Default (`PATCH /api/v1/me/preferences`, on by default), and the device's info card says whether it is on. UI tree elements gain `secure` on every text field and `focused` on the one taking typing.
- 5bb81f5: Flow Capture keeps a picture of the screen each recorded step began on (1b-3b). The dashboard grabs the frame it draws as an input starts and sends a 160 px JPEG to `PUT /api/v1/sessions/:sessionId/capture/thumbnails/:requestId`, keyed by the step's first `requestId`; the relay holds it in memory beside the capture under a 1.5 MB cap of its own, only for an input the capture holds, once, cookie-only and owner-only, and drops it with the capture's seal and trim. A touch that began on the soft keyboard is never kept: that screen shows what was just typed. `CaptureSnapshot.thumbnails` lists the steps with a picture, read from `GET …/capture/snapshot/thumbnails/:requestId`. flow-runner's `RawStep.thumbnailKey` names each step's picture, and the dialog's Range strip shows it, marking a key on the soft keyboard as kept without one. The Range help now says the part starts at your first step in the app.
- fcc3c9b: Flows can press hardware buttons (`pressButton`), hold an element (`longPressOn`) and pinch (`pinch`). A flow pressing a button the device lacks fails before its first step, as an environment failure. A button the platform never has (`back` on iOS) fails before a device is chosen when `--build` or `--parallel --platform` names the platform; one that depends on the device (`lock` on iOS) is checked against the device before the first step. `@tapflowio/protocol/buttons` holds which buttons each platform can press, read by both agents and by flow-runner. MCP `tap` takes `holdMs` for a long press. On Android's adb fallback a held touch is now a long press rather than a tap, and `flow run` ends a gesture in progress when it leaves a session.
- e741247: Flows can turn the device (`setOrientation: portrait|landscape`) and fold it (`setPosture: folded|unfolded`). Both wait until the device reports the new state; a step the device cannot do ends as an environment failure, and a `--parallel` worker keeps the device. android-agent takes down the "Swipe up to continue" lock screen a fold puts up, unless the device was locked before or has a secure lock. The UI tree response carries `interfaceTurn` on iOS, read from the app by the tree runner, and `@tapflowio/protocol/screen` turns a point from the app's interface onto the device's portrait screen, so flow steps on an iOS app drawn in landscape land where the tree says.
- 347f4c9: Flows can scroll until an element is on screen, `scroll: { direction, until: <selector> }`, and press a key with modifiers held, `pressKey: { code, modifiers: [shift|ctrl|alt|meta] }`. The existing forms are unchanged. MCP `run_flow` accepts both.
- dca8ae8: <!-- changelog: internal — a refactor that moves code without changing behaviour, plus entry points only the dashboard will use (Flow Capture, #1125) -->

  flow-runner's session semantics are split from its WebSocket transport so a browser can run flows with the same code as `tapflow flow run`. `SessionChannel` holds the waiters and what each input is on the wire, `SocketFlowDriver` is the `FlowDriver` over any session device, and `RelayClient` and `RelayDriver` are now those two over `ws` and REST, with their API unchanged. The new `@tapflowio/flow-runner/browser` entry exports the engine with them and reaches no Node API. agent-core adds an `@tapflowio/agent-core/errors` entry so that entry can import the error classes without the package index.

- bee37cc: A touch lands where the device says it reaches its element, and a flow checks what the touch brings (#1125). protocol: `ui:reach:request`/`ui:reach:response`, `ReachTarget`, `ReachResult`, `UIElement.checked`/`selected`, `fromFramePoint`. agent-core: the `reach` capability. ios-agent: the UI-tree runner's `/reach` (`isHittable` and the hit point), and switch and selection state in the tree. android-agent: the uidump jar's `reach` mode (window layer and drawing order), and `checked`/`selected`. relay: `POST /api/v1/sessions/:sessionId/reach`, run records keep a step's `reach`, `reachNote` and `effect`, and the dashboard's Verify and Flow Runs show unchecked touches and touches that changed nothing. flow-runner: `tapOn`, `longPressOn` and `pinch` press the reached point, `scroll { until }` stops only at a reachable center, steps take `expect` and flows `viewport` (a flow carrying either cannot be read by an older flow-runner), `observeEffects`, and Flow Capture's swipe and point rules use reach. mcp-server: `run_flow` presses the reached point. cli: `flow run` says which touches were not checked.

### Patch Changes

- d5b62f1: Flow Capture records what each Android touch hit, as the iOS agent does, so Match and Edit treat Android taps the way they treat iOS ones. For a boot the relay marks as a recorded person's (`observed` with `touchObservations`), the agent asks, just after each touch-down is sent, what the accessibility tree has at that point (`Hit` in the uidump jar, through the field server, which holds its UiAutomation connection while the person is recorded, clearing its node cache before each answer, and lets go of it for a tree dump), and 0.85 s after the lift reads the app's frames once (`dumpsys gfxinfo <pkg> framestats`). It sends one `capture:touched` per gesture on the app under test — the element and button named by the UI tree's rules, whether a list was still gliding under it (a fling just before, the app drawing up to the touch and stopping at it, a list there), whether the app drew in answer (`acted`, unknown wherever the frames could be someone else's), the double-tap count and the touch's number in the app's process, left out once a touch in that process may have gone unreported. A hit read after the up reached the app is dropped with its report. Touches on the launcher, the status bar or on another app's dialog get none; a key on the soft keyboard is reported as `surface: 'keyboard'`. In the dashboard, Match finds a named tap by scrolling the way the swipe before it went on the screen, also when an Android device held sideways sent that swipe in its frame's space. In flow-runner, `recordedTarget` and `recordedSelector` tell elements that share an Android resource id (`pkg:id/name`, one per row of a list) apart by the reported label, and name none when that label is gone, so the tap goes to its point and is compared; any other identifier still names its one element whatever its label says now.
- d015a87: Flow Capture's keyboard read on an app that has no process (installed and not yet opened, the person on the home screen) is answered "not in front" once the app is 50 ms late, by asking for its process then, instead of after the 1.5 s deadline. Reads on the home screen took about 2 s, longer than a person takes between two taps there, so the default range kept the home-screen taps made before opening the app from its icon. The tap that opened the app is now left out too: iOS's touch report carries the touch's number in the app's process (`TouchObservation.seq`, optional), and a tap no app reported is taken for the icon's only when the next touch is the app's first; a touch the app reported is always in the app.

  <!-- changelog: internal — Flow Capture is unreleased; this fixes a regression in it before release -->

- 864f0dd: Flow Capture: home-screen pages turned quickly before opening the app are left out of the flow's range, and a flow no longer checks for or shows text no one can read — an icon font's glyph or a zero-width space is not an expected effect, and a character no one can see in the file is written as its escape (a zero-width joiner or non-joiner inside text, part of an emoji or a word, stays as it is).
- 3eff705: Flow Capture's Match no longer stops on a tap made while the screen the tap before it brought was still coming (a doubled tap's second touch: within 400 ms start to start, that iOS counted as a repeat, or at the same spot where the app named nothing under it or did not report it). Its recorded picture is of the screen before the first tap acted, which the replay never sees. Match does what the touch did when recorded: not sent if the app ignored it (offered in the review of ignored taps), sent if the app acted on it, and sent and marked fragile (`mid-transition`) where nothing says or where it comes right before typing (which that review never offers). flow-runner adds `madeMidTransition` and `MID_TRANSITION_MS`.

  <!-- changelog: internal — Flow Capture is unreleased; the Unreleased "Added" entry about ignored taps is edited -->

- 63c4d83: Flow Capture's Match stop shows where the two pictures differ, as boxes on the replay's picture, instead of a paragraph of possible causes; a screen whose cells differ by more than half is said to be mostly different. Continue anyway now remembers: the boxed areas are left out of later stops of this capture's Matches on the same screen (a later step's recorded picture alike to the accepted one outside those areas, the areas under a quarter of the picture, and never over the point the step touches), and a mostly different step is not compared again; a Match from another start forgets both. Remembered areas apply after the mid-transition rule, only to whether Match stops; a step they let go on is neither looked at again nor has the tap before it pressed again, and a screen mostly different now is stopped on whatever was remembered there. Back to Range stays on a stop only while nothing past the launch matched or the start can still move. flow-runner adds `screenCells`, `withoutAreas` and `diffAreas`.

  <!-- changelog: internal — Flow Capture is unreleased; the Unreleased "Added" entry about Flow Capture is edited -->

- 0d0b9c5: Flow Capture turns a swipe into `scroll { until }` only when the swipe scrolled the tapped element into view: what was on screen before it moved with the finger, or the swipe was made inside a scrollable list. A drag-and-drop that finished a puzzle and brought up a Retry button on a new screen was turned into a scroll, so Verify searched the puzzle for Retry instead of dragging the last piece. A sideways swipe on a row of a vertical list (revealing its Delete) also stays a swipe: as a scroll, the replay swiped across the middle of the screen, on another row.
- 843b720: MCP `tap` takes an `element` (`id`, `label`, `role`, `index`, as `query_ui_tree` reports them) instead of a pixel coordinate, and taps it the way `run_flow`'s `tapOn` does: it waits up to 5 s for the element, taps where the device says it reaches it, fails naming what covers it, and taps the centre marked `unchecked` where the device cannot judge (#1147). With `holdMs` it holds the element. `query_ui_tree`'s description and the server instructions no longer tell an agent to tap a frame's centre, which a tab bar or a sheet can cover; a coordinate tap stays for a place the tree names nothing at.

  The engine bounds each reach it asks before a touch by the selector's deadline, never under 2 s: an agent that never answered held a `tapOn` for the relay's whole reach deadline (15 s and more) after the selector's had run out, in `flow run` and Verify as well as in MCP. It then taps the centre marked `unchecked`, as for any reach the device could not answer. A device that answered the element is covered, off the screen, not where it was read or reached only away from its centre, and then could not answer, no longer has the centre it said was covered tapped: the step fails at its deadline on that answer. A reach body cut off by the deadline is a transient failure, not invalid JSON.

- 34d060d: A point step waits for the screen to stop moving before it touches: a `swipe`, a plain `scroll`, and a tap, long press or pinch on a point read the UI tree until two reads at least a quarter of a second apart find every element where it was (positions only; motion drawn inside one element is not seen), for at most 3 seconds, and go on as before if the screen cannot be read. In Flow Capture's Verify a swipe on a drag-and-drop piece that was still springing back from a missed drop grabbed empty space, while Match, which waits for the recorded screen, did not. Each point step costs two or more tree reads more: about 0.3 s on iOS and on Android with the faster tree read.
- dc61724: A touch on an element reached at its centre, in the frame the screen was just read in, is pressed on the first reach answer instead of after a second tree read and reach: on a busy iOS app each took about 2 s, and the step ran out of time confirming a point that never moved. A step that does run out says the device answered too slowly, with how long a reach and a read of the screen took; "kept moving" is said only when two answers disagreed. The relay ships the dashboard, whose Flow Capture Verify runs this engine.
- 562a193: `scroll { until }` searches with drags held still before the lift instead of flings, so the list stops where the finger left it instead of gliding on past the element. On iOS a fling's glide (10 rows on a SwiftUI List and a UIKit table, measured) skipped the element between two reads, and the search ended at the list's end without it; Flow Capture's Match stopped on the tap that followed. A held finger sends its point every frame with a tiny wobble, since iOS takes neither silence nor the same point repeated as a new sample (`holdStill`, exported). The step after two that moved nothing flings, for a pager that snaps a held drag back (after one, it drags again: a drag the device dropped also moves nothing), and the end of the list is three. Whether a step moved the list is read from rows that travelled with the finger; when the screen changed and nothing travelled, the step reads once more without a gesture to learn what changes by itself (a clock, a countdown). A match at the end is taken only where the device reaches its centre. Each step moves the content as far as the finger, so a long list takes more steps (45 rows on iOS: 9.6 → 13.3 s), and the search's default wait is 60 s. `FlowDriver.swipe` takes an optional `holdMs`; MCP `run_flow` and the dashboard's Match and Verify pass it on.

  The MCP client lifts a swipe's finger before it leaves the session, reports a connection lost mid-swipe as unconfirmed input, and no longer lets an old socket's late close drop the connection that replaced it.

- c3b3092: A swipe now ends where it was asked to. Its eight moves stopped at 7/8 of the way, and every agent lifts the finger where the last move was, so every swipe without a hold (a flow's `swipe` and plain `scroll`, MCP's `swipe`) stopped an eighth short of its end point; `scroll { until }`'s held drags already reached it. Flow Capture's Verify dropped drag-and-drop pieces short of their slots while Match, which replays the recorded moves, placed them (WebdriverIO demo app on Android). The last move is now the end point, and the lift comes one interval after it, all within the duration. A plain `scroll` or `swipe` now moves the finger a seventh further in the same time, so it moves the content further and a fling is released a little faster. On Android 16 the agent's field server answered only its first request: from that version uiautomator's connection helper prepares the main Looper on every connect, which a process can do once, so every later field read or set, reach check and recording hold failed ("Only one Looper may be created per thread"), and typing replaced text failed in Flow Capture's Verify. The server now makes its connections itself. Typing into an empty password field whose hint shows (a React Native field) was refused as adding to a password that holds text, on every Android version: the hint was counted as its contents. A field set or IME action the device could not carry out now logs the error it reported, never the text.
- 24a5629: `input:touch:cancel` lifts an open touch without completing it (#1115). flow-runner sends it, followed by the end it sent before, when it leaves a session mid-gesture, so an agent that cancels shows the app a cancelled touch rather than a tap, and an older agent or relay completes the gesture as before. iOS cancels through the touch helper's digitizer event, Android through a palm on the gRPC slot (Android 11 and later), `ACTION_CANCEL` on scrcpy (not measured on a device), and a dropped gesture on the adb fallback; paths with no cancel lift with an up, as an end does. Agents announce `touch-cancel`, which the relay reads to keep the end that follows a cancel out of the watcher feed.
- Updated dependencies [d015a87]
- Updated dependencies [9a0ac35]
- Updated dependencies [4f315a8]
- Updated dependencies [3b600c8]
- Updated dependencies [f4f59a5]
- Updated dependencies [41b8494]
- Updated dependencies [61560fd]
- Updated dependencies [ae37d23]
- Updated dependencies [6b8bb08]
- Updated dependencies [5bb81f5]
- Updated dependencies [fcc3c9b]
- Updated dependencies [e741247]
- Updated dependencies [dca8ae8]
- Updated dependencies [bee37cc]
- Updated dependencies [24a5629]
  - @tapflowio/protocol@0.33.0
  - @tapflowio/agent-core@0.33.0

## 0.32.0

### Patch Changes

- Updated dependencies [78a6545]
- Updated dependencies [f967adf]
- Updated dependencies [66fa54f]
  - @tapflowio/protocol@0.32.0
  - @tapflowio/agent-core@0.32.0

## 0.31.0

### Patch Changes

- Updated dependencies [3f53fb4]
- Updated dependencies [990b959]
  - @tapflowio/protocol@0.31.0
  - @tapflowio/agent-core@0.31.0

## 0.30.0

### Minor Changes

- 724835d: An app can be launched with launch arguments and, on iOS, environment variables (#1047). A flow writes `launchApp: { arguments, env }`, and MCP's `launch_app` takes the same two inputs. Arguments are a map of strings, whole numbers, booleans and lists of strings: iOS receives them as `-key value` after the bundle id, which `UserDefaults` reads, and Android as intent extras typed by value. `env` reaches the app's process on iOS and is refused on Android, which has no such channel. A launch carrying either restarts a running app, since a running process has already read its arguments.

  Nothing is dropped silently. One check in `@tapflowio/protocol/launch` refuses the same keys and values at flow load, at the MCP tool, at the relay and at the agent: fractions, keys written with their iOS dash, environment names tapflow's network hook depends on, and launches longer than 8,192 characters. The relay advertises `launch-options` in `agents:listed.features` and refuses arguments for an agent without the `launch-options` capability; clients check the feature before sending, and fail a launch whose `app:launch-done` does not name the applied keys. Run records show argument values and mask env values.

- d5432ce: An app can have launch defaults in `tapflow.config.json` (#1047): `launch.<bundle id>` with `arguments`, `env`, and `envFrom`, which reads an environment value from another variable by name so a secret stays in `.env`. The relay merges them into every `app:launch` for that app (the dashboard's Launch button, MCP `launch_app`, a flow's `launchApp`), key by key with the caller's values winning. An invalid entry, an unset `envFrom` variable, or one naming the relay's own secrets stops the relay from starting; only the commands that start a relay read the section, so `tapflow doctor` and the agent are unaffected.

  Defaults a device cannot take are left out with a warning rather than failing the launch: env on an agent without the new `launch-env` capability (only iOS has it), everything on an agent without `launch-options`. A launch carrying only defaults is marked `defaultsOnly` to the agent, and Android launches without them when no single launcher activity resolves. `app:launch-done.applied` names what reached the app; `RelayClient.launchApp` and `TapflowClient.launchApp` return it, `FlowDriver.launchApp` may resolve to it, run records append the defaults' keys to the `launchApp` step, and MCP's `launch_app` result carries it.

### Patch Changes

- Updated dependencies [16c78be]
- Updated dependencies [724835d]
- Updated dependencies [d5432ce]
  - @tapflowio/agent-core@0.30.0
  - @tapflowio/protocol@0.30.0

## 0.29.0

### Minor Changes

- c5acd02: `device:lease` asks the relay to choose a device instead of naming one. In one step the relay picks a free device of the platform, or of the build's platform, makes the asker its holder and boots it. It takes a device automation left up first. Otherwise it boots one on the Mac with the most memory left that its boot gate, automation cap and resource checks would let through. Those checks are asked without being recorded, so a Mac passed over is not charged a refusal. A device of automation's on another tier counts as a boot, as the boot itself would judge it.

  It never takes a device in a person's idle countdown (including one an AI client handed back to them), one a person booted, one starting or stopping outside the relay, or one that was up before the relay booted it. The answer is `device:leased`, followed by the boot's own `device:ready` or `device:boot-error` with the lease's `requestId`; a lease that cannot be served gets `device:lease-refused` with a reason and whether waiting can help. `agents:listed` gains `features: ['device-lease']`, so a client can tell a relay that would drop the message.

  `RelayClient` gains `lease()`, which leaves the session again if the join or boot after the choice fails, `canLease()` and a `clientId` option, so the clients of one run are one holder. `AdmissionReason` gains `all-held`.

- 34287be: A run decides which flows apply before it touches a device. `isEligible` in flow-runner is the one place that decides, for `tapflow flow run` and MCP's `run_flow` alike. With a build, a flow whose `appId` differs from the build's bundle id is skipped and the line names both ids; until now `appId` was read only by `clearState`, so a flow for another app ran and failed on its first selector, which read as a regression. A flow can carry `tags`, and `flow run --include-tags` / `--exclude-tags` pick by them (include is any of, exclude wins). A skipped flow is not a failure, but a run where none ran exits 2 before choosing a device, so a CI job that tested nothing does not pass. The build's bundle id is read from `GET /api/v1/builds/:id`; only a 404 is an error, and a token without `builds:write`, no token or no answer leaves the app check out with one line. The run record keeps a skipped flow and why (`skipReason`), the runs page and `list_runs` count them, and JUnit lists them as `<skipped>`. The relay migrates `flow_run_flows` to allow it. A new CLI on an older relay warns once that skipped flows are not recorded and records the rest.
- 00b8d3f: `tapflow flow run --parallel N` shares a run's flows across up to N devices (1–16) the relay chooses. Each device is leased (`device:lease`): the relay picks a device automation left up, or boots one, and resets it with the run's reset (unless `--no-reset`); the run installs the build on it and the device takes flows off one queue until none are left. Every device is held under the run's one client id, so the relay sees one run. `--platform ios|android` names the platform of a run without `--build`; with one, the relay reads the build's. `--parallel` cannot be combined with `--device` or `--session`, and a relay that cannot lease is told apart before anything waits.

  A device that cannot boot or install, or whose flow fails outside the app, leaves the run and is excluded from the run's later leases; its flow is not replayed, and the other devices go on. Flows no device ran end the run with exit code 2, as a relay with no device of the platform does. Output lines are prefixed with the device's name, each flow is recorded with the device it ran on, and each device cuts its own videos.

  `@tapflowio/flow-runner` adds `toJUnitXmlSuites`, which writes a `<testsuite>` per device, skipped flows in a `tapflow-flows (skipped)` suite and flows no device ran as `<error>` cases in a `tapflow-flows (not run)` suite, so a CI report does not read them as green; `toJUnitXml`'s output is unchanged. It also adds `leasedSessionOf(error)`, the session a lease had been given before its join or boot failed, so a caller sharing devices can keep that one out of later leases.

- c9f1ff8: The relay caps how many devices automation keeps running on each Mac (`TAPFLOW_MAX_AUTOMATED_DEVICES`, default half the Mac's memory in GB, 1–8; an Android emulator counts as two). Each session remembers who cold-booted its device (`lastBoot`), past the holder leaving. An automated cold boot past the cap shuts down the longest-running idle device automation started, once the gate lets the boot through; with none idle it is refused with the new `BootRefusalReason` `host-at-capacity`, which flow-runner and MCP wait out. An automated boot refused for `host-memory-critical` also shuts down one idle automation device, one at a time per Mac. An automation client that joined a device during a person's idle countdown restarts the countdown when it leaves.
- 1e41b29: The relay boots one device at a time per Mac. A boot holds the Mac's slot from the moment it is let through until the device has settled — its CPU flat across three reports, or a cap — because the boot is what slows the other sessions on that Mac. An automated boot (flow runner, MCP) that finds the slot taken is answered with `device:boot-error` carrying `reason: 'host-booting'`. A person's boot is never refused: it waits in the Mac's one reservation, ahead of any automated retry, for at most 60 s. While a boot holds the slot, the `session:start` CPU check is paused for that Mac. `tapflow flow run` waits out a refusal with backoff, letting go of the session while it waits, for up to `--admission-timeout` (600 s). flow-runner exports `retryAdmission`, `admissionRefusalOf` and `AdmissionRefusedError`; MCP's `boot_device` says the Mac is busy and to call it again.
- 64a7bc0: The boot gate refuses new devices on a Mac whose kernel reports critical memory pressure. Agents report `kern.memorystatus_vm_pressure_level` as `agent:resources.resources.memoryPressure` (`normal`, `warn`, `critical`; macOS only, absent elsewhere). While an agent on a Mac reports `critical`, the relay refuses automated cold boots there with `device:boot-error` `reason: 'host-memory-critical'`, and holds a person's cold boot in the reservation as it does behind another boot; the reading lapses 15 s after the last report that said so. `device:boot-waiting` carries an optional `reason` and is sent again when the wait's reason changes. flow-runner and MCP treat any `reason` on a refused boot as a busy Mac, including one they do not know (`AdmissionReason`, `'unrecognised-refusal'`), so a newer relay's reason is waited out instead of failing the run.
- d310508: `tapflow flow run` resets the device before its flows, and `--no-reset` turns that off. `device:boot` takes `runReset: { uninstall, clear }` (app ids), which a relay drops rather than refusing the boot when it is malformed; the agent carries it out after the device is up and before `device:ready`, and reports `runReset: { done, failed }` there as `RunResetItem`s. iOS uninstalls the apps the run will install, clears the files of the rest, waits for `simctl bootstatus` on a cold boot, then resets the keychain, `simctl privacy` grants, pasteboard and simulated location; Android `pm clear`s every named app and clears the clipboard over gRPC. `agent-core` adds `runResetSteps`, `resetApps` and `RESETTABLE_APP_ID`, which keeps an id that is not an app id away from `adb shell`. `RelayClient.bootDevice` now returns what the ready said (`BootOutcome`). Run records gain `device_reset_json` (migration 019), written as `requested` at creation and filled from `POST /api/v1/runs/:id/device` right after the boot; the run page shows it.
- d4055b4: A run can choose which background services an iOS simulator boots with. `device:boot.payload.serviceTier` (`{ name: 'stock' | 'lean' | 'slim', keep }`) asks for a tier; the iOS agent writes exactly that tier's launchd overrides before the boot — reverting the previous one first, so a device a run left slim comes back to a person on exactly the default tier — and restarts a running device that is on another tier. A boot that asks for none gets `agent.lean`'s tier, as before. Each device reports its current tier on register and on `device:ready`, and the relay counts a restart onto another tier as a cold boot for the per-Mac boot gate. `tapflow flow run --service-tier slim --keep push,photos` asks for it; flow-runner exports `parseServiceTier` and `SERVICE_FEATURES`; agent-core exports `sameServiceTier`. `LeanStore.apply` is now private: change a device's tier through `setTier`.
- 486b1d3: The UI tree carries a text field's placeholder as its own field, `placeholder`, and a bare-text selector falls back to it after label. A field with no label and no identifier could not be found by any selector before; `tapOn: "Nickname"` now finds it. The placeholder is the last stage, after a partial label, so a step that found an element before finds the same one now, and it never matches in part. A step that found nothing because the field had only a placeholder now sees it: `assertNotVisible` on that text, which always passed before, now fails while the field is on screen. iOS reads it from `placeholderValue`, which it keeps after a value is typed. The relay's inbound schema lists the field, so it reaches clients. Android is unchanged for now.

### Patch Changes

- 0e18ee1: Follow-ups to service tiers. **The feature list is renamed from `allow` to `keep`** (`serviceTier.keep`, `tapflow flow run --keep push,photos`) before any release carried it: "allow push" read as granting the app a permission. `--service-tier stock --keep ...` is refused, since stock switches nothing off. The run record keeps the tier a run asked for (`serviceTier`, migration 018), and the run page shows it. The dashboard marks a running device a run left slim (**Most services off**) and says in the info card that a restart turns its services back on. `tapflow doctor` counts devices by tier (`on (2 devices: 1 lean, 1 slim now)`). And a simulator whose override marker cannot be read is put back on its plist defaults for every label a tier can touch, instead of having its current overrides recorded as the originals and left off for good: `LeanStore` takes the managed labels as its second constructor argument (`MANAGED_LABELS`).
- Updated dependencies [1445649]
- Updated dependencies [fe644c9]
- Updated dependencies [c5acd02]
- Updated dependencies [c9f1ff8]
- Updated dependencies [1e41b29]
- Updated dependencies [64a7bc0]
- Updated dependencies [d310508]
- Updated dependencies [0e18ee1]
- Updated dependencies [d4055b4]
- Updated dependencies [486b1d3]
  - @tapflowio/protocol@0.29.0
  - @tapflowio/agent-core@0.29.0

## 0.28.1

### Patch Changes

- @tapflowio/protocol@0.28.1
- @tapflowio/agent-core@0.28.1

## 0.28.0

### Minor Changes

- 708fb82: `tapflow flow run` records each run on the relay (`/api/v1/runs`) when it has a token: flows, steps, failure screenshots, device, build and CI context (provider, branch, commit, link to the CI run). Recording never changes the result or exit code; `--no-record` turns it off. A cancelled run leaves its session and exits 130 (SIGINT) or 143 (SIGTERM). `RelayClient.clientId` is now readable, so a run record can name its runner.
- 1f4ace9: A recorded `tapflow flow run` now sends each flow's video to the relay beside the run record, cut from the device stream the runner already receives; a run's page on the dashboard plays it. Video never changes a run's result: it has its own queue, a refused or slow video call prints one line and the record carries on, and at the end of a run the record is sent first. The runner asks iOS agents for H.264 while recording. flow-runner exports `VideoTap`, `RelayClient.setStreamListener`, a `bootDevice` option `acceptH264`, and an engine option `onStep`.
- 56f42c4: `tapflow token set` stores the token the MCP server and `tapflow flow run` read from `~/.config/tapflow/credentials.json`, from a hidden prompt or stdin, after checking it with the relay; it is stored for `--relay`, else `TAPFLOW_RELAY_URL`, else `ws://localhost:4000` — the clients' own default. `tapflow token status` lists the relays with a stored token and whether each still works, without printing tokens. A refused token's message names the command. flow-runner exports `writeCredential` (atomic, other relays kept, symlinked or foreign-owned files refused), `listCredentials`, `CredentialFileError` and `PAT_PATTERN`.
- 9b10eb4: Dashboard: a watch page (`/automation/sessions/<id>`) shows, read-only, the device an AI client is driving; it is reached through the link below, and the QA session's device list says which AI client holds a device. `connect_device` returns `watchUrl`, and `tapflow flow run` prints it outside CI. The relay sends `watchUrl` only when it knows an address teammates can open (a tunnel or `relay.url`); otherwise the client builds the link from the relay address it dialled.
- ce73d00: A recorded `tapflow flow run` now keeps the screen each passed flow ended on, as the evidence that it passed, and the dashboard's Flow Runs page shows it under the flow. The flow runner's engine takes `captureLastScreen` and returns `lastScreenshot`; it is off by default, so MCP's `run_flow` is unchanged.
- d17a75f: Watch a session an AI client is driving, read-only. `session:start` gains an optional `clientKind` (`dashboard`, `mcp`, `flow-runner`), which the MCP server and the flow runner now send. A session held by an AI client can be watched by a signed-in teammate through the new `watch:start` / `watch:stop`, answered by `watch:started` / `watch:refused` and followed by `watch:holder-left` / `watch:ended`. The device list names the AI client driving a device (`holder`), and an AI holder's `session:joined` carries `watchUrl`. All additive: an older client is simply not watchable, and an older relay ignores the new messages.
- e54cf56: A `tapOn` that matches nothing or several elements carries up to three suggested lines on its failed step (`StepResult.suggestions`), each verified to tap exactly one element on the screen it failed on. `tapflow flow run` prints them as `try:` lines and records them; the relay stores them whole (an over-long one is dropped, never cut) and the run page shows them with a copy button; `get_run` passes them to an agent. Not for `assertVisible`. An input field is suggested by its `id`, never its label.
- a25002d: The MCP server and `tapflow flow run` read their token from `--token`, then `TAPFLOW_TOKEN`, then a credentials file (`~/.config/tapflow/credentials.json`, `XDG_CONFIG_HOME` or `TAPFLOW_TOKEN_FILE`) keyed by relay origin. A token the relay refuses is re-read from the file and retried once, and the MCP server reconnects with a rotated token on its next tool call, so replacing a token no longer means re-registering the server. The MCP server no longer requires a token to start: the relay decides, and a refused connection exits naming the relay and the fix. Every 401 says which relay refused which token and how to fix it. flow-runner exports `resolveToken`, `fetchWithToken`, `tokenRefusal` and `TokenSource`; `RelayClient` also takes a `TokenSource`.
- acaf4dc: A session's watchers get `watch:action`: what its holder did, built by the relay from the input and app commands it passed on (tap or swipe at the gesture's end, key with character keys unnamed, button on release, typing as a character count, launch, install, clear-state, open-url without the URL) and from the holder's optional `session:activity` label. flow-runner exports `activityLabel(step)`, a step's name with typed text, URLs and character keys left out, and `onStep` carries it on a step's start; `RelayClient.activity` sends it. `tapflow flow run` and the MCP server's `run_flow` send one per step. The watch page lists the last 100 and marks taps and swipes on the device.

### Patch Changes

- aba23d1: `launchApp` now waits for the app's screen before the flow moves on (how it decides the screen is up is in the e4b34fd entry below). The wait never fails the step: a tree query that fails is left to the next step to report. A coordinate step sent right after launch — `scroll`, `swipe`, `inputText`, `pressKey` — used to be acknowledged and dropped by an app that was not on screen yet, so it passed while doing nothing. A failed step's message no longer reports the runner's own query, cut off at the step's deadline, as `last query error: … aborted due to timeout` when the screen was read and the selector simply never matched.
- 9b68ce4: `session:start` takes `stream: false` from a client that does not read the device stream, and the relay then sends that holder no frames (video or audio); watchers are unaffected. The MCP server always joins this way, and the flow runner does when no stream listener is set before joining (`tapflow flow run` without video recording). An older relay drops the key and keeps sending.
- e4b34fd: `launchApp` waits until the app's UI-tree structure (role, label, id of each element) holds still for a second, where 0.27.1 ended as soon as the app's process started. An app that draws its own splash is therefore not taken as ready on the splash, and a screen with no tree elements (a game, a canvas) moves on after a second; a screen that never holds still moves on 3 s after its first read. The Android agent launches with the launcher's intent through `am start -W` (bounded at 10 s, `monkey` as the fallback), so its launch reply comes after the app's first frame, or once that 10 s bound runs out. The `launch_app` MCP tool says that returning does not mean the screen is up.
- 0cb1d82: A failed `tapOn` suggests an image only when its name matches the one written, ignoring case, spacing and punctuation. An image's label is usually an asset name, so a near match pointed at an icon nobody meant: a missing "Donuts" card suggested the donut icon of an order row.
- Updated dependencies [9b68ce4]
- Updated dependencies [d17a75f]
- Updated dependencies [acaf4dc]
  - @tapflowio/protocol@0.28.0
  - @tapflowio/agent-core@0.28.0

## 0.27.1

### Patch Changes

- Updated dependencies [036c681]
  - @tapflowio/agent-core@0.27.1
  - @tapflowio/protocol@0.27.1

## 0.27.0

### Patch Changes

- 4cf9ecc: Removes code nothing used: the dashboard's old session list and its relay plumbing, and lint directives that disabled rules the config never enables. No behaviour changes.

  Backfills: #900, #926

  <!-- changelog: internal — dead code and unused lint directives, nothing a user can observe -->

- b8ce411: A `device:boot` stranded by an agent restart is now settled by the relay instead of the client (#885). The relay tracks in-flight boots by the agent socket they were dispatched to and answers only the ones tied to the replaced socket with a correlated `device:boot-error`, sent after `session:rebound` — so a boot the new agent is already handling completes normally instead of failing with "never saw this request". The failure still carries the rebound cause and reads as environmental. A new client against an older relay no longer has the client-side workaround and waits out the boot deadline again, as before #865: slower but correct, and intentional, since the relay and the clients upgrade separately.
- Updated dependencies [751fc4b]
- Updated dependencies [6f9c923]
- Updated dependencies [751fc4b]
- Updated dependencies [2c5b184]
- Updated dependencies [57e91d3]
  - @tapflowio/agent-core@0.27.0
  - @tapflowio/protocol@0.27.0

## 0.26.1

### Patch Changes

- @tapflowio/protocol@0.26.1
- @tapflowio/agent-core@0.26.1

## 0.26.0

### Patch Changes

- @tapflowio/protocol@0.26.0
- @tapflowio/agent-core@0.26.0

## 0.25.0

### Minor Changes

- 761db41: A relay that closes the connection is reported with its close code and reason. A token the relay refuses, such as one without the `view` scope, used to surface as "not connected to relay" or "relay connection closed" with nothing to act on; both errors now end with, for example, `(relay closed 1008: Forbidden: this token lacks the 'view' scope needed for device sessions; create an API-type token)`.

### Patch Changes

- @tapflowio/protocol@0.25.0
- @tapflowio/agent-core@0.25.0

## 0.24.0

### Patch Changes

- e03c9da: `tapflow flow run` now exits 2 when every failed flow failed for environmental reasons (relay, agent or session level: a refused input with an environmental reason, a session lost to an agent restart, a dropped relay connection). Those used to reach CI as exit 1, reading as product regressions on the dashboards that rely on the 1-vs-2 distinction. Selector, assertion and other product failures still exit 1, successful runs still exit 0, and a run with both kinds keeps exit 1 so a real regression is never masked by a blip. The engine carries the kind on the flow result, so consumers never branch on prose; `run_flow` (MCP) now also returns `failureKind` and classifies input refusals the same way as the CLI. Fractional `durationMs` values (e.g. 250.5) stay valid as on 0.23.0.
- Updated dependencies [2700746]
  - @tapflowio/agent-core@0.24.0
  - @tapflowio/protocol@0.24.0

## 0.23.0

### Patch Changes

- Updated dependencies [e63e410]
  - @tapflowio/protocol@0.23.0
  - @tapflowio/agent-core@0.23.0

## 0.22.0

### Patch Changes

- @tapflowio/protocol@0.22.0
- @tapflowio/agent-core@0.22.0

## 0.21.0

### Patch Changes

- Updated dependencies [7d8eb4e]
  - @tapflowio/agent-core@0.21.0
  - @tapflowio/protocol@0.21.0

## 0.20.1

### Patch Changes

- @tapflowio/protocol@0.20.1
- @tapflowio/agent-core@0.20.1

## 0.20.0

### Patch Changes

- Updated dependencies [becbe77]
- Updated dependencies [3f18f70]
- Updated dependencies [cb04a51]
- Updated dependencies [5e2fcc5]
- Updated dependencies [7152b21]
- Updated dependencies [faeaae9]
- Updated dependencies [4901c8c]
- Updated dependencies [d238c34]
  - @tapflowio/agent-core@0.20.0
  - @tapflowio/protocol@0.20.0

## 0.19.0

### Minor Changes

- 2bf043f: Say why a session-scoped failure happened in four places that did not, and declare what each client does with every message it can receive

  Both clients decorate a failure with what the relay has told them about that session — so a caller reading
  "No booted device" also learns that the agent reconnected and cleared its binding. The mechanism was shared
  and the coverage was not.

  What a user can observe:

  - **A refused `connect_device` now says which of the three refusals it was.** It used to report the relay's
    prose alone, so "the device is open in another browser session" and "this Mac is over its resource
    ceiling" arrived as sentences a model had to guess at rather than the closed reason it can act on.
  - **A failed screenshot or UI-tree query says what is wrong with the _session_.** They reported what the
    relay said about the request and nothing about the session it belonged to — so a query failing because
    the agent reconnected and dropped its device binding read as a bare 409. `flow-runner`'s screenshot was
    worse: an HTTP status alone. That is the least useful moment for it, since a screenshot is usually being
    taken to explain a step that has already failed.

  Those four were never reverted; they were never written. A static check now holds every construction in
  both clients to reaching the session record, which is what #546 asked for — and finding the rule took three
  attempts, because anchoring on `throw`, on the error's class, or on the method's name each let a real case
  through. Anchoring on the construction and asking whether the expression reaches the record covers the
  rejections inside closures too, which is where the highest-leverage one lives: a single deleted call in
  `waitFor` would strip the cause from every request's timeout in the file.

  Each package also gains an `inboundDisposition` module: a declaration, per message a browser socket can
  receive, of whether this client reads it and what it does — or why it deliberately does not. The compiler
  owns the key set, so a message added to the wire breaks both files until someone decides. Unlike the
  dashboard's equivalent, the check runs in both directions: an entry claiming a message is ignored fails if
  anything in the package starts reading it.

- c67a690: Stop waiting when the answer is never coming: leaving a session fails what it was waiting on, and a dead session fails a flow step now instead of at its timeout

  Both clients waited out their full deadline for replies that could not arrive. Three cases, one shape.

  What a user can observe:

  - **Disconnecting from a session no longer leaves a request hanging for thirty seconds.** An AI agent that
    calls `disconnect_device` while a `boot_device` is still in flight — ordinary, because tool calls run in
    parallel — used to get a bare timeout half a minute later. It now fails immediately and says the
    disconnect is what ended it. The message still warns that the request may have reached the device
    anyway, because leaving does not undo what was already sent.
  - **A worse version of that could report a boot that never happened as success.** Re-joining a session
    reuses its id, so a reply meant for the new join could satisfy a request from before the disconnect.
    Nothing shipped could reach it — a missing field on one message happened to be in the way — but it was
    one field away, and it is now closed at the cause.
  - **A flow run whose device dies stops blaming the wrong thing.** When the agent restarts mid-run the
    device binding is gone, and nothing in a flow can restore it — flows boot once, before the first step.
    Every remaining step used to poll for its full timeout and then fail with "no element matched",
    pointing at the selector — a restart three steps into a ten-step flow spent eighty seconds saying the
    wrong thing. Those steps now fail as soon as the query does, and say the session needs booting again.
  - **The relay's fifteen-second grace is untouched.** While it holds a session open for an agent that may
    come back, queries keep retrying exactly as before. That window is what the retry is for, and cutting
    it short would kill runs that recover.

  `@tapflowio/flow-runner` exports one new error, `SessionLeftError`, alongside `SessionEndedError`. They are
  deliberately separate: one means the relay ended the session, the other means the caller walked away from
  one that is still there, and they call for different next steps.

- 57981a1: fix(flow-runner): await the input ack, and read the refusal's reason

  Two of the four findings in #512 — the two that need no retyping of the inbound.

  ## A refused input was reported as a UI problem

  `tap`, `swipe` and `pressKey` were fire-and-forget. They minted the correlator the terminal frame
  declares required and then read nothing, so a refused input passed silently: the next `assertVisible`
  polled until its step deadline and the flow failed with "selector not found". The cause was
  `not-booted`, `channel-starting` or `channel-unavailable`, and none of them reached the report.

  For a test runner that is the worst place to lose a cause. The agents answer every terminal input (#484,
  #488) and the relay answers when it cannot reach one (#492), so the information was already on the wire.

  What this fixes is the **message**, not the classification: `runFlow` catches every step throw as a flow
  failure and the CLI maps that to exit 1, so a refusal whose cause is entirely environmental still reaches
  CI as a flow failure rather than the exit 2 this package's AGENTS.md reserves for it. Routing it there
  needs a failure kind the engine can distinguish, which is a separate slice.

  The three now await `input:done` / `input:error` correlated by `requestId`, and a refusal fails the
  step with the reason on it. **`RelayClient.tap` and `pressKey` therefore return `Promise<void>` rather
  than `void`.** `FlowDriver` already declared them `Promise<void>` and `RelayDriver` was swallowing the
  synchronous return inside an `async` wrapper, so the engine is unchanged; a direct caller of
  `RelayClient` that ignored the return now has a promise to ignore, and a refusal it ignores becomes an
  unhandled rejection rather than silence.

  **No automatic retry, deliberately.** `channel-starting` is the reason that would succeed 200ms later
  and retrying it here would be one line, but the retry belongs to whoever owns the step's timeout, not
  to a transport method that cannot see it. Naming the reason is what makes that decision possible;
  today it is not even visible.

  **A missing ack fails the step, but is never reported as a drop.** `mcp-server` treats ack silence as
  success (#457) because an LLM re-observes the screen and recovers; a flow replays a fixed script and
  cannot, so it fails. It does not, however, claim the input was dropped: `IOSAgent.ackInput` awaits an
  untimed `simctl list` on the first input after a boot, on the same Mac the relay gates at 80% CPU, so a
  late ack can belong to an input that landed. The failure says "not confirmed — may have reached the
  device".

  A `console.error` names the two causes the client cannot tell apart — an agent predating input
  correlation, whose acks carry no `requestId` and will never match, or a slow one — once per session.
  **Only for a deadline.** A closed relay reaches the same failure and is not evidence about the agent at
  all: every caller sends before awaiting, so the input has already left this process, and a close says
  only that we stopped being able to hear. Printing the version-skew diagnosis there would accuse an
  agent that may be perfectly current, in the one place an operator goes looking.

  ## The join read the prose and discarded the reason

  `session:start` refusals were reported by throwing `msg.message`. `reason: SessionStartFailure` is
  required on that message and #506 added it precisely because branching on free prose was the bug — the
  dashboard handled two of three wordings and dropped `Session busy` silently. This client was still
  doing the thing the field exists to replace, so three outcomes wanting different responses were
  indistinguishable: retry works, nothing is ever coming, or the Mac is over its ceiling.

  `joinSession` now throws `SessionJoinError`, exported from the package entry, carrying `reason`. It
  deliberately does **not** rank the three. A draft exposed a `retryable` getter true for `session-busy`
  alone, and reading the relay refutes it in both directions: `session-busy` is another browser socket
  being open, which is a person holding the device in the dashboard and can last hours, while
  `agent-resources-exhausted` is a _sampled_ CPU/memory reading over 80% — a build spike that clears in
  seconds and is re-read on the next attempt. The transient one was the one marked permanent. Ranking them
  needs to know whether the caller can wait and what else it could pick, which is the run's business.

  A reason this build does not know reads as `'unknown'` rather than passing through. The guard's member
  list lives in this package because `protocol`'s entry must erase under `import type`, and it is a
  `Record<SessionStartFailure, true>` rather than a string array, so the union growing is a compile error
  here instead of a silent widening.

  Findings 1 and 4 of #512 are not in this change. The first is already fixed (`error` carries an address
  as of L5d). The fourth — no client handles `session:terminated`, `session:agent-away` or
  `session:rebound`, so an agent dying mid-run costs a 120s install deadline instead of a first-second
  diagnosis — is a separate slice.

- e55371c: **Requires Node.js ≥ 22.** Node 20 reached end of life on 2026-04-30 and no longer receives security patches.

  Three declarations disagreed about what was supported, and none of them matched what was actually run. The manifests said `>=20.12.0`, the documentation said "≥ 20" — meaning 20.0.0 — and CI ran 20 while Docker ran 22 and the release job ran 24. There was also a band that was declared but unusable: every `undici` 7.x requires Node `>=20.18.1`, so 20.12 through 20.17 could not complete a development install regardless of what the manifests promised.

  The floor is now 22 everywhere, and 22 is a version that will be tested rather than merely claimed — CI runs the suite on both 22 and 24. That is the part that had been missing: `>=20.12.0` was declared for a year and never once exercised on 20.12, which is how it drifted below what the dependency tree already required.

  `tapflow`, `@tapflowio/flow-runner` and `@tapflowio/mcp-server` declared no `engines` at all and now do. `tapflow` is the package installed with `npm i -g`, so until now the CLI announced no Node requirement to the people most likely to need it.

  `tapflow doctor` moves with it and reports `Node ≥ 22 required` below the floor. Without that change it would have printed a green check on Node 20 while the package manifest called the same version unsupported.

  Node 22 is supported until 2027-04-30; Node 24 is the active LTS. Containers and the published image now run 24.

- 1123d63: fix: read the relay's session-lifecycle messages instead of dropping them

  The last finding in #512. The relay reports a session's fate on three messages — `session:agent-away`,
  `session:rebound`, `session:terminated` — and sends them **without closing the socket**. Both clients
  were browser-role sockets receiving all three and discarding them, so the `close` handler never ran, no
  waiter was ever settled, and a flow learned that its agent had died by burning a 120s install deadline.

  ## The worse half was not the deadline

  `mcp-server` reported an input as **landed** while the relay was saying the agent was gone. Silence from
  a session that has never acknowledged an input takes the optimistic path — that exemption is for agents
  predating the ack contract — and `agent-away` is exactly when the ack cannot come: the relay only refuses
  inputs sent _after_ the agent's socket closes, so one already in flight gets nothing at all. The
  exemption's usual case is the first input after a boot, which is the same input. So #457's defect was
  reachable through a door the client could see through and was not looking at. It now reports "could not
  confirm", naming the agent's departure as the cause.

  `flow-runner` had the mirror image: `warnInputAckSilence` accused the agent of predating input
  correlation or of being slow, both false when the relay has already said the agent left. That
  accusation is withheld now, on the same reasoning that already withheld it for a closed socket.

  ## Only `session:terminated` settles a waiter

  The other two are **ambiguous about a request in flight**, and this is the part that looks like an
  oversight and is not. Both agents reconnect without restarting the process, so the request is still
  executing and its reply closure reads the socket at _completion_ time: finish after the reconnect and
  the reply lands on the new socket, the relay forwards it to the same session, and the waiter matches it
  on `requestId` and resolves. Finish during the backoff and the socket is null and the reply is dropped.
  So a rebound is not evidence that no answer can come, and rejecting on it would fail requests that
  succeed today — which is what the relay's 15-second grace window exists to protect. Both are held as
  state and read at the deadline instead, which is where they turn "timed out" into a cause — three of
  each client's waiters are shorter than that 15-second window and three more sit exactly on it, so those
  never hear the outcome message at all.

  A rebound leaves the session needing `boot_device` again, because the agent's reconnect clears its own
  device bindings. It does **not** reset the device: the simulator stays booted and the app stays running,
  so the advice says so rather than sending a caller at a reinstall it does not need.

  ## Also

  - Waiters now carry their session, so one session ending settles that session's requests and no others.
    `agents:list` carries no session on the wire and is explicitly unaffected.
  - `mcp-server` refuses a `shutdown_device` on a terminated session locally, saving a round trip and
    naming _why_ the session was dropped — which the relay's generic "session not found" cannot. It was
    written when this was the one command the relay dropped in silence; #542, in this same release, gave the
    pair a `device:shutdown-error`, so the local refusal is now an improvement on an answer rather than a
    stand-in for none.
  - `mcp-server`'s timeout and disconnect branches are distinguished by error class rather than by
    comparing the message string, which stopped being reliable the moment a deadline started carrying why
    it expired.
  - `flow-runner` exports `SessionEndedError` from its package entry, so a consumer can branch on the type
    rather than on the message — the thing the point above stopped doing internally.

### Patch Changes

- 15593db: A boot that will not finish says so, instead of letting you wait

  Two halves of one question — what ends the wait for a device to come up — and both used to be answered by
  a timeout somewhere else.

  What you can observe:

  - **A boot that gets overtaken fails immediately, with the reason.** Re-pick a device while the first one
    is still starting, or shut it down mid-boot, and the agent used to abandon the earlier boot silently.
    Nothing was sent in either direction, so whoever asked found out by waiting: 30 seconds for an MCP
    caller, two minutes for a flow run, forever for a spinner. An abandoned boot is now answered on its own
    request — as superseded by a newer boot, abandoned by a shutdown, or invalidated by the agent losing the
    relay — whenever the agent still has an open connection to send that answer on. When it does not, the
    paragraph at the end of this note applies instead.
  - **A slow cold boot is no longer reported as a failure that never happened.** The agents poll a booting
    device for up to 90 seconds (iOS) or 120 (Android) and then explain what went wrong. `mcp-server` gave
    up at 30 — inside both — so a device that was simply slow came back to the model as a bare timeout
    while the explanation was still on its way. `flow-runner` sat at exactly Android's 120, which left no
    room at all. Both now wait past the agent, and a check across the packages keeps them there: the
    numbers may change, the relationship may not. The cost of waiting longer is worth knowing: a wedged
    relay now blocks an MCP caller for three minutes rather than 30 seconds, so a host whose own tool
    timeout is shorter will cut in first with a message of its own.
  - **A tester is no longer told a boot failed when the failure belongs to a boot they replaced.** The
    viewer reports the failure of the boot it is waiting on, and an uncorrelated one — which is how a dead
    video stream is reported, and has no request behind it — exactly as before.
  - **Losing the relay mid-boot no longer leaves Android finishing a boot nobody owns.** Both agents drop
    their device state when the connection goes, but a boot already running holds its own reference to
    one; on Android it ran to completion against that, standing up a video stream and announcing the
    device ready for a session that no longer existed. iOS has invalidated in-flight boots there since its
    helper-leak fix. The two now agree.

  One thing deliberately stays silent: a boot abandoned when the agent has no open connection to the relay.
  The reply's own channel is what is missing. That case is covered by the relay, which declares the agent
  away and ends the session's waits inside its grace window — and `sendMsg` now checks that the socket is
  open rather than merely present, because sending to a closing one buffers the message and reports nothing,
  which is how an answer becomes a silence.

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

- 0c63c1b: A session belongs to whoever opened it, not to one of their connections

  Two defects met on the same two lines, and both came from the relay answering "who holds this session?"
  with a socket.

  What a user can observe:

  - **Nobody else can power off a device you are using.** Any signed-in client that knew a session id could
    shut down a colleague's simulator mid-test. The check that stops it could not be added before, because
    the browser tab that holds a session and the one that sends the shutdown when you navigate away are
    different connections — so refusing "not the holder" would have refused the tab's own cleanup and left
    devices running.
  - **A Wi-Fi blip no longer costs you your session.** The relay treated a connection as present until TCP
    or a heartbeat noticed otherwise, up to a minute after a laptop went to sleep. Returning within that
    window meant being told the device was in use — by yourself. The tab is now recognised as the same tab, and the
    session is simply resumed — unless you reload while the connection is down, which gives the page a new
    identity even though it is the same tab, and waits out the window.
  - **A device whose tester's connection died frees up in at most 45 seconds** rather than up to a minute,
    and no longer appears free while it is still in use. (A tester who leaves a tab open is a different
    case — that is the idle timer's, not this.) Both questions — "can I take this?" and the "In use" badge — now read the same signal, and
    that signal is when the holder last answered rather than a flag that read every healthy connection as
    gone for the length of a round trip.

  The relay reads an optional `client` parameter on the WebSocket handshake and pairs it with the signed-in
  user, so a leaked identifier is useless to anyone else's account. A connection that sends none is given one
  of its own, which is per-connection ownership — what it had before. The shutdown check is then relaxed for
  that session, because every one of such a client's connections is a stranger to the others and gating them
  would refuse the client's own cleanup — **but only for the same signed-in user**, so an older build never
  becomes a way to power off someone else's device. Whether an identity was claimed or granted is recorded by
  the relay, not read back out of the identifier, which the caller supplies.

  The dashboard sends one value per open page. Deliberately not stored: browsers copy that storage into a tab
  opened from another one, and two tabs sharing an identity would take each other's devices silently.

- 5ab537d: Type-check and lint the test trees

  Backfills: #537

  <!-- changelog: internal — a per-package `typecheck` script and a test-tree tsconfig; no runtime or interface change a self-hoster can observe -->

  Every package's build tsconfig excluded `src/__tests__` and eslint ignored it, so a test double could
  drift from the interface it doubled with both gates green. The manifests gained a `typecheck` script and
  the test trees a tsconfig of their own, which is the only reason this touches published files at all.
  What the gates then found was inside the tests: a double declaring `implements DeviceAgent` while missing
  two members, five duplicate object keys, a call passing one argument to a two-argument method, and a
  `test-utils` constraint no named message could satisfy.

  The CLI is `tapflow`, not `@tapflowio/cli` — the manifest name, which is what `changeset version` resolves.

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

- Updated dependencies [a5466b9]
- Updated dependencies [d63811f]
- Updated dependencies [15593db]
- Updated dependencies [42987e1]
- Updated dependencies [87cd901]
- Updated dependencies [4d4fe13]
- Updated dependencies [17a7484]
- Updated dependencies [513b17b]
- Updated dependencies [1ce516f]
- Updated dependencies [b5ea86d]
- Updated dependencies [a669e0a]
- Updated dependencies [ef2dac8]
- Updated dependencies [e55371c]
- Updated dependencies [e8b29b8]
- Updated dependencies [3f903c8]
- Updated dependencies [7ad6343]
- Updated dependencies [5ab537d]
- Updated dependencies [e84a2ea]
- Updated dependencies [b459157]
- Updated dependencies [2317d50]
- Updated dependencies [760e27a]
  - @tapflowio/protocol@0.19.0
  - @tapflowio/agent-core@0.19.0

## 0.18.0

### Patch Changes

- @tapflowio/agent-core@0.18.0

## 0.17.0

### Patch Changes

- @tapflowio/agent-core@0.17.0

## 0.16.0

### Minor Changes

- Flow-runner reliability and MCP session lifecycle.

  - **flow-runner: retry transient ui-tree query errors while polling.** Wait steps (`tapOn` / `assertVisible` / `assertNotVisible`) no longer fail the instant a query throws — e.g. the app not being in the foreground yet right after `launchApp`. The poll loop distinguishes transient failures (foreground race, idle timeout, network) from permanent ones (bad request, auth, missing session) and retries the transient ones until the step deadline, so waits are truly condition-based (no `sleep` workarounds). A stalled query is also bounded by an abort signal so it can't block past the deadline.
  - **flow-runner: `role` and `index` selector disambiguators.** The object-form selector takes two new optional fields — `role` (narrow by element kind, e.g. `{ label, role: button }` when a button and its inner text share a label) and `index` (0-based, pick the Nth remaining match, e.g. `{ role: cell, index: 2 }` for a label-less row). Additive: bare-string and `{ id }` / `{ label }` selectors are unchanged; the object form now needs at least one of `id` / `label` / `role`.
  - **mcp: `run_flow` installs the build before replaying** when `buildId` is set (parity with `tapflow flow run --build`), so `clearState` / `launchApp` find the app present; pass `install: false` to skip.
  - **mcp: `shutdown_device` tool** — powers a session's booted simulator/emulator down to free resources or force a cold boot, distinct from `disconnect_device` (which only leaves the session, keeping the device running).
  - Security: pinned `axios`, `protobufjs`, `body-parser`, and `js-yaml` past their advisories via `pnpm.overrides`.

### Patch Changes

- @tapflowio/agent-core@0.16.0

## 0.15.0

### Patch Changes

- @tapflowio/agent-core@0.15.0

## 0.14.0

### Minor Changes

- ba0a3d8: Automated QA axis: UI accessibility tree queries and the deterministic flow runner.

  - `query_ui_tree` (MCP) / `GET /api/v1/sessions/:sessionId/ui-tree` — unified element schema (`role`/`label`/`identifier`/`frame`/`enabled`), frames normalized 0-1 so a frame center feeds straight into `tap`. iOS reads the tree via a resident XCUITest runner inside the simulator — window-agnostic (no Simulator.app window required) and still no WebDriverAgent; Android via `uiautomator dump` with a device-side timeout.
  - `@tapflowio/flow-runner` (new package) + `tapflow flow run` — replay YAML flows with zero LLM calls: 10-step vocabulary, identifier/label selector resolution, condition-based waits, JUnit reports, failure screenshots, CI exit-code contract (0/1/2).
  - `run_flow` (MCP) — agents author a flow once, then replay it deterministically over the existing session.
  - New relay messages `app:clear-state` (reset app data — `pm clear` on Android, data-container wipe on iOS) and `input:type-done`/`input:type-error` (text-entry completion ack, so a following key press stays ordered). Text entry now waits for this ack: a self-hosted agent older than this release will not send it, so text steps time out — update the agent alongside the relay.
  - mcp-server and flow-runner graduate from the `experimental` dist-tag to the standard npm channel, versioned with the repo-wide fixed group.

### Patch Changes

- Updated dependencies [ba0a3d8]
  - @tapflowio/agent-core@0.14.0
