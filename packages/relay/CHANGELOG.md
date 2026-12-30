# @tapflowio/relay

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
- d39f170: `launchApp: { restart: true }` stops a running app and starts it again, keeping its data. `tapflow flow import --from maestro` writes it for a Maestro `launchApp` without `stopApp: false`, and puts a `clearState` at the start of a fully converted flow that opens the app first, unless the source clears the data itself or its first `launchApp` says `clearState: false` or `stopApp: false`.
- 0ee5e95: Flow Capture's Verify offers to keep a check whose number differed from Match, and keeps one already set to ignore its numbers when the number grew too long to be a check. The engine takes `judgeByShape` with `observeEffects` and answers with `StepResult.byShape`.

### Patch Changes

- 2a8ece1: A flow can take the device offline and bring it back with `setNetwork: offline | online`. The network is put back when the flow ends, passed or failed, and a cancelled run asks for it too. iOS needs the network extension on the Mac that runs the device.
- 932c6c6: A multipart upload whose parts are malformed no longer stops the relay: each upload route answers the parser's first error only (GHSA-839c-jg69-wj42).
- f6b90c0: The relay's Docker image ships `node-forge` 1.6.0. The relay does not use the code its advisories are about, so this only clears reports from image scanners; fresh npm installs already resolve it.
- 5f0ea47: `tapflow flow run --summary <path>` adds a Markdown table of the results to a file, and `--dashboard-url <url>` links the run's page in CI too, in the log, the summary and the `runUrl` of `--result`. In CI, a refused token or a failed connection no longer prints the relay's host. Signing in to the dashboard from a link opens the page the link was to.
- Updated dependencies [4ad13ba]
- Updated dependencies [d2fad91]
- Updated dependencies [d39f170]
  - @tapflowio/agent-core@0.39.0
  - @tapflowio/protocol@0.39.0

## 0.38.1

### Patch Changes

- a006020: The relay carries its database module, so it starts after an install with npm 12 or pnpm 10, which block install scripts. Node.js 22.14 or later is now required.
- Updated dependencies [a006020]
  - @tapflowio/agent-core@0.38.1
  - @tapflowio/protocol@0.38.1

## 0.38.0

### Minor Changes

- 5956865: On Android, `turnOn` and `turnOff` find an unnamed switch or checkbox by the title of its row, as in the Settings app and a Compose `toggleable` row. The UI tree gives such a control `rowLabel`. A `tapOn` by the same name still finds the title alone. A step on an unnamed Compose row, selected by `role` and `index`, no longer fails with `was not where the screen was read`.
- 04a8ecf: Flows can check that a switch or checkbox is on or off without pressing it: `assertVisible: { id: wifi, checked: false }`. `tapflow flow import` converts Maestro's `checked` on a visibility check.
- 6fb8d17: Flow Capture writes a tap that turned a switch or checkbox as `turnOn` or `turnOff`, in the dashboard and through MCP. A tap that leaves the state as it was, such as one on a list item already selected, stays a tap.
- ec90ccd: Delete a single build immediately (#435). `DELETE /api/v1/builds/:id` deletes a build with its comments, recordings and run records, and refuses with `409` and a list of reasons while the build is in use; `?force=true` deletes it anyway. The dashboard's build menu gains **Delete build…**, with two extra confirmations for a forced delete. A new migration (`026_build_id_high_water`) makes sure a deleted build's id is never given to a later build.
- cb17f53: Flows can turn a switch or checkbox on or off with `turnOn` and `turnOff`: pressed only when it is not in that state yet, and failed when it does not change. The UI tree now gives a switch or checkbox that is off `checked: false`, which it used to leave out; an element without `checked` has no known state.
- bfe340f: On Android, Flow Capture says when it could not read what a tap touched, instead of naming the step from the screen alone without a word. Edit asks you to check the step, and marks it fragile when it taps a point, finds its element by its place, or taps a switch or checkbox. New agent → relay message `capture:missed`, sent only to a relay that names `touch-missed`.
- 9f29938: `turnOn` and `turnOff` take an `expect` for what else the press changes. It is not checked when the switch was already in that state, since nothing was pressed.

### Patch Changes

- ba292fb: The relay's Docker image ships axios 1.22.0. The relay does not use the code GHSA-6746-99mh-37fc is about (axios's fetch adapter), so this only clears reports from image scanners.
- 539b62c: When a session ends while keyboard focus is on the breadcrumb's build or Mac entry, moving focus to the Mac list no longer depends on when the tooltip library re-renders.

  <!-- changelog: internal — focus already moves with the tooltip version we ship; this keeps it so when that is updated -->

- 91ee147: The live screen of an iPhone with an odd screen width (iPhone 16, 15, 15 Pro, 14 Pro, 11 Pro, Xs, X) shows again over HTTPS or localhost. Low-latency H.264, on since 0.35.0 at native size, refuses every frame of an odd size, so the viewer stayed on "Waiting for first frame...". The agent now encodes such a screen one pixel larger with its last column repeated, and the viewer leaves that column out, so nothing is rescaled. If low-latency mode refuses its first frames for another reason, the agent uses the default encoder and logs the encoder's status.
- a042024: On the QA Session's Select Mac screen, keyboard focus stays on the Mac it was on when the list changes order, also when two Macs share a name.
- ff91aac: An overloaded Mac on the QA Session's Select Mac screen can be reached with the keyboard and says why it cannot be picked, to a screen reader as well as in the tooltip.
- 623058e: A `device:boot` or `device:shutdown` now acts only on its session's own device, and a WebSocket connection to the path `//` no longer stops the relay.
- 09a22cb: A recorded touch's report (`capture:touched`) says whether the switch or checkbox the finger went down on was on, read before the touch changed it. Flow Capture writes `turnOn` and `turnOff` from it.

  <!-- changelog: internal — a field on the recording's touch report; Flow Capture writing turnOn and turnOff from it has the entry -->

- be79033: On Android, Flow Capture finds the switch a recorded tap touched by the title of its row, instead of taking the nearest switch with the same identifier when the list stopped at another place. When it cannot tell which one it was, the tap keeps its recorded point and is marked fragile.

  Two taps on one element are no longer taken for a tap and its retry when their recorded pictures are blank, or when the app reported the switch in different states.

- 4e73104: An `.app.zip` build is checked at upload, as a `.tar.gz` already was: the relay refuses one that holds a symbolic link or special file, or an absolute path or `..`, and one whose entries declare more than `TAPFLOW_MAX_UNPACKED_BYTES` in total (a declared size; a `.tar.gz` is measured as it unpacks). The iOS agent no longer installs a `.app` that is a link to a folder elsewhere, and an install whose archive does not extract or holds no usable `.app` leaves the app it was replacing in place. Thanks to @fazralbs for the report.
- Updated dependencies [5956865]
- Updated dependencies [cb17f53]
- Updated dependencies [bfe340f]
- Updated dependencies [09a22cb]
- Updated dependencies [be79033]
  - @tapflowio/protocol@0.38.0
  - @tapflowio/agent-core@0.38.0

## 0.37.0

### Minor Changes

- 26945e5: `tapOn` and `longPressOn` take `at`: where inside the element the selector names to touch. `at: { role }` is the one element of that role inside its frame, found again on every run; `at: [x, y]` is a fraction of its frame. Flow Capture writes it, in the dashboard and through MCP, when the element tapped has no name of its own and a named control around it does (a SwiftUI Toggle's switch).

### Patch Changes

- 2d9725b: A captured tap on a SwiftUI Toggle's switch is written with `at`, so the flow flips it. The app reports the Toggle's row as what the touch hit, and the switch sits at the row's end, 2 pt past it, so the dashboard's Flow Capture and an AI agent's capture over MCP named the row and wrote a tap on its centre, which does nothing. A report around a smaller control the touch went down on (a switch, a button) now gives way to that control, named with `at`; a caption or an icon that runs past a reported cell still leaves the cell's name.
- c1c5428: Flow Capture no longer names a tap after the wrong one of two overlapping elements. A tap is named after the element the app reported it hit; when the app did not report one and two named elements overlap at the point, the tap is kept as its point and marked fragile.
- 8f25ce5: Flow Capture no longer reads an identifier that only arrived or left, on an element in the same place with the same name, as a change; it checks that element by its name and role, state included. SwiftUI gives a tab bar button its symbol's name as an identifier about two seconds after the screen is up, and the first tap after a launch wrote the whole tab bar into its `expect`. An identifier that changed is still a change.
- 876a989: Flow Capture on iOS no longer writes the soft keyboard into a tap's `expect`. Only the letter keys are marked as keys in the iOS 26 UI tree, so shift, return, emoji, dictation and the prediction bar became anchors; every element on or under the keyboard, the app's elements it covers entirely included, is now left out of what a touch brought and of the expected elements offered in the dashboard and to an AI agent.
- d8af1a4: Flow Capture's Match taps a Toggle's switch on the right row after a fling. The tap was replayed at its recorded point, which a fling of another length had put on another row; it is now replayed on the row the app reported, searched for after a swipe, with `at` on its switch, placed where the touch lay in the row.
- 0c88806: Flow Capture's Match taps a Toggle's switch on a row it had to scroll to find. When the screen read before the tap did not hold the row (Android leaves rows off the screen out), the search tapped the row's centre; the tap is now judged again once the search brings the row on, and the switch is tapped with `at`.
  - @tapflowio/protocol@0.37.0
  - @tapflowio/agent-core@0.37.0

## 0.36.0

### Minor Changes

- cdb02ef: A flow step `assertField: <value>` or `assertField: { value, exact, id, timeout }` checks what the focused field holds (#1486), polled until the timeout. `exact: false` checks a part of it, `id` the field's identifier. A failure says how what the field held differs from the value (empty, a prefix, other capitals, its length), never the value itself. A field that hides its text fails at once; a relay, agent or host that cannot read a field fails as the environment's.

  The relay answers `GET /api/v1/sessions/:sessionId/field` (`UiFieldRead` in protocol) to the session's holder only, with the field's identifier, placeholder, `secure` and value, never a secure field's value, and never logged. A person's session is answered to their browser's cookie only, never to their `view` PAT. A tool on the relay's own Mac, whose session is held as `anon`, is answered when the request is local and not a browser's (no cookie, Origin or `Sec-Fetch-Site`).

  `FlowDriver.readField` and `SessionDevice.readField` are optional; `RelayClient`, `SocketFlowDriver`, the MCP server's `run_flow` driver and the dashboard's Flow Capture channel implement them. `readFieldBody`, `predatesFieldRoute` and `FieldRead` are exported from both entries.

### Patch Changes

- 681ebe3: Flow Capture keeps the check for an effect that came up late, and a point touch's `expect` no longer passes without the screen before it (#1498, #1500). Verify read what a touch brought from the screen once it held still and kept only what a read 1.5 seconds later still showed, so an alert that came up between the two reads was no touch's effect, and the next touch (its OK) took the alert as gone on one replay and not the other: the two replays agreed on neither touch, and the saved flow checked neither. What the later read shows first now counts as the touch's effect once a read 1.5 seconds after it still shows it; that read is taken only when something came up late. Separately, a tap or long press on a point whose flow says what it brings passed when the screen before it could not be read and the screen after it already showed the effect; it now fails as the environment's before the touch is sent.
- dd68124: A flow an AI agent captures with `capture_flow` now carries the same checks of what each tap and long press did (`expect: { appear, gone }`) as one captured in the dashboard: its Verify watches every touch on two replays from a reset and writes what both saw. Verify always replays twice now, and each touch costs several seconds more per replay (a read until the screen holds still, then a confirming read 1.5 seconds later), more on Android, where each screen read takes a few seconds. flow-runner exports the shared rule (`agreeEffects`, `withoutSecretAnchors`, `effectsByVerify`); the dashboard's Flow Capture uses it unchanged. flow-runner's `EngineOptions` also takes an optional `clock` (`EngineClock`) for the settling waits, and `waitForStableScreen` a `clock` beside its timeout; both default to the real clock.
- 37f8606: Closing the Streaming in Standard mode notice returns keyboard focus to the control focused before it opened, or to the Standard button when it is on screen.
- 6399ab6: The lockfile takes `semver` 7.8.6 (GHSA-rfgr-cjwv-66j6). The Docker image, built from the lockfile, ships it with this release; fresh npm installs already resolve it.
- 19dd362: The dashboard's watch page, opened before the AI agent connects, now starts watching once the agent does. It used to say the device was not being driven by an AI agent and stay that way until reloaded. It now says no AI agent is driving the device yet, checks every 3 seconds, and starts watching within about 3 seconds of the agent connecting.
- Updated dependencies [cdb02ef]
  - @tapflowio/protocol@0.36.0
  - @tapflowio/agent-core@0.36.0

## 0.35.0

### Minor Changes

- 4d054fc: Flow Capture's Edit lists the checks tapflow adds after each tap (the `expect` it writes from what Match and Verify both saw the tap change), in blue beside the elements the person expects, and lets the person take one out: text that changes by itself, such as an "Online" status, no longer has to be edited out of the YAML by hand. A tap Match could not watch shows no checks in Edit, and Verify's own are written. Verify now names only the checks the file will hold.
- b7f5f3c: A flow's `expect.appear` element with a `text` takes `ignoreNumbers: true`: the text matches with any numbers in place of its own, and the touch must show one such text, as it reads, on more elements than the screen before it did (#1148). Flow Capture's Edit sets it by clicking a number in a check's chip, so a check whose number differs between Match and Verify is kept instead of left out; a run's page offers the line with the key before the lines to remove. Refused on a `gone` check. A `tapflow` from 0.34.0 or earlier refuses a flow that uses it.
- 41163f3: iOS types through the app observer (#1404): the text is inserted into the focused field from inside the app, after the field's delegate is asked as a paste asks it (iOS 26's plural `shouldChangeCharactersInRanges:` first), and the result is checked there; the pasteboard and ⌘V remain for responders the observer does not type into (web views, Flutter) and for a device booted with an older observer. A request the app did not take in time is taken back and never followed by a paste. New input error reason `input-rejected` (the field's rules refused the text; nothing typed; a product failure, never typed another way). `input:type` gains an optional `replace`, sent by flow-runner and the MCP server's `run_flow` for `inputText` with `replace: true`, so the observer selects in the app.
- 853ee4c: iOS typing into a field that refuses pasted text (many one-time-code fields) was answered done with nothing typed, since the field drops the paste. It is now answered with a new input error reason, `field-refused`, without sending the paste. flow-runner types a text of digits only one key at a time in its place, and fails any other text, or a `replace`, as the app's failure (exit code 1). The MCP server's `run_flow` does the same, and `type_text` advises `press_key` for digits outside a Flow Capture. The app observer now finds a focused field that refuses every edit-menu action (React Native's `contextMenuHidden`), which it missed. A CLI or MCP server from 0.34.0 or earlier reads the new reason as `channel-unavailable`.
- 939abde: A step that failed on its `expect` carries `anchorFailure` (#1148): `not-shown` with every anchor still missing at the timeout, or `already` when the screen looked that way before the touch, and the step's whole `expect`. `tapflow flow run` sends it with the run record, the relay keeps it whole or not at all, and a run's page names each element and gives the lines to remove from the flow file, as Flow Capture writes them (`anchorsToYaml`). A step whose `expect` could not read the screen at all after the touch now fails as the environment's, instead of failing an `appear` as the app's or passing a `gone`.
- a5534c7: The session watch page groups an AI agent's MCP Flow Capture into its own actions and each Verify, with the Verify's result, and offers a passing Verify's YAML to copy or download while the page stays open. New messages `session:capture-phase` (MCP holder to relay), `watch:capture-phase` and `watch:capturing` (relay to watchers), and `watch:started.capturing`; the relay passes phases on to the session's watchers and stores nothing.

  An agent that comes back to the device it is capturing on (`connect_device` again, after a dropped connection) has its touches observed again, and opening a capture on another device turns observation off on the first.

### Patch Changes

- f2dd932: `pressKey` with modifiers on Android presses the keys it was given, or fails as the device's limit (#1126). Android 13 and later hold a key combination as asked; below 13 a combination is refused with the new input error reason `device-lacks`, which flow-runner reads as a `DeviceLacksError` (environment, device kept), instead of being pressed without its modifiers. The exceptions, on every version: copy, paste and cut keep their own keys, and Shift on a key it does not change (Space, Enter below 13; Space on 13+, where Gboard takes Shift+Space as its language switch) is left out. `@tapflowio/protocol/keys` exports `KEY_NAMES`, the key names both agents know: a name off it is `unsupported` on either platform. Android now presses the keypad (its digits and point type the character, as on a Mac and iOS, since Android's Num Lock is off) and the modifier keys, and Lang1 switches the keyboard's language as Caps Lock does.
- d48ea4e: Return keyboard focus to the toolbar's Launch app button (or the first enabled toolbar control when Launch is absent or disabled) when the QA session's app log box closes while focus is inside it (#1234), leaving focus alone when it is elsewhere.
- 83095ef: Flow Capture's Edit shows a "gone" check on the screen before the tap, and draws the element a check shows ringed over a dimmed picture, apart from hover and focus, whole at the screen's edge and also when no one can pick it. A captured long press keeps the tree it was made on, and a tap or long press its app's turn (`CapturedStep.interfaceTurn`).
- e84794e: Flow Capture writes `scroll { until }` with an exact label, and a tap with an exact label when another label on its screen contains it, so a search for "Row 2" no longer stops at "Row 20". The engine's `nameTouches` also gives `StepResult.namedUntil`.
- ab12c09: Flow Capture matches a range recorded on an iPhone held sideways at the turn it was recorded at (#1428). Match turned the device to a landscape, which on iOS is always the notch-left one, so a range recorded with the notch on the right had every tap and swipe matched 180° across. It now turns the device, on Android as well, a quarter at a time to where the range began, waits for the app to draw itself turned before touching it, and where the app does not turn with the device, places each point where the person touched it in the app; a point laid out again (upright where it was sideways) is marked `turned` in Edit. `TouchObservation` gains an optional `interfaceTurn`: the app's turn at the touch, which the iOS agent reads off the touch in the app's window and the framebuffer.
- 7e7326e: Flow Capture no longer requires a recorded swipe to be nearly straight before turning it into `scroll { until }` (#1218). The slant was measured in fractions of the screen, so the limit was about 13° for a vertical swipe on an upright phone and about 47° for a horizontal one, the other way round on a sideways screen, and a scroll made with a mouse often stayed a swipe. Its direction is now the axis it moved further along in pixels, using the screen's aspect; whether it was a scroll is still decided by what the screen did, and content that moved mostly on a slant stays a swipe. A full-screen list on an iPhone held sideways is no longer read as scrolling sideways: its way is the one more of its items line up in (sideways only when clearly more do; where neither does, the list's shape decides as before), counting a row iOS lists twice in one frame once.
- 8e2531d: Move the clipboard copy/cut fallback chord from the viewer into each agent's per-device clipboard queue (#421), and remove `sentinelParked` from `ClipboardErrorPayload` and `useClipboardBridge`.

  - `IOSAgent` and `AndroidAgent` now press the plain copy/cut chord inside `clipboardQueue` whenever a `clipboard:read` with `press` fails before parking a sentinel (a failed read of the original clipboard on iOS or Android gRPC, or Android's unsupported scrcpy backend).
  - `useClipboardBridge` no longer sends a fallback copy/cut `input:key` on `clipboard:error`, eliminating the in-flight race where a concurrent clipboard operation on the same device could park a sentinel and restore over the copy. The `unsupported` paste fallback on `clipboard:write` stays in place so scrcpy devices keep pasting on-device in the viewer without pasting stale clipboard text in headless callers.
  - **Upgrade note:** Update the agents alongside the relay to preserve the copy fallback. On a mixed-version setup with this release's relay and dashboard paired with an older agent, neither side presses the fallback chord, so a failed bridged copy has no fallback.

- 452dba2: A data directory the relay creates gets a `.gitignore` of `*`, so a relay that makes its data directory inside a git repository does not leave its database and generated `jwt-secret` to be committed. An existing data directory is left as it is.
- 7b9b377: The relay takes a device's status from the agent's device list while it is not tracking that device itself, so a simulator or emulator started or quit outside tapflow is seen within about 30 s (#1410). The device list watcher sends a status change and resends the list every 5 minutes. An Android re-read reports an emulator adb did not place as `shutdown` only when no emulator process holds its AVD, and `unknown` otherwise; when the processes cannot be read, it decides by adb alone as before. The Android emulator probe recognises an emulator started as `emulator @Name`, which a Full reset used to read as stopped. The iOS capture helper exits when its simulator shuts down, where it used to send the last picture for good, and the agent then ends that simulator's stream, so the relay stops treating it as streaming.
- 8af457e: Invitation and password-reset tokens are stored as their SHA-256 from this release, so the value in the database is no longer the one that accepts an invitation or resets a password (#1378). The raw token exists only in the link that is mailed or copied, and a link already sent keeps working, because a lookup hashes the token the link carries. A copy of the database file may still contain a usable token from a link issued before the upgrade, until that link expires: at most seven days for an invitation and two hours for a password reset.
- 2085121: Typing the iOS agent could not confirm is reported as unconfirmed, not as refused. The agent now answers it with the new input reason `unconfirmed`: the text was sent and may still land. flow-runner reports it as "not confirmed" and counts it as the environment's failure, as it does a lost acknowledgement. Flow Capture's Match and Verify no longer type the recorded keys on top of a paste that may still land, which could type the text twice. The MCP server tells the AI agent to check the screen before typing again. `run_flow` now counts the failure as the environment's, as the CLI does, where it counted it as the app's. An MCP capture now counts that typing among the inputs it could not confirm, and so does typing whose answer never arrived (a timeout or a dropped connection); `run_flow` counts that one as the environment's too.

  A reason a client does not recognise now reads as `unconfirmed` rather than `channel-unavailable`. An unrecognised reason comes from a newer agent, and the advice to reconnect was wrong for most reasons a later release adds. An absent reason still reads as `channel-unavailable`. An MCP server from an earlier release, used with this iOS agent, adds the `channel-unavailable` advice ("reconnect the session") to the could-not-confirm message.

- 570cd1a: Give the Mac Resources history tabs the accessible name "Time range".
- 3896e3f: Build uploads from the dashboard now report live percentage and byte progress (plus a processing phase while the relay validates the archive) and include a `Cancel` action on the loading toast while bytes are transferring to abort in-flight uploads. On the relay, async static and upload file checks now verify `stats.isFile()` so directory requests return `404` (or fall back to `index.html` with `Cache-Control: no-cache`) instead of failing mid-stream with `EISDIR`.
- 6e1e7e7: Dashboard: when a QA session ends, keyboard focus that was in the device viewer moves to the first Mac in the list, or to the app's name in the breadcrumb when no Mac is listed, instead of the top of the page (#1234). This holds when the agent went away some seconds before the session ended. Picking a Mac, and going back through the breadcrumb, move focus to the list that replaces it the same way.
- d3b39ac: A `.tar.gz` or `.app.zip` build whose `.app` folder name starts with `-` is rejected, and the relay passes archive entry names to `tar` after `--`, so the relay host's `tar` no longer reads such a name as an option.
- 3a6dbcf: An upload the client abandons leaves nothing on the relay's disk. A build, recording, comment image, team logo or avatar upload that closed before its body ended (the dashboard's Cancel, a closed tab, a stopped CI job) left the part sent so far in the data directory and its file open; a form the relay could not read could leave the whole file with nothing naming it. Both are now removed, and a build, logo or avatar upload with more than one file takes the first.
- 2d826f4: A browser on the relay's Mac no longer gets the sign-in-free access given to the agent and the CLI there: a WebSocket that sends an `Origin` must sign in, and one from another site's page is refused. First-account setup and the relay logs answer only a request addressed to a loopback name that does not come from another site's page.
- b34cf1d: A member who uploaded a build or a recording, or wrote a comment, can be removed from the team (#1327). Their builds and recordings stay without an uploader name, and their comments stay, shown as written by Removed member.
- 83740a2: The Team page shows the relay's error when removing a member or changing a role fails. Both actions ignored the response and reloaded the list, so a refusal such as `Cannot remove yourself` (400) or a server error looked like nothing had happened. The page now shows the relay's message in a toast, or the HTTP status when the response has no message, and still reloads the list.
- 45a3370: A UI tree read that gets no answer within the relay's deadline now says to read again, not to update the agent (#1399). Right after an app launched, the first read could wait past 15 s while the iOS tree reader was still starting, and the error suggested the agent might not support tree reads. Every agent supports them, so the error now says the reader may still be starting, or the app has not settled, and to read again in a few seconds.
- 97aeb4c: The session watch page shows a device the AI agent found already running (#1402). The relay tells an AI holder in `session:joined` whether the device is streaming (`streaming`), and `connect_device` boots a running device that is not, so its stream starts; a device the relay knows to be off is still left for `boot_device`. When that boot is refused or takes longer than 30 s, `connect_device` still connects and adds a `watchNote` saying what to do.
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

- d0e49ea: Stream active app logs to the QA session viewer on supported agents.

### Patch Changes

- 870f43e: The dashboard calls an MCP client an "AI agent" instead of a "coding agent", as the docs now do.
- 6b18b4a: MCP Flow Capture on Android names an agent's coordinate tap by what it hit. An AI client's tap is down and up back to back, so its up always beat the agent's read of what the down hit and the observation was always dropped. The relay now marks a machine holder's touch end (`RelayedTouchEnd.machine`), and an Android agent observing touches holds that tap's up in the emulator's touch queue until the read answers, at most 250 ms after the down. A person's tap, a drag or a fling is never held. Needs the relay and the Android agent from this release.
- 77ef20a: An unmatched `/api/` request now answers `404 {"error":"Not found"}` instead of `200` with the dashboard's `index.html`, so a script calling a misspelled or removed endpoint no longer reads the page as success.
- dca3f92: The QA session's app log viewer keeps about the newest 50,000 lines instead of 64 KiB (fewer when lines are very long: the held lines are also capped at about 16 million characters), and mounts only the rows in view (#1233). The rows are their own chunk, loaded on launch; if it fails to load, the box says so instead of taking the page down. Scrolled up, the line being read stays put while lines are appended and the oldest dropped; Copy takes every held line, through the copy command on a page with no clipboard API.
- a86e16f: The QA session's app log follows the app, not the Launch button. The relay asks an agent naming `app-log-watch` to watch the installed app (`app:logs:watch` / `app:logs:unwatch`) for a person holding the device, never for an MCP client or a flow run. The agent keeps the watch across boots and installs and streams the app however it is opened: iOS by its executable's path (one `log stream` outlives each run and a reinstall), Android by its uid with each line's pid. It marks each run with `app:log:run` (`started`, `running` for an app already up, `exited`). The viewer keeps one log for the session with a separator line per run; only an install and a clear state empty it. Agents and relays without the feature keep the per-launch stream.
- 14a2bff: Backfills: #1197

  Depend on `ws` 8.23.0, which fixes a memory exhaustion by a peer that floods Ping frames and stops reading.

- 5d611f4: Flow Capture draws an Android emulator's touches on Match, Edit and Verify, and does not name a tap by a label that is only an icon font's glyph.
- beae76d: A UI tree carries the aspect of the space its frames are fractions of (`aspect` on `ui:tree:response` and the `/ui-tree` body), and Flow Capture reads a list's frame by it, so a list in landscape or on an iPad is told the way it scrolls.
- cd2a99f: Flow Capture marks a step whose screen Match did not compare because you went on with Continue anyway when most of it was different: Edit shows it as **fragile** and says its screen was not compared. `CapturedStep` gains an optional `notCompared`.
- 64689a0: Flow Capture can put back a tap it left out before Match (one that only stopped a moving list, or the first of a retried pair): **Put back** under its tile in Range, or **Put back and match again** where Match stopped. **Leave out** takes it out again.
- 956bc93: Flow Capture's default range leaves out the steps taken on the Google feed beside an Android home screen while finding the app, not only those on the home screen (#1194).
- dc06fad: Flow Capture's default range leaves out the tap on the app's icon even when the person moved faster than the keyboard reads and none placed that tap, as long as the step before it was on the home screen and the app reports the next touch as its first (#1224).
- af1c655: Flow Capture's Range strip can be used from the keyboard: Tab past the two handles into the steps, move between them with the arrow keys, **Home** and **End**, and each step shows what hovering over it shows. The **Put back** / **Leave out** buttons come after the strip in tab order.
- 54fb477: Flow Capture's Match reads a rotate step's orientation once the device's chrome shows the turn, instead of the orientation from before it, and a turn left upside down is said to be left out for that reason.
- a046185: <!-- changelog: internal — no user-reachable path: an expectation the dashboard's Flow Capture offers is always a label (and id) selector, which the old check already read; the bare text and role it reads now never reach it. -->

  The dashboard's Flow Capture keeps a secret out of an expected element's selector by the same rule as MCP Flow Capture (flow-runner `selectorHoldsSecret`), reading every string of the selector.

- 31f10ca: Flow Capture keeps a picture of more steps, and says why a step has none. On iOS, a step taken while the app under test is not in front (the home screen or another app) keeps its picture, as a screen recording would, and so does the app's first touch while it is still starting when the keyboard is down right after it. A Range tile with no picture shows an icon, and hovering over it says why; an install's tile shows a download icon. `CaptureSnapshot` gains an optional `thumbnailRefusals`.
- eb484d9: Flow Capture knows where each recorded touch went down on Android (`capture:landed`, #1214): the app, the home screen, a system surface, a prompt the app raised, or another app. The default range keeps a permission prompt answered before a trip home and a sheet another app showed as the app opened, and still skips the Google feed. iOS reports it too, in this release.
- fb94022: A comment's image file is deleted from disk when the comment is deleted or its build is deleted, so its `/uploads/` URL stops answering (#1370).
- 4de1872: The relay deletes comment images that no comment refers to and that are more than an hour old when it starts, so images left behind by comments deleted before #1370 are removed after upgrading.
- 364de8a: The sidebar's account menu has an accessible name, and the avatar's initial no longer joins it.
- 4b7fe7e: Restore focus after closing the Open Deeplink dialog in iOS and Android sessions, whether it opened from the toolbar or Cmd+K.
- 8e8202f: Honour `IDLE_TIMEOUT_MS` set in the data directory's `.env`. The relay read it when `SessionManager` was imported, before `.env` was loaded, so only a value exported in the shell took effect (#1348).
- e37b583: Validate `IDLE_TIMEOUT_MS` as an integer between 0 and 2147483647 ms, warning and falling back to the 5-minute default on invalid or out-of-range values (#1337).
- 9a514f4: A comment can be an image with no text (#1306). `POST /api/v1/comments` takes a body, an image attachment, or both, and stores an empty `body` for an image alone; it still refuses a request with neither, including one whose only file is not a whole PNG, JPEG or WebP image, whatever type it claims (its structure is checked, not its pixels: an image's signature followed by bytes that do not keep the format's structure, or an image cut short, is refused); such a file is not kept with a comment that has text either. A refused comment no longer leaves its uploaded image on disk, and a request with two images keeps the first instead of leaving it there. The dashboard draws an image-only comment without an empty line above it, and says why when the relay refuses a comment, or is out of disk space, instead of asking to try again.
- db4d891: The iOS upload check reads each slice's platform from the executable's Mach-O header instead of asking `lipo` for its CPU type, so a device build is refused when the relay can read its platform, and the check runs on Linux and Docker relays too.
- f5ff022: The session watch page and Flow Capture draw a pinch with its two fingers, a swipe over its own length and a long press held for its duration. `watch:action` gains optional fingers, durations and point space: a relay from before this sends none, and a dashboard from before this ignores them.
- 0cf0505: Report malformed shutdown payloads to the caller when the envelope is valid, echoing a supplied request ID and omitting it when absent.
- 02c27e2: Flow Capture (the dashboard's) no longer writes a value typed as a secret into a step's name. A tap, long press or pinch named by an element whose text holds a password or a value made a secret in Edit is written by its point and marked fragile (`secret-name`), a `scroll { until }` to such an element as the swipe it was, and a step with no such form is left out (`holds-secret`). flow-runner keeps each named touch's unnamed form on `CapturedStep.unnamed` and exports `withoutSecretNames`; the dashboard applies it to what Edit shows, verifies and exports, builds its secret list with `secretPieces`, and leaves out of Export any `expect` anchor Verify saw holding one (Verify's engine hides only the secrets the flow types, not a removed step's). A step said by its point keeps Match's look of its effect, and typed text a secret's value left out can still be made a secret. Both captures (this and MCP's) now read only strings that can hold typed text: a key code, a button, an orientation, a bundle id, a role or a scroll's direction is never matched, so a one-character secret no longer takes those steps with it.
- b06df9c: An MCP client can turn on record-time touch observation for the device it holds, without a boot, and get back what the agent observed for each touch it sent (`capture:observe`, `capture:observation`). The relay forwards the request to an agent naming `capture-observe`, keeps observation on across that client's own boots and the agent coming back, turns it off when the client goes, and keeps none of what was observed. MCP Flow Capture (`connect_device` with `capture: true`) uses it, in this release.

  <!-- changelog: internal — nothing in this release sends `capture:observe`; the MCP capture tools that use it come in a later PR of L6a, with their own changelog entry. -->

- 50570cb: The lockfile takes `node-forge` 1.4.4 (GHSA-w73w-hhm4-q25p). The Docker image, built from the lockfile, ships it with this release; fresh npm installs already resolve it.
- 6e32a03: A recording that cannot be read while it downloads (removed by the purge, or unreadable) now ends that one download instead of stopping the relay.
- 39b6a21: A recording upload with an unknown buildId no longer returns 500 and leaves the file on disk: a non-integer buildId is refused with 400 and an unknown id with 404, before anything is written.
- 5ca72da: The relay's static and upload paths no longer ask the filesystem synchronously. Serving an asset used `fs.existsSync` — once for the file, and twice more when the precompressed siblings were probed — so every request held the event loop still for the length of those calls while other requests waited. The same answers now come from an asynchronous stat.
- 9b93708: A relay without `plutil` (the Docker image, Linux) reads an iOS build's binary `Info.plist` itself, so the build keeps its bundle ID, version and name (#1257).
- f0b2e32: Return HTTP `400 {"error":"Invalid JSON"}` from `Router.handle` when `readJson` receives malformed or non-object JSON instead of throwing an unhandled `SyntaxError` or type error as `500` (#1362).
- 8af4de8: A recording no longer expires hours early on a relay host ahead of UTC, or late on one behind it. The download route read the stored expiry as the host's local time; it now reads it as the UTC time it was written as.
- ff3fc41: Team invitations and role changes check the caller's Admin role again once the request body has arrived, so a demoted or removed Admin who held the body back can no longer create an invitation or change a role (#1251).
- 7e31a23: <!-- changelog: internal — a listen address option used only by tests; the relay still binds dual-stack by default -->

  `RelayServer` takes an optional `listenHost`. Tests bind 127.0.0.1 so another local process cannot take their connections.

- 7d2a7d0: Cancelling or dismissing the "Restart this device?" dialog returns keyboard focus to the restart button instead of dropping it on the page.
- ad8b4df: `tapflow flow run` asks the device for JPEG screenshots, which the Android agent now makes with macOS `sips`, so a large screen's screenshot stays under the relay's 5 MB limit. A flow whose screenshot was still not kept says why on the Flow Runs page; the relay records it as `screenshotNote`.
- b1f532e: A flow's video records each touch the runner sends, and the Flow Runs player draws them over the picture on the video's own clock.
- fbf8e04: Keep keyboard focus after the Revoke token and Remove member dialogs close: Cancel and Escape return it to the row's button, and confirming moves it to New token or Invite member.
- 043b1e4: Give each Team member's role selector an accessible name that includes their email, so blank or duplicate display names remain distinguishable.
- e1a519f: Taps, swipes and pinches look the same wherever the dashboard draws them, white in a QA Session and blue in Flow Capture and on the AI session watch page: a disc where the pointer is, a press, and a swipe drawn as a line from where it started to the finger.
- 0bc4a07: Touch marks stay visible on a white screen: each has a light border and a thin shadow, and a swipe's moving dot slightly blurs the screen beneath it.
- 395443c: The session watch page no longer shows a Back to App Center button when the watch ends or is refused: a watch is opened from an agent's link or a running flow run, so the browser's back and the side menu are the way out.
- b21f873: Windows hosts can find an Android SDK (#1100). `tapflow doctor`, `devices`, `reset` and `boot`, the
  Android agent's registration and SDK lookup, and the relay's `aapt` lookup now probe `adb.exe`, `emulator.exe`,
  `aapt.exe` and `sdkmanager.bat`, check `%LOCALAPPDATA%\Android\Sdk`, and search PATH without `which`. The agent's
  one-per-machine claim uses a named pipe on Windows.

  macOS and Linux behaviour is unchanged. Windows remains community-supported and is not verified by the maintainers.

  agent-core exports the shared helpers from `@tapflowio/agent-core/utils`: `hostExecutableName`, `findOnPath`
  and `androidSdkCandidates`.

- b21f873: `pnpm build` on Windows can finish. The dashboard's copy into the relay's `public/` directory, the relay's copy of its SQL migrations, and the MCP server's executable bit on `tapflow-mcp` run through a small Node helper, because npm and pnpm execute package scripts with `cmd.exe`, which has no `rm`, `cp`, `mkdir` or `chmod`. Linux and macOS behaviour is unchanged.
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
- 9a0ac35: Flow Capture records what each iOS touch hit, seen from inside the app. While a person's steps are recorded, the iOS agent turns on the simulator's app accessibility (put back afterwards from a host marker, never touched where it was on already), the app observer reports each touch-down — whether the list under it was still moving, and the accessibility element and nearest button it hit — and the agent pairs the report with the gesture it delivered and sends it as `capture:touched`. The relay keeps it in the capture as a `touched` entry; it asks for these on the boot (`touchObservations`), so an agent sends none to an older relay. Match and Export read them.
- 62aed39: Flow Capture's Match replays an iOS tap that the app named when it was recorded on that element, through the engine's own `tapOn` (and `scroll { until }` in the direction of the swipe before it, then back), instead of at the recorded point; such a tap and the swipe before it are judged by the element, not by the picture. A tap made while a list was still moving is left out before the replay (`RawStep.dropped: 'stopped-scroll'`, skipped as `stopped-scroll`), shown dimmed in Range and named when the step after it differs. `segment` joins each touch with the app's report (`touched`); flow-runner exports `recordedTarget`, `recordedSelector`, `scrollDirectionOf` and `selectorFor` for the dashboard.
- 4f315a8: Each recorded iOS touch report now carries iOS's own `tapCount`, and is followed by the app's verdict on the touch: `TouchObservation.acted`, true when a control the app listens to fired, an action was sent, a list selected a row or a gesture recogniser of the app's ended, from the touch-down until a second after the lift; false when none did; absent when that cannot be known (a web view, keyboard or Flutter touch, a drag, a cancelled touch, React Native, a view whose touch methods are the app's own, a verdict closed late, or an iOS missing one of the hooked methods). The agent matches the verdict to the touch by its sequence number and sends a second `capture:touched` for the gesture, which the relay and flow-runner keep in place of the first. A touch inside a web view is now reported as the `web` surface: on iOS 26.5 it lands on a plain view inside the web view, which the surface check missed. Match reads `acted` to offer leaving out a tap the app ignored.
- 3b600c8: Flow Capture reads typing on Android and tells soft-keyboard taps from app taps (#1135). The Android agent reads the focused field through the uidump jar's new `Focused` class (`field-value`), sets typed text with `ACTION_SET_TEXT` at the caret (`input:type`, so `inputText` and MCP `type_text` take any text; ASCII still goes through `input text` with no field focused), holds Ctrl+A for select-all and Shift+Space for Caps Lock (Android 13+), and presses a field's IME action for the new `ImeAction` key code (Android 11+). Both agents answer `ui:keyboard:request` with where the soft keyboard is (`keyboard-state`; iOS through the tree runner's new `GET /keyboard`, carried into the touch space by the app's turn) and take `device:keyboard-set` with a done or error reply (`keyboard-set`): iOS writes the keyboard and restarts its daemon, Android switches Gboard with Shift+Space until its title matches, and only while it is up. `ui:field:response` carries the keyboard and its language. The relay reads the keyboard after each recorded input, one read at a time, and records it as `keyboard` entries, with a settled read once the person pauses; a tap that starts on the keyboard continues a run of typing. flow-runner judges each touch by those reads (`keyboardKey`, `imeAction`, `keyboard-unknown`), adds the `imeAction` step, and no longer refuses `replace` on Android before a run: a device that cannot select fails the step. The `paste-not-typeable` skip is gone. An iOS `flow run` boot resets the keyboard to its first language with its run reset.
- ee33923: Flow Capture's dialog (#1125). **Capture flow** in a QA Session's toolbar turns the steps a person took into a flow YAML in five steps: pick the range, replay it on the device from a clean start to name what each step touched, edit the steps (remove one, rename a secret, see which are fragile, turned into a scroll or left out), verify the flow with selectors only on the engine `tapflow flow run` uses, and export the file. The dashboard ships inside the relay, so it is released under `@tapflowio/relay`. flow-runner: a recorded run of typing is replayed as typed text, and Caps Lock is no longer read as upper case.
- 9dc02e5: A `label` selector takes `exact: true`, which matches only an element whose whole label is the same, never a label that contains it: "Total $32.00" no longer passes on "Total $32.001". Flow Capture's Edit uses it (1b-3c): a tap step shows the screen right after the tap, where clicking an element adds it as what the tap should bring, written as an `assertVisible` with `exact: true` right after the tap. An input, the on-screen keyboard, and text holding a secret's value cannot be picked, and an element already there before the tap or a time is warned about. A step found by its place among elements alike carries a "by position" badge. flow-runner adds `expectedFor` and `mentionsSecret`. A `tapflow` from before this release refuses a flow using `exact`.
- f4f59a5: Flow Capture records what a person really typed (#1135). While a person is recorded, the relay asks the iOS agent for the keyboard-focused text field at the start of each run of typing and once typing pauses (`ui:field:request`/`ui:field:response`, capability `field-value`); the answer, the field's whole contents (an app's or AutoFill's text included), goes into the capture only: no other socket receives it, and it comes back only to the person recorded, in their own snapshot of the capture. The agent reads it from inside the app (the app observer), whole, never a secure field's value. Flow Capture exports the typing into one field as `inputText: { text, replace: true }`, which selects what the field holds and types over it; a run whose field could not be read is marked `field-unread`. On Android `replace` needs Android 13 or later; an older device fails the step, since only the device knows its version. A device's keyboard language is reset when another person takes it (`device:keyboard-reset`, capability `keyboard-reset`, #1134); an app already running keeps the previous language until it is launched again. And the boot's keyboard sync restarts `com.apple.TextInput.kbd` (the daemon's name on iOS 26.4) before the old name, which no longer exists there.
- 41b8494: Flow Capture's default range starts at the first step taken in the app when the app was opened from its icon, leaving out the home-screen swipes and taps that found it. `KeyboardState` gains `onHome`: on Android, whether the window the keyboard would type into belongs to the device's home app (read from the same `dumpsys window InputMethod`, with the home package resolved once per device); on iOS, whether the app under test is not in front, from the runner's existing answer. The relay keeps reading after an input while the home screen is in front (every 500 ms, up to 20 reads), so the read before the first tap in a slow-starting app is not left saying home, and reads again once the agent reports an install, launch or clear-state done (`app:*-done`), since the read the command started answered about the screen before it. The Android agent resolves the home package again when a serial is bound to another emulator. `segment` marks each step with the last read before it, `defaultRange` skips only the home-screen steps straight after the clean start and stops at a step no read placed, and `no-launch-at-start` is not raised for a range that starts in the app.
- 44c6b4a: Flow Capture's Edit can make typed text a secret (1b-3c): text typed into a field the app did not mark as a password, such as a card number or an API key, is otherwise written into the flow file as typed. **Make secret** on its card replaces the value with a name (`SECRET`, `SECRET_2`, …) whose recorded value Match and Verify type and the file never holds, and **Keep as text** puts it back. A secret renamed to the name of another with the same value joins it, so a password and its confirmation are one secret; with different values the rename is refused, as before.
- 37e6c44: Flow Capture's Match compares the screen each step is about to act on with the picture of the screen it was recorded on (1b-3b), and stops at a step that looks different, showing both, until the person goes on (**Continue anyway**), goes back to Range (moving a start still at its default back over the steps taken in the app before it, never past the last clean start) or edits what matched. flow-runner adds the comparison as pure functions (`screenDiff`, `statusBarRect`, `sameShape`, `SCREEN_DIFF_THRESHOLD`), `stepsBeforeRange`, and `RawStep.keyboardRect`, where the on-screen keyboard was as a step began, in the picture's space. Edit what matched after Stop no longer carries the stop's message into Verify.
- ae37d23: Flow Capture, first part (#1125). The relay remembers, in memory and for the length of the session, the steps a person takes on a device in the dashboard, so Flow Capture can save them as a flow. Each person turns it on or off with **Capture my steps** in the **Flow Capture** card in Settings → Default (`PATCH /api/v1/me/preferences`, on by default), and the device's info card says whether it is on. UI tree elements gain `secure` on every text field and `focused` on the one taking typing.
- 6b8bb08: Flow Capture's Match and Verify start from the reset `tapflow flow run` gives a device (#1139). The new `device:run-reset` (agent capability `run-reset`) resets a device the session already holds and answers with what it did (`device:run-reset-done`, a `RunResetReport`) or why it could not (`device:run-reset-error`, `reason: 'unsupported'` from the relay for an agent without it). iOS reinstalls each named app in place, copying the installed bundle aside first, so it starts as a run's fresh install does, then resets the keychain, privacy permissions, pasteboard, location and keyboard language; Android `pm clear`s the apps and, over gRPC, empties the clipboard. Both put a device taken offline back online, and turn it upright (on Android, an emulator over gRPC), reported as the new `RunResetItem`s `app-reinstall`, `network` and `orientation`. A reset cut short by a shutdown or a newer boot answers an error, never a partial report. iOS runs a keyboard set behind a reset in flight on the same device. The relay answers a `device:keyboard-set` or `device:run-reset` an agent rebind stranded, as it answers a boot. The dialog shows what was reset, falls back to clearing the app's data on an agent without the request, and a flow whose range began turned sideways gets `setOrientation: landscape` after its launch.
- 5bb81f5: Flow Capture keeps a picture of the screen each recorded step began on (1b-3b). The dashboard grabs the frame it draws as an input starts and sends a 160 px JPEG to `PUT /api/v1/sessions/:sessionId/capture/thumbnails/:requestId`, keyed by the step's first `requestId`; the relay holds it in memory beside the capture under a 1.5 MB cap of its own, only for an input the capture holds, once, cookie-only and owner-only, and drops it with the capture's seal and trim. A touch that began on the soft keyboard is never kept: that screen shows what was just typed. `CaptureSnapshot.thumbnails` lists the steps with a picture, read from `GET …/capture/snapshot/thumbnails/:requestId`. flow-runner's `RawStep.thumbnailKey` names each step's picture, and the dialog's Range strip shows it, marking a key on the soft keyboard as kept without one. The Range help now says the part starts at your first step in the app.
- e741247: Flows can turn the device (`setOrientation: portrait|landscape`) and fold it (`setPosture: folded|unfolded`). Both wait until the device reports the new state; a step the device cannot do ends as an environment failure, and a `--parallel` worker keeps the device. android-agent takes down the "Swipe up to continue" lock screen a fold puts up, unless the device was locked before or has a secure lock. The UI tree response carries `interfaceTurn` on iOS, read from the app by the tree runner, and `@tapflowio/protocol/screen` turns a point from the app's interface onto the device's portrait screen, so flow steps on an iOS app drawn in landscape land where the tree says.
- bee37cc: A touch lands where the device says it reaches its element, and a flow checks what the touch brings (#1125). protocol: `ui:reach:request`/`ui:reach:response`, `ReachTarget`, `ReachResult`, `UIElement.checked`/`selected`, `fromFramePoint`. agent-core: the `reach` capability. ios-agent: the UI-tree runner's `/reach` (`isHittable` and the hit point), and switch and selection state in the tree. android-agent: the uidump jar's `reach` mode (window layer and drawing order), and `checked`/`selected`. relay: `POST /api/v1/sessions/:sessionId/reach`, run records keep a step's `reach`, `reachNote` and `effect`, and the dashboard's Verify and Flow Runs show unchecked touches and touches that changed nothing. flow-runner: `tapOn`, `longPressOn` and `pinch` press the reached point, `scroll { until }` stops only at a reachable center, steps take `expect` and flows `viewport` (a flow carrying either cannot be read by an older flow-runner), `observeEffects`, and Flow Capture's swipe and point rules use reach. mcp-server: `run_flow` presses the reached point. cli: `flow run` says which touches were not checked.
- 24a5629: `input:touch:cancel` lifts an open touch without completing it (#1115). flow-runner sends it, followed by the end it sent before, when it leaves a session mid-gesture, so an agent that cancels shows the app a cancelled touch rather than a tap, and an older agent or relay completes the gesture as before. iOS cancels through the touch helper's digitizer event, Android through a palm on the gRPC slot (Android 11 and later), `ACTION_CANCEL` on scrcpy (not measured on a device), and a dropped gesture on the adb fallback; paths with no cancel lift with an up, as an end does. Agents announce `touch-cancel`, which the relay reads to keep the end that follows a cancel out of the watcher feed.

### Patch Changes

- 77fccad: The dashboard's warning for a token with no expiry is now a notice box, drawn in a new `warning` colour that follows light and dark mode.
- d5b62f1: Flow Capture records what each Android touch hit, as the iOS agent does, so Match and Edit treat Android taps the way they treat iOS ones. For a boot the relay marks as a recorded person's (`observed` with `touchObservations`), the agent asks, just after each touch-down is sent, what the accessibility tree has at that point (`Hit` in the uidump jar, through the field server, which holds its UiAutomation connection while the person is recorded, clearing its node cache before each answer, and lets go of it for a tree dump), and 0.85 s after the lift reads the app's frames once (`dumpsys gfxinfo <pkg> framestats`). It sends one `capture:touched` per gesture on the app under test — the element and button named by the UI tree's rules, whether a list was still gliding under it (a fling just before, the app drawing up to the touch and stopping at it, a list there), whether the app drew in answer (`acted`, unknown wherever the frames could be someone else's), the double-tap count and the touch's number in the app's process, left out once a touch in that process may have gone unreported. A hit read after the up reached the app is dropped with its report. Touches on the launcher, the status bar or on another app's dialog get none; a key on the soft keyboard is reported as `surface: 'keyboard'`. In the dashboard, Match finds a named tap by scrolling the way the swipe before it went on the screen, also when an Android device held sideways sent that swipe in its frame's space. In flow-runner, `recordedTarget` and `recordedSelector` tell elements that share an Android resource id (`pkg:id/name`, one per row of a list) apart by the reported label, and name none when that label is gone, so the tap goes to its point and is compared; any other identifier still names its one element whatever its label says now.
- d015a87: Flow Capture's keyboard read on an app that has no process (installed and not yet opened, the person on the home screen) is answered "not in front" once the app is 50 ms late, by asking for its process then, instead of after the 1.5 s deadline. Reads on the home screen took about 2 s, longer than a person takes between two taps there, so the default range kept the home-screen taps made before opening the app from its icon. The tap that opened the app is now left out too: iOS's touch report carries the touch's number in the app's process (`TouchObservation.seq`, optional), and a tap no app reported is taken for the icon's only when the next touch is the app's first; a touch the app reported is always in the app.

  <!-- changelog: internal — Flow Capture is unreleased; this fixes a regression in it before release -->

- 1161c17: Flow Capture's Match looks again, for up to 3 seconds, at a screen that does not look like the recording's before it stops there: a screen still on its way (a login's answer drawn after its spinner, a splash before the first screen) now goes on once it matches. When it came late, the screen is read again before the step, so a tap the app named is replayed on its element there rather than at its point.

  <!-- changelog: internal — Flow Capture is unreleased; the Unreleased "Added" entry's Match sentence is edited -->

- 3eff705: Flow Capture's Match no longer stops on a tap made while the screen the tap before it brought was still coming (a doubled tap's second touch: within 400 ms start to start, that iOS counted as a repeat, or at the same spot where the app named nothing under it or did not report it). Its recorded picture is of the screen before the first tap acted, which the replay never sees. Match does what the touch did when recorded: not sent if the app ignored it (offered in the review of ignored taps), sent if the app acted on it, and sent and marked fragile (`mid-transition`) where nothing says or where it comes right before typing (which that review never offers). flow-runner adds `madeMidTransition` and `MID_TRANSITION_MS`.

  <!-- changelog: internal — Flow Capture is unreleased; the Unreleased "Added" entry about ignored taps is edited -->

- 63c4d83: Flow Capture's Match stop shows where the two pictures differ, as boxes on the replay's picture, instead of a paragraph of possible causes; a screen whose cells differ by more than half is said to be mostly different. Continue anyway now remembers: the boxed areas are left out of later stops of this capture's Matches on the same screen (a later step's recorded picture alike to the accepted one outside those areas, the areas under a quarter of the picture, and never over the point the step touches), and a mostly different step is not compared again; a Match from another start forgets both. Remembered areas apply after the mid-transition rule, only to whether Match stops; a step they let go on is neither looked at again nor has the tap before it pressed again, and a screen mostly different now is stopped on whatever was remembered there. Back to Range stays on a stop only while nothing past the launch matched or the start can still move. flow-runner adds `screenCells`, `withoutAreas` and `diffAreas`.

  <!-- changelog: internal — Flow Capture is unreleased; the Unreleased "Added" entry about Flow Capture is edited -->

- 7c1e378: <!-- changelog: internal — Flow Capture is unreleased; this speeds up its Match and makes Verify's list follow the step running, nothing a released version shows -->
  Flow Capture's Match no longer reads the screen before replaying a launch that nothing waits on: after the reset the app is not running, and that read went unanswered until its 15 s deadline on every Match. Verify's step list follows the step running while the reader is at its bottom, as Agent activity does.
- 76a50f6: On a Mac over its memory limit, a recorded person's iOS boot no longer turns off what each tap touched and app accessibility: the relay now sends `observed` on `device:boot`, which the iOS agent watches by.

  <!-- changelog: internal — record-time observation is unreleased (not in v0.32.0); its Unreleased "Added" entry already describes the fixed behaviour -->

- 259a91f: Flow Capture reads the field typed into and where the on-screen keyboard is on a Mac over its memory limit too: no agent starts anything on the Mac to answer, so the memory gate only lost typing and step pictures. The unreleased `recorded` hint on `device:boot` is removed; the iOS agent observes by `observed` alone.

  <!-- changelog: internal — field and keyboard reads and `recorded` are unreleased (not in v0.32.0); the Unreleased "Added" entry is edited to drop the memory-limit sentence -->

- 0d0b9c5: Flow Capture turns a swipe into `scroll { until }` only when the swipe scrolled the tapped element into view: what was on screen before it moved with the finger, or the swipe was made inside a scrollable list. A drag-and-drop that finished a puzzle and brought up a Retry button on a new screen was turned into a scroll, so Verify searched the puzzle for Retry instead of dragging the last piece. A sideways swipe on a row of a vertical list (revealing its Delete) also stays a swipe: as a scroll, the replay swiped across the middle of the screen, on another row.
- d20f495: Flow Capture's Edit step: a click anywhere on a step's card selects it again in Chrome, not only on its label. The dashboard's press nudge (`transform` on `button:active`) made the label button the containing block of the `::after` box stretched over the card, so the box shrank to the label as the button was pressed and the release landed off it. Buttons marked `data-stretched` are left out of the nudge. The run video's timeline markers now really opt out of it: their `active:transform-none` lost to the base rule on specificity, so it is `!`-marked.

  <!-- changelog: internal — fixes the Edit step of the Flow Capture dialog (#1146), which no release has shipped yet; its Added entry stands. The timeline markers only lose a 1 px nudge on press -->

- 61560fd: Flow Capture, second part (#1125). Flows gain `tapOn: [x, y]`, `longPressOn` with a point, and `inputText: { secret: NAME }`, typed from a value `tapflow flow run --secret NAME` reads from the environment and never logged. `@tapflowio/flow-runner/browser` adds the capture module the dashboard uses to turn a person's recorded steps into a flow, and `SessionChannel` gains `replayInputs` and `pasteText` for replaying them. `@tapflowio/protocol/capture` holds the record's types, and the relay keeps each gesture's last move when it thins a long record. A run missing a secret stops before a device is chosen (`run_flow` before its install), and Android's `inputText` no longer puts the typed text in an error.
- 2d45442: The QA Session info card's step-capturing chip reads **Steps · On** or **Steps · Off**, short enough not to wrap, and its tooltip says where to change it: the **Flow Capture** card in Settings → Default, beside Profile and Password.
- e80f7e4: The relay's lockfile takes `node-forge` 1.4.2 and `follow-redirects` 1.16.2, both pulled in by `acme-client` for LAN HTTPS certificates. Fresh npm installs already resolved these; the Docker image picks them up with this release.
- e1fb844: Backfills: #1159

  The lockfile takes `node-forge` 1.4.3, `hono` 4.13.18 and `@hono/node-server` 2.1.8. The Docker image, built from the lockfile, ships the patched `node-forge` with this release; fresh npm installs already resolved all three.

- 322ef3d: Capture my steps no longer makes an iOS app lag. The agent read the soft keyboard and the focused field through an XCUITest runner, warmed at the boot of every person it recorded, and an attached runner made a busy SwiftUI app visibly stutter even with no query running. These reads now come from inside the app under test, through the injected library the network control already loads (no accessibility client, 3–4 ms a read); the runner starts only for a tree or reach query and is released after 30 s idle unless an automation client booted the device. A field in a web view, or one read while the app is not active, is reported as secure, so typing there becomes a secret. The relay's comments about warming are updated; its behaviour is unchanged.
- 1ebd418: Expose separate warnings when a container lacks a teammate-reachable public URL or an agent-reachable relay URL.
- dc61724: A touch on an element reached at its centre, in the frame the screen was just read in, is pressed on the first reach answer instead of after a second tree read and reach: on a busy iOS app each took about 2 s, and the step ran out of time confirming a point that never moved. A step that does run out says the device answered too slowly, with how long a reach and a read of the screen took; "kept moving" is said only when two answers disagreed. The relay ships the dashboard, whose Flow Capture Verify runs this engine.
- 43cfda0: A JSON request body is limited to 1 MiB and an invitation form to its own fields, and a WebSocket refused for its credential is read no further than one socket buffer after the refusal. An invitation avatar over 2 MB is refused instead of being kept cut off.
- 29e3627: Ship `NOTICE` and `LICENSE-APACHE-2.0` for tinyh264 (Apache-2.0), which the bundled dashboard uses to decode H.264 when WebCodecs is not available.
- 87b4212: Every upload stops 1 GB short of a full disk with `507` (`TAPFLOW_MIN_FREE_DISK_BYTES`), and a session recording is limited to 2 GB (`TAPFLOW_MAX_RECORDING_BYTES`) and to one file per upload.
- 562a193: `scroll { until }` searches with drags held still before the lift instead of flings, so the list stops where the finger left it instead of gliding on past the element. On iOS a fling's glide (10 rows on a SwiftUI List and a UIKit table, measured) skipped the element between two reads, and the search ended at the list's end without it; Flow Capture's Match stopped on the tap that followed. A held finger sends its point every frame with a tiny wobble, since iOS takes neither silence nor the same point repeated as a new sample (`holdStill`, exported). The step after two that moved nothing flings, for a pager that snaps a held drag back (after one, it drags again: a drag the device dropped also moves nothing), and the end of the list is three. Whether a step moved the list is read from rows that travelled with the finger; when the screen changed and nothing travelled, the step reads once more without a gesture to learn what changes by itself (a clock, a countdown). A match at the end is taken only where the device reaches its centre. Each step moves the content as far as the finger, so a long list takes more steps (45 rows on iOS: 9.6 → 13.3 s), and the search's default wait is 60 s. `FlowDriver.swipe` takes an optional `holdMs`; MCP `run_flow` and the dashboard's Match and Verify pass it on.

  The MCP client lifts a swipe's finger before it leaves the session, reports a connection lost mid-swipe as unconfirmed input, and no longer lets an old socket's late close drop the connection that replaced it.

- a0cbc41: Let keyboard users choose a file in Upload build and associate its File and Status labels with their controls.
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

### Minor Changes

- 38f0dc5: Settings → Apps has a merge mode: drag an app's bundle ID row onto another app to move that platform's ID and builds there, from the mouse or the keyboard. Renaming and deleting an app moved into each app's ⋯ menu there. App Center lists both bundle IDs of an app whose iOS and Android IDs differ, and opens the first app when the URL names one a merge removed.
- 355376b: Settings → Apps can split one platform of an app into a new app: in arrange mode (formerly merge mode), drop a bundle ID row into New app below its own app. `POST /api/v1/apps/:id/split` does the same. A merge is no longer one-way.
- 9c12778: A build's label shows on its row in App Center and can be changed, along with its version and build number, from the row's ⋯ menu (Edit build); scheduling and cancelling deletion moved into the same menu. The upload dialog takes a label and, folded away, a version and build number. `POST /api/v1/builds` accepts `version_name` and `build_number`, and `PATCH /api/v1/builds/:id` accepts both (empty goes back to the file's). The file's values are kept (migration 022, read through the `builds_effective` view) and returned as `binary`; `version_name` and `build_number` keep returning the values in use. Search also matches the label. An upload's `label` no longer names the app when the build file has no app name.
- 78a6545: The QA session device list follows the Mac without an agent restart: agents re-read their simulators and emulators every 30 s and send the list when it changed (`agent:devices`, to a relay that announces `'device-updates'` on `agent:registered`). The list is grouped by OS version with each person's favourites on top, and an Admin can rename or hide devices for the team (`PUT /api/v1/device-prefs`, `PUT`/`DELETE /api/v1/device-favourites`, migration 021). Hidden and renamed devices stay listed under their own names for MCP clients and runs. An Android emulator that is not running reports the version of its system image.
- b8f7ddb: An app can have a different bundle ID on iOS and Android. Upload a build with `app_id` and its ID is added to that app when the app has none on that platform, instead of starting a new app. `POST /api/v1/apps/:id/merge` moves one platform of an app, with its builds, into another. `GET /api/v1/apps` adds `bundle_ids` and `build_platforms`, and MCP `list_builds` gives each build its own bundle ID. A build's platform now comes from its file, and the build list's `platform` filter and the `build.status_changed` webhook use the build's platform rather than the app's.
- f967adf: A tester can come back to a QA session. The QA page's URL carries `session` and `device` once a device starts; opening or reloading it rejoins that device, keeping the installed app, when the device is waiting for that tester. A device that is off, or on and not theirs, is offered for a fresh start instead of being booted unasked. The relay remembers who a device is waiting for after a person's connection drops, for as long as the existing idle countdown runs, and the device listing says so: `waiting` (the person's `name` — display name, else the email's local part — and email as `user`, with `remainingMs`, and `aiHolding` while an AI client borrows the device) to everyone, and only to that person `resumable`, `releasedAgoMs`, `waiting.yours` and `waiting.buildId`; `heldBySelf` when another tab of the asker's account holds the device live; and `endedBy` (`name` and email) when someone else took or shut down the device while it waited, kept on every listing until the idle window passes. A shutdown counts only once it is forwarded to the agent, and the countdown is cancelled when the device reports it is down rather than when the shutdown is sent. The dashboard shows a notice for an interrupted session on App Center and the QA page, asks before a teammate takes a device someone is coming back to, and tells the owner who took it when they come back within the idle window. A device waiting for a person is not a candidate for the relay's capacity shutdowns, as a person's countdown is already not one for a lease, and a `device:shutdown-done` that arrives after a boot went out behind its shutdown no longer ends the wait and countdown that boot's session started.

### Patch Changes

- ce25ceb: Dashboard dialogs take one of three widths (sm 384px, md 448px, lg 512px) instead of one per dialog; the Streaming notice goes from 440px to 448px.
- 66fa54f: A viewer that reconnects to a device no longer wipes the app under test. Every install clears the app's data first (iOS uninstalls, Android clears), and the dashboard sent one on each `device:ready`, which a reconnect produces twice, so a Wi-Fi drop of a second cost the tester the app's state. `app:install` takes an optional `keepIfInstalled`: the relay then answers `app:install-done` itself when it last installed that build on the device, identified by build id and stored path, and joins an install of it already in flight instead of sending a second one. The dashboard sets it on every install after the first one of a session has landed, so picking a device still starts with a clean install. The relay drops its record on a shutdown, a cold boot or a ready that does not say, a full-erase or run-reset boot, and another install; a request joined to an install in flight is answered with an error when its agent leaves. `app:install-done` moves to `RelayOrAgentToBrowser`, since the relay now produces it too.
- 6065c82: The interrupted-session banner's Resume and End buttons are the same width.

  <!-- changelog: internal — polish of the unreleased session resume banner, already covered by its Added entry -->

- Updated dependencies [78a6545]
- Updated dependencies [f967adf]
- Updated dependencies [66fa54f]
  - @tapflowio/protocol@0.32.0
  - @tapflowio/agent-core@0.32.0

## 0.31.0

### Minor Changes

- fc96414: The dashboard draws an Android emulator that reports `bodyRotation` by its body: the frame as it arrives, in a shell of its shape, so a portrait-locked app shows on its side. Rotate spins the device a quarter clockwise, as on iOS, sends the turn once the spin has finished, and the next frame ends the spin; a turn whose frame never comes is undone after 4 s. Touches go out in the frame's space (`space: 'frame'`), so one sent right after a turn lands where it is aimed; a touch is refused only while the device is drawn mid-spin. Leaving a session no longer turns the device back. Real devices and emulators without gRPC (scrcpy) still toggle portrait/landscape.
- d02f08a: The dashboard shows and folds the iPhone Duo. The fold control Android foldables already have appears for it, and while it folds the screen says **Folding...** or **Unfolding...** and the new panel fades in. Both panels are drawn at one scale, so the cover shows at half the unfolded device, and a booting Duo is drawn as the folded cover. The device is turned the way it is held, frame and screen together, and **Rotate** turns it a quarter clockwise, the frame first and the screen after it.

  Every iOS device now turns on screen in 0.3 s when rotated instead of jumping, and a tap or frame-button press made while it turns is not sent, so it cannot land somewhere other than where it was aimed.

  A recording of an iOS device turned to landscape is no longer saved sideways: it is saved the way the device is shown, on every iOS device, and keeps the size it started with if the device turns or folds during it.

### Patch Changes

- 1e57d34: Device audio plays without ticking. The dashboard plays device audio at its own 44.1 kHz instead of the speakers' rate: each audio chunk is scheduled on its own, and at 48 kHz the chunk boundaries drifted off the sample grid and ticked several times a second. The audiotap helper's resampler carries its position and the previous frame from one Core Audio callback to the next; it used to start each callback afresh, dropping part of a frame and leaving each boundary uninterpolated, a tick every 10 ms and 44,062 frames a second instead of 44,100. The rebuilt helper asks once more for permission to record audio, which both iOS capture and the Android host-mute need.
- c859f83: The dashboard copies an iOS device's picture into the canvas that recording and screenshots read only when a new frame arrives. It copied it at full resolution on every display refresh, up to 120 times a second on a ProMotion display for a 30 fps stream, which cost the browser GPU time while nothing was recorded.
- 6cd0f97: The dashboard records an iOS device at up to the stream's resolution. The recording canvas was the size the device was laid out on the page, under a third of the stream on a native-tier iPhone; it is now the laid-out device scaled by the screen's stream pixels per page pixel, frame and cursor included, held to 1920 px on its longest side and to even dimensions. A native-tier phone with its frame meets that limit and is recorded at about 70% of the stream; the smaller stream tiers are recorded at their full size. Android recordings were already at the stream's size and are unchanged.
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

- 1445649: The dashboard shows the per-Mac boot gate. A person whose boot is held behind another device starting on the same Mac sees "Another device is starting on this Mac. Yours starts next…", from the relay's new `device:boot-waiting` (correlated, with the time the boot goes ahead regardless). The Mac picker no longer recomputes an 80 % threshold: `agents:listed` carries each Mac's `admission` (`booting`, `overloaded`) from the relay's own join gate, so a Mac at high CPU while a device is starting there can still be picked, and the card says a device is starting. On a Mac short of memory the card stays open while it has a device up to rejoin, and the device list marks the ones the relay would refuse (`memoryRefuses`: devices it has not brought up itself).
- c5acd02: `device:lease` asks the relay to choose a device instead of naming one. In one step the relay picks a free device of the platform, or of the build's platform, makes the asker its holder and boots it. It takes a device automation left up first. Otherwise it boots one on the Mac with the most memory left that its boot gate, automation cap and resource checks would let through. Those checks are asked without being recorded, so a Mac passed over is not charged a refusal. A device of automation's on another tier counts as a boot, as the boot itself would judge it.

  It never takes a device in a person's idle countdown (including one an AI client handed back to them), one a person booted, one starting or stopping outside the relay, or one that was up before the relay booted it. The answer is `device:leased`, followed by the boot's own `device:ready` or `device:boot-error` with the lease's `requestId`; a lease that cannot be served gets `device:lease-refused` with a reason and whether waiting can help. `agents:listed` gains `features: ['device-lease']`, so a client can tell a relay that would drop the message.

  `RelayClient` gains `lease()`, which leaves the session again if the join or boot after the choice fails, `canLease()` and a `clientId` option, so the clients of one run are one holder. `AdmissionReason` gains `all-held`.

- 34287be: A run decides which flows apply before it touches a device. `isEligible` in flow-runner is the one place that decides, for `tapflow flow run` and MCP's `run_flow` alike. With a build, a flow whose `appId` differs from the build's bundle id is skipped and the line names both ids; until now `appId` was read only by `clearState`, so a flow for another app ran and failed on its first selector, which read as a regression. A flow can carry `tags`, and `flow run --include-tags` / `--exclude-tags` pick by them (include is any of, exclude wins). A skipped flow is not a failure, but a run where none ran exits 2 before choosing a device, so a CI job that tested nothing does not pass. The build's bundle id is read from `GET /api/v1/builds/:id`; only a 404 is an error, and a token without `builds:write`, no token or no answer leaves the app check out with one line. The run record keeps a skipped flow and why (`skipReason`), the runs page and `list_runs` count them, and JUnit lists them as `<skipped>`. The relay migrates `flow_run_flows` to allow it. A new CLI on an older relay warns once that skipped flows are not recorded and records the rest.
- c9f1ff8: The relay caps how many devices automation keeps running on each Mac (`TAPFLOW_MAX_AUTOMATED_DEVICES`, default half the Mac's memory in GB, 1–8; an Android emulator counts as two). Each session remembers who cold-booted its device (`lastBoot`), past the holder leaving. An automated cold boot past the cap shuts down the longest-running idle device automation started, once the gate lets the boot through; with none idle it is refused with the new `BootRefusalReason` `host-at-capacity`, which flow-runner and MCP wait out. An automated boot refused for `host-memory-critical` also shuts down one idle automation device, one at a time per Mac. An automation client that joined a device during a person's idle countdown restarts the countdown when it leaves.
- 1e41b29: The relay boots one device at a time per Mac. A boot holds the Mac's slot from the moment it is let through until the device has settled — its CPU flat across three reports, or a cap — because the boot is what slows the other sessions on that Mac. An automated boot (flow runner, MCP) that finds the slot taken is answered with `device:boot-error` carrying `reason: 'host-booting'`. A person's boot is never refused: it waits in the Mac's one reservation, ahead of any automated retry, for at most 60 s. While a boot holds the slot, the `session:start` CPU check is paused for that Mac. `tapflow flow run` waits out a refusal with backoff, letting go of the session while it waits, for up to `--admission-timeout` (600 s). flow-runner exports `retryAdmission`, `admissionRefusalOf` and `AdmissionRefusedError`; MCP's `boot_device` says the Mac is busy and to call it again.
- 64a7bc0: The boot gate refuses new devices on a Mac whose kernel reports critical memory pressure. Agents report `kern.memorystatus_vm_pressure_level` as `agent:resources.resources.memoryPressure` (`normal`, `warn`, `critical`; macOS only, absent elsewhere). While an agent on a Mac reports `critical`, the relay refuses automated cold boots there with `device:boot-error` `reason: 'host-memory-critical'`, and holds a person's cold boot in the reservation as it does behind another boot; the reading lapses 15 s after the last report that said so. `device:boot-waiting` carries an optional `reason` and is sent again when the wait's reason changes. flow-runner and MCP treat any `reason` on a refused boot as a busy Mac, including one they do not know (`AdmissionReason`, `'unrecognised-refusal'`), so a newer relay's reason is waited out instead of failing the run.
- c031327: A run's record can hold several devices. `POST /api/v1/runs/:id/device` takes the reporting device's `sessionId`, `deviceId` and `deviceName` and keeps one entry per session in `deviceReset.devices`, merged inside the write so devices reporting at once do not overwrite each other; the fields beside it stay the first device's. A new `POST /api/v1/runs/:id/flows/:idx/start` says which device a flow started on, so the run page shows each running flow on its device instead of guessing the first unreported one; a run from a runner that does not send it is shown as before. `GET /api/v1/runs/:id` adds `watchSessionIds`, every session the runner holds.

  `tapflow flow run` sends both. The run page lists the devices of a run on several, each with its reset, the flow it is on and its own watch link, and the runs list says how many devices a run shared.

- d310508: `tapflow flow run` resets the device before its flows, and `--no-reset` turns that off. `device:boot` takes `runReset: { uninstall, clear }` (app ids), which a relay drops rather than refusing the boot when it is malformed; the agent carries it out after the device is up and before `device:ready`, and reports `runReset: { done, failed }` there as `RunResetItem`s. iOS uninstalls the apps the run will install, clears the files of the rest, waits for `simctl bootstatus` on a cold boot, then resets the keychain, `simctl privacy` grants, pasteboard and simulated location; Android `pm clear`s every named app and clears the clipboard over gRPC. `agent-core` adds `runResetSteps`, `resetApps` and `RESETTABLE_APP_ID`, which keeps an id that is not an app id away from `adb shell`. `RelayClient.bootDevice` now returns what the ready said (`BootOutcome`). Run records gain `device_reset_json` (migration 019), written as `requested` at creation and filled from `POST /api/v1/runs/:id/device` right after the boot; the run page shows it.
- 0e18ee1: Follow-ups to service tiers. **The feature list is renamed from `allow` to `keep`** (`serviceTier.keep`, `tapflow flow run --keep push,photos`) before any release carried it: "allow push" read as granting the app a permission. `--service-tier stock --keep ...` is refused, since stock switches nothing off. The run record keeps the tier a run asked for (`serviceTier`, migration 018), and the run page shows it. The dashboard marks a running device a run left slim (**Most services off**) and says in the info card that a restart turns its services back on. `tapflow doctor` counts devices by tier (`on (2 devices: 1 lean, 1 slim now)`). And a simulator whose override marker cannot be read is put back on its plist defaults for every label a tier can touch, instead of having its current overrides recorded as the originals and left off for good: `LeanStore` takes the managed labels as its second constructor argument (`MANAGED_LABELS`).
- d4055b4: A run can choose which background services an iOS simulator boots with. `device:boot.payload.serviceTier` (`{ name: 'stock' | 'lean' | 'slim', keep }`) asks for a tier; the iOS agent writes exactly that tier's launchd overrides before the boot — reverting the previous one first, so a device a run left slim comes back to a person on exactly the default tier — and restarts a running device that is on another tier. A boot that asks for none gets `agent.lean`'s tier, as before. Each device reports its current tier on register and on `device:ready`, and the relay counts a restart onto another tier as a cold boot for the per-Mac boot gate. `tapflow flow run --service-tier slim --keep push,photos` asks for it; flow-runner exports `parseServiceTier` and `SERVICE_FEATURES`; agent-core exports `sameServiceTier`. `LeanStore.apply` is now private: change a device's tier through `setTier`.

### Patch Changes

- 26f0c11: A person's session join to a device the relay has already brought up is no longer refused for memory over `TAPFLOW_RESOURCE_THRESHOLD_PERCENT`, so a tester whose dashboard reconnects keeps their device on a Mac other devices have filled. The CPU check still applies to every join, and flow runs and AI agents are still checked for memory.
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

- 5f7c3c8: With the dashboard sidebar collapsed to icons, the account button at its foot is named after you. It shows only your avatar there, and with no picture it was announced by its initial alone; your name and email are now kept for assistive technology while staying hidden on screen.
- 03376b0: The comment box in a QA session recovers from a failed post. If the relay could not be reached, Post stayed greyed out; if it refused the comment, nothing was said. Either way it now says the comment was not posted and keeps the text to try again. Picking an image also behaves: a rejected pick no longer leaves the earlier image attached, and the same image can be picked again after posting.
- ded265b: The dashboard's sidebar closes on a phone once you choose a page in it or go back. Below 768px it opens as a sheet, and following a link left the sheet covering the page it had just opened.
- 841397a: Dashboard: a link to the dashboard shows the tapflow banner as its preview image (`og:image`, 1200×630, served by the relay itself), with a title and description, in chat apps whose crawler can reach the relay.
- 41c45c4: Leaving a QA session now shuts its device down. Going to another page with a device running was meant to stop it, but the message was dropped as the page's connection closed, so the device kept running, unused, until the relay's idle timeout (5 minutes by default).
- 9548211: Flow Runs no longer jumps when its runs finish loading. The placeholder rows it shows while waiting were 6px taller than a run, so the table shrank as the runs arrived.
- d3c30f7: Dashboard notifications are set in the dashboard's font (Inter) on every system, instead of each operating system's own interface font.
- 97f50f0: Dashboard notifications now use the dashboard's own toast styling: shadcn's current Toaster. Their icons are the same outline icons as the rest of the dashboard, and the "uploading" toast takes the dashboard's popover colors and corner radius. Success, error, warning and info keep their colored backgrounds.
- 3b5c4df: The App Center's version search matches `%` and `_` as typed. They were read as wildcards, so searching for `%` listed every build and `1_0` also found `1.0.5`.
- a38fe51: A nickname or team name of only spaces is no longer saved. Settings refuses it with the message an empty one gets, and the relay trims both: a blank nickname now shows as the part of your email before the `@` in the sidebar and on comments, and a blank team name leaves the current one. Before, the name showed blank in the sidebar and on comments, and the avatar was an empty colored circle. A name already saved as spaces stays blank until it is saved again.
  - @tapflowio/protocol@0.28.1
  - @tapflowio/agent-core@0.28.1

## 0.28.0

### Minor Changes

- 9b10eb4: Dashboard: a watch page (`/automation/sessions/<id>`) shows, read-only, the device an AI client is driving; it is reached through the link below, and the QA session's device list says which AI client holds a device. `connect_device` returns `watchUrl`, and `tapflow flow run` prints it outside CI. The relay sends `watchUrl` only when it knows an address teammates can open (a tunnel or `relay.url`); otherwise the client builds the link from the relay address it dialled.
- 0a191c6: A run's page on the dashboard plays each flow's video inside the device frame: a seek bar with a dot where each step starts (red where it failed) and a bar where frames never reached the relay, catching on steps when dragged, with play, pause and speed. A flow without a video says why. Settings → Default gains a "Flow run videos" card for Admins: storage in use against the limit in effect, and sliders for how long passed flows' videos are kept and how much storage videos may use. The relay's run detail (`GET /api/v1/runs/:id`) carries each flow's `video` summary.
- 70f73ea: Dashboard: a Flow Runs page (`/automation/runs`), listed in the sidebar once a run is recorded, lists `tapflow flow run`'s records, opening on CI runs, filterable by source, status, flow name and build; a run's page shows each flow's steps, failure message and screenshot, separates app failures from environment problems, and offers **Watch the device** while the run is in progress. The relay's `flow` filter now matches part of a name, ignoring the case of ASCII letters. `tapflow flow run` prints the run's page link when it ends, outside CI.
- ce73d00: A recorded `tapflow flow run` now keeps the screen each passed flow ended on, as the evidence that it passed, and the dashboard's Flow Runs page shows it under the flow. The flow runner's engine takes `captureLastScreen` and returns `lastScreenshot`; it is off by default, so MCP's `run_flow` is unchanged.
- b057ec2: Relay: flow run records (`/api/v1/runs`) — create, report a flow, upload a failure screenshot, finish, list and read. `tapflow flow run` writes them and the dashboard's Flow Runs page reads them. Deleting an app now removes its builds' recordings, run records and files, and no longer fails when one of its builds has a recording.
- 3c01784: Relay: flow run videos (`/api/v1/runs/:id/flows/:idx/video`) — a runner opens a flow's video, sends numbered chunks and ends it; anyone who may view reads the chunk index and byte ranges. Videos live in `run-videos/` beside `uploads/`, are capped per flow and by a team-wide storage cap (default 20 GB, never closer to a full disk than 1 GB or 10%), and passed flows' videos are kept 3 days by default; both are team settings. `tapflow flow run` sends them and a run's page on the dashboard plays them.
- d17a75f: Watch a session an AI client is driving, read-only. `session:start` gains an optional `clientKind` (`dashboard`, `mcp`, `flow-runner`), which the MCP server and the flow runner now send. A session held by an AI client can be watched by a signed-in teammate through the new `watch:start` / `watch:stop`, answered by `watch:started` / `watch:refused` and followed by `watch:holder-left` / `watch:ended`. The device list names the AI client driving a device (`holder`), and an AI holder's `session:joined` carries `watchUrl`. All additive: an older client is simply not watchable, and an older relay ignores the new messages.
- e54cf56: A `tapOn` that matches nothing or several elements carries up to three suggested lines on its failed step (`StepResult.suggestions`), each verified to tap exactly one element on the screen it failed on. `tapflow flow run` prints them as `try:` lines and records them; the relay stores them whole (an over-long one is dropped, never cut) and the run page shows them with a copy button; `get_run` passes them to an agent. Not for `assertVisible`. An input field is suggested by its `id`, never its label.
- acaf4dc: A session's watchers get `watch:action`: what its holder did, built by the relay from the input and app commands it passed on (tap or swipe at the gesture's end, key with character keys unnamed, button on release, typing as a character count, launch, install, clear-state, open-url without the URL) and from the holder's optional `session:activity` label. flow-runner exports `activityLabel(step)`, a step's name with typed text, URLs and character keys left out, and `onStep` carries it on a step's start; `RelayClient.activity` sends it. `tapflow flow run` and the MCP server's `run_flow` send one per step. The watch page lists the last 100 and marks taps and swipes on the device.

### Patch Changes

- bc20841: Dashboard: long pages such as Settings → Default no longer get a second scrollbar on the window, and the header no longer scrolls out of view. A screen-reader-only status line near the bottom of a form was stretching the page past the window.
- c3887a3: Dashboard: App Center's build list, Mac Resources' charts, and the Team and Tokens tables show a skeleton of the content while it loads, instead of a "Loading…" line. It appears only for a load slower than a quarter second.
- be7a7cd: Dashboard: dialogs, menus, selects and tooltips fade and scale in and out, and the mobile sidebar slides, instead of appearing and vanishing at once. The motion classes were always in the components, but the Tailwind plugin that defines them was never installed. With the OS set to reduce motion they still open instantly.
- 399a5ae: Dashboard: platform badges in App Center's build rows and in Settings → Apps, and the QA session's "No agents available for …" line, read `iOS`, `Android` and `Both`. They read `Ios`, or `ios` in the QA session line, because the lowercase API value was shown as it came, with only CSS capitalization on the badges.
- 81aebb6: Dashboard: the read-only copy fields (invite and reset links, API token, agent command, `tapflow admin init`) use the same text size as every other field. They were already 14px on a desktop browser; on a phone they were 12px and are now 16px like the rest.
- d9ec399: The Flow Runs list marks a run that failed only on the environment (device, agent or relay) as **Environment problem** in gray rather than **Failed** in red, and a run's page does the same for the run and each flow.
- 6f9b9b4: Dashboard: the theme is applied before the first paint, so a dark-mode reader no longer sees the page flash light while it loads. `next-themes` is patched so its `ThemeProvider` no longer renders a theme script React never runs on the client, which also removes React 19's "Encountered a script tag" console warning.
- 6f3b8a8: <!-- changelog: internal — markup only; the scope line renders the same and only a dev-mode console warning goes away -->

  Dashboard: the scope line in the Create token dialog wraps its badge in a `div` instead of a `p`, since a `p` cannot contain the badge's `div`.

- 9b68ce4: `session:start` takes `stream: false` from a client that does not read the device stream, and the relay then sends that holder no frames (video or audio); watchers are unaffected. The MCP server always joins this way, and the flow runner does when no stream listener is set before joining (`tapflow flow run` without video recording). An older relay drops the key and keeps sending.
- 0c32562: The iOS agent starts its UI-tree runner as soon as a device a flow runner or MCP client booted is ready, instead of on the first tree query, so the first selector step after a boot no longer spends the runner's 8–9 s cold start inside its timeout. The relay tells the agent who is booting by adding `automation` to the forwarded `device:boot`; a dashboard boot is not warmed. A runner killed from outside, or left without its simulator when the simulator was shut down outside tapflow, is now replaced on the next query instead of being asked again until xcodebuild exits.
- ccdbe40: `POST /api/v1/apps` answers 409 when an app with the same bundle ID already exists, on any platform, instead of creating a second one. Migration 007 dropped the database constraint to have the handler check it, and the check was never written. An upload without `app_id` finds its app by bundle ID alone, so a second app with the same bundle ID never received those builds. The dashboard's message for this case now reads "App with this bundle ID already exists".
- 0344864: A build upload whose file part has no file name (sent as `application/octet-stream`) is refused with 400 "Only .app.zip / .tar.gz (iOS) or .apk (Android) files allowed" instead of failing with 500.
- Updated dependencies [9b68ce4]
- Updated dependencies [d17a75f]
- Updated dependencies [acaf4dc]
  - @tapflowio/protocol@0.28.0
  - @tapflowio/agent-core@0.28.0

## 0.27.1

### Patch Changes

- 036c681: An agent that drops off the relay can now be diagnosed afterwards. Relay and agent output lines start with the local time. In `tapflow logs` the relay records agents connecting, an agent's connection closing or being replaced by a new one, and a connection it ended because it stopped answering, with the agent's name and how long since it last answered; it also notes a check that ran late because the relay itself was held up or the machine slept. The agent's "relay disconnected" line now carries the close code, any network error, and how long since the relay last checked on it. In the terminal output, a process whose work was held up for about three seconds or more prints a `[stall]` line with a lower bound on how long, a window for when it began, and whether it was busy or waiting. Under `tapflow start`, where the relay and agents share one process, that line cannot say which of them was held.
- 4447d2d: The iOS viewer no longer stays on its loading placeholder when the agent could not build the device frame. It shows the screen on its own, at the device's own proportions once the first frame arrives, and says the side buttons (lock, volume) are unavailable for that session. The waiting notice is now readable over a picture already on screen, where it reads "Waiting for next frame": the screen is dimmed behind it, and the text no longer flickers over a still screen.
- 0d4742a: The relay handles errors on each WebSocket connection and on each uploaded file, so an error in one client's connection or upload ends only that connection or request.
- c675625: A trusted proxy that leaves out `X-Forwarded-For` is now flagged. A request from an address in `TAPFLOW_TRUSTED_PROXIES` without that header is treated as coming from the proxy itself, and for a proxy on the relay host that means local, which is deliberate because the host's own agent and CLI connect that way. The relay now states that rule at start when the list is set. It also warns once when a listed proxy sends proxy headers such as `X-Real-IP` or `X-Forwarded-Proto` but no `X-Forwarded-For`, which is the usual sign of a misconfigured proxy. `SECURITY.md` previously said such requests were treated as remote and has been corrected. Reported by @jourasharsy as part of GHSA-pq37-jfvf-hhhc.
- ce820c5: A failed upload no longer leaves a partial file or an open file behind. An avatar or team logo upload that fails or is over the size limit now keeps the current image instead of saving a broken or truncated one.
- Updated dependencies [036c681]
  - @tapflowio/agent-core@0.27.1
  - @tapflowio/protocol@0.27.1

## 0.27.0

### Minor Changes

- d0c3a88: Every dashboard form that sets a password states the 8-character rule under the new password field before anything is submitted (#823): first-admin setup, invitation, password reset and the password change in Settings. The hint is the field's description, and a refusal replaces it in the same place with the error, which states the rule itself, and the length now comes from one constant shared with the validation, so the two cannot drift.

### Patch Changes

- 751fc4b: `agent-core` exports the capability vocabulary as a runtime value, `KNOWN_AGENT_CAPABILITIES`, with `AgentCapability` derived from it, plus `isAgentCapability()` and `hasCapability()` (#700). The relay checks `network-control` and `build-download` through `hasCapability`, so renaming a capability fails to compile there instead of silently turning a gate off. The capability list on the wire stays `string[]` and the relay still forwards entries it does not know.
- 58963d8: The Android agent reports each AVD's form factor, read from its config.ini at register: a hinge with a tablet-sized unfolded screen is `foldable`, a smallest width of 600 dp or more is `tablet`, otherwise `phone`. A flip folds to a phone and is reported as one, a resizable AVD is read by its screen, and a TV, Wear, desktop or automotive image reports none. The AVD is looked up where the emulator looks for it. The boot skeleton takes the device's shape: a phone, an iPad or a foldable upright, or an Android tablet on its side.
- 6411c57: Axios 1.20.0 through `acme-client`, for twelve advisories in 1.x — among them GHSA-m8m8-qj5v-23w3 (socket hijack through a prototype-pollution gadget) and GHSA-mghh-pgcx-3jjj (ReDoS reachable through a redirect `Location`), both in the Node HTTP adapter `acme-client` uses. The relay sends requests through it only to issue LAN HTTPS certificates. Also records Nodemailer 10.0.11, which landed in #906, a Dependabot PR the changeset gate does not run on: GHSA-prgh-xp8r-p3m5 and GHSA-v53p-9fqp-m79j (quadratic-time address parsing, a denial of service) and GHSA-g57g-f23g-4646 (a quoted local-part producing a malformed envelope recipient).

  Backfills: #906

- 4cf9ecc: Removes code nothing used: the dashboard's old session list and its relay plumbing, and lint directives that disabled rules the config never enables. No behaviour changes.

  Backfills: #900, #926

  <!-- changelog: internal — dead code and unused lint directives, nothing a user can observe -->

- cb39bf4: The dashboard says why **Launch app** failed. A failed launch stopped the spinner and showed nothing, so the button looked like it did nothing; it now raises a notice, "The app did not launch", with the reason beneath it. A launch started by another client on the same session, such as an MCP agent, still shows nothing in this viewer.
- 6f9c923: Devices carry an optional `formFactor` (`phone` | `tablet` | `foldable`) from the agent's register to `agents:listed`. The iOS agent reports it from `simctl list devicetypes` (`productFamily`), read once per connect with a timeout; a failed lookup falls back to the last answer, or to none on a first connect. A relay drops a value it does not know rather than refusing the register, and refuses a value that is not a string. The iOS viewer uses it to name an iPad's volume buttons by what they do: iPadOS raises the volume with whichever button is on the right or on top as held, so in landscape the tooltips swap where that differs from the physical names.
- c214eed: Dashboard forms no longer read the focused field's error twice to a screen reader after a refused submit (#824). A field's error is its input's description only. Focus moves to the first invalid field after the render that describes it (react-hook-form's own focus, which arrived before the error, is off), so the error is read once as focus lands. One visually hidden polite region per form says how many fields need attention, led by the error of a field that already had focus (Enter pressed in it), emptied and refilled on each refusal. Nothing changes on screen.
- 89f0d13: The iOS screen keeps its rounded corners in Firefox on macOS (#908). While frames flow, Firefox's compositor promotes the large WebGL screen canvas to a native layer and drops its rounded clip ([Bugzilla 2068303](https://bugzilla.mozilla.org/show_bug.cgi?id=2068303)). The dashboard now gives the screen canvas and the decoder surface an opaque `mask-image` there, which keeps them out of that promotion — confirmed on #908 by toggling it with the stream running. Other browsers are left alone: the defect was seen only there, and what the mask costs elsewhere was not measured.
- 6fef0b8: The viewer's Focus row says whether keystrokes go to the device — `Focus · On` or `Focus · Off` — instead of showing the difference only as emerald against grey (#747, WCAG 1.4.1). The colour stays as a second cue.
- fe47586: The iOS viewer's frame buttons are pressed through elements the browser hit-tests, laid out once per layout instead of a per-event nearest-rectangle search with a hand-written inverse of the landscape rotation. Each target is the button's length along its edge and runs from the frame's box to the button's centre line, where the frame body begins, so clicking the bezel or the page beside the device no longer presses a side button (#785).
- 421715e: An iOS frame button pressed again within 100 ms of releasing one keeps its pressed image while held. The earlier release's timer used to clear it; the timer is now cancelled by the next press and when the viewer unmounts.
- 751fc4b: An Android device whose network state tapflow has never managed to read is reported as unknown, not as online (#667). If airplane mode could not be read when the device booted, or when a network toggle failed before any read had succeeded, the agent answered `offline: false`, so a device someone had taken offline in the emulator's own UI was drawn as on the network. `network:state` now carries a third payload shape, `NetworkUnobserved` (`{ available: false, reason: 'state-unconfirmed' }` with no `offline`), sent on `device:ready` and in reply to `network:set`; the reply to a viewer's re-join stays silent as before. The dashboard draws it as unknown and says the state could not be read.

  **Type-level breaking change.** `NetworkStatePayload` gains the member, so `offline` is `boolean | undefined`: code that assigns it to a `boolean` no longer compiles, and a truthy test reads the new shape as online. Narrow on `payload.offline === undefined`, not on `'offline' in payload`. Android's in-process `networkState()` now returns this payload where it used to throw for a device never observed. A released dashboard (0.20–0.26) draws the new shape as online, which is what it drew for the `false` it replaces.

- 7af2259: Nodemailer 10.0.2, for GHSA-6vj9-mwq6-2f5v: a process-global DNS cache reused one transport's TLS server name for another. The bump itself landed in #898, a Dependabot PR the changeset gate does not run on.

  Backfills: #898

- b8ce411: A `device:boot` stranded by an agent restart is now settled by the relay instead of the client (#885). The relay tracks in-flight boots by the agent socket they were dispatched to and answers only the ones tied to the replaced socket with a correlated `device:boot-error`, sent after `session:rebound` — so a boot the new agent is already handling completes normally instead of failing with "never saw this request". The failure still carries the rebound cause and reads as environmental. A new client against an older relay no longer has the client-side workaround and waits out the boot deadline again, as before #865: slower but correct, and intentional, since the relay and the clients upgrade separately.
- 2c5b184: `input:rotate` carries an optional target, `payload.orientation` (`portrait` or `landscape`), and both agents go there instead of toggling (#910). A toggle has a memory on each side, and the agent's was reset on every re-register while the device stayed put, so after an agent restart the viewer's undo turned the device landscape and every later press stayed inverted. Rotations are now queued per device, so a held shortcut or a boot racing the first press lands in order, and both agents stand the device upright when a session boots: iOS always, Android only when it is already locked to a turn, so an auto-rotating emulator is never newly locked. An agent without the field toggles as before, and the dashboard still sends its undo only from landscape, so a newer dashboard against an older agent behaves as it does today.
- 57e91d3: A device shutdown that fails now says so (#455). iOS answered a failed `simctl shutdown` with nothing and Android answered a failed `adb emu kill` with `device:shutdown-done`; both now send `device:shutdown-error`, which moves from `RelayToBrowser` to `RelayOrAgentToBrowser`, and when `adb emu kill` fails (or adb has no console for the emulator) Android checks the process table before answering. Both agents also answer a correlated shutdown for a session they hold no state for. The relay now hands a correlated shutdown's answer to the socket that asked when that socket does not hold the session (#567), and tells it the outcome is unknown if the agent goes away for good first. Upgrade the relay before the agents: an older relay drops the agent's new error, so a failed shutdown on an upgraded Android agent goes unanswered instead of being reported as a success.
- 1b3f024: `serveStatic` confines what it serves to `publicDir` (GHSA-pq37-jfvf-hhhc). It joined the raw request target onto `publicDir` with no containment check, so an unauthenticated request such as `GET /../../etc/passwd` read any file the relay's user could — including the database and the JWT secret (the persisted `jwt-secret` file, `.env`, or `/proc/self/environ`), which together were enough to forge any member's session. The joined path is now resolved and refused with 404 unless it stays inside `publicDir`, before the index lookup and the precompressed siblings are derived from it — the check `serveUpload` has had since #173.
- cf88fd9: Webhook delivery judges the address a destination resolves to, not only its name (GHSA-32j8-75h9-978f). `validateWebhookUrl` compared the hostname as a string, so `foo.localhost` or any name pointing at loopback passed, and delivery used global `fetch`, which followed redirects to anywhere. Delivery now goes through `createSafeFetch` (`lib/webhookTransport.ts`): it resolves the host inside the connection's own `lookup`, drops loopback, unspecified, link-local and metadata answers (including IPv4-mapped, IPv4-compatible, NAT64 and 6to4 spellings of them), connects only to an answer that passed, refuses the name when none did, and does not follow redirects. It sends `User-Agent: tapflow-webhook`, since edge WAFs refuse requests without one and `fetch` used to send its own. Registration also rejects `*.localhost`, URLs carrying credentials (which `fetch` refused and node's client would send as `Authorization`), and the literal forms the string check missed (`[::]`, `fe80::/10`, `0.0.0.0/8`, `fd00:ec2::254`). Private LAN ranges stay allowed, and a `.local` name whose answers include an `fe80::` address still reaches its LAN address.
- Updated dependencies [751fc4b]
- Updated dependencies [6f9c923]
- Updated dependencies [751fc4b]
- Updated dependencies [2c5b184]
- Updated dependencies [57e91d3]
  - @tapflowio/agent-core@0.27.0
  - @tapflowio/protocol@0.27.0

## 0.26.1

### Patch Changes

- 4ecf4d5: When the relay cannot read its database right after a write that reduced a member's access (role change, removal, token revocation, password reset or change), it now closes the connections that rest on what was changed (one revoked token's, a password change's sessions, or all of a member's) instead of leaving them until the database recovers. Other members' connections are still left alone during a database fault.
  - @tapflowio/protocol@0.26.1
  - @tapflowio/agent-core@0.26.1

## 0.26.0

### Minor Changes

- c104870: A password reset revokes the member's personal access tokens, CI and agent tokens included, and disconnects agents that use them. A self-service password change keeps the tokens. The reset dialog says so.
- c23b00d: Team accounts are harder to take over and easier to recover.

  - Changing a password, by reset link or in Settings, ends every session issued before it and closes the user's open connections. The browser that made a self-service change gets a new cookie and stays signed in. Everyone signs in once after upgrading.
  - An invitation never changes an existing account: inviting a member's address, or accepting an invitation for one, is refused with 409.
  - **Reset pwd** gives the Admin a copyable reset link, as an invitation does, and also emails it when SMTP is configured. `send-reset` returns `token` and `resetUrl`; only the newest link works.
  - Email addresses are stored and compared without regard to letter case or surrounding spaces, and existing ones are normalized on upgrade. Addresses that differ only in case are left alone and named in the relay's startup log.

- f71578c: Developers and QA see **Settings → Tokens** and can create their own API tokens; the Agent type is still offered to Admins only, and Viewers still do not see the page.

### Patch Changes

- e8b187a: Documentation links follow the reorganized docs: the dashboard's Standard-mode notice opens the HTTPS page, the sidebar's **Docs** opens the page for teammates, and the iOS agent's CoreSimulator error names the iOS Simulator troubleshooting page. Old links keep working through redirects.
- f8ea0ac: The **Restart this device?** dialog in a QA Session no longer says that installed apps and their data stay. After a restart the dashboard installs the build under test again, and both agents clear that app before installing it, so its data is gone; other apps on the device keep theirs. The dialog now says so.
  - @tapflowio/protocol@0.26.0
  - @tapflowio/agent-core@0.26.0

## 0.25.0

### Minor Changes

- 761db41: Relay authentication is tightened in four places.

  - `GET /api/v1/logs` answers only the relay's own host. Another machine, the tunnel listener, and a remote client behind a trusted proxy get `403` telling them to run `tapflow logs` on the relay host, signed in or not. `?lines=` is now an integer from 1 to 500 (100 when absent or not a number).
  - A remote WebSocket that authenticates with a personal access token needs the `view` scope to open device sessions; a token without it is closed with 1008 and a reason naming the scope. An `agent`-only token can no longer act as a browser, before or after it registers as an agent.
  - An `agent`-scope token works only while its owner is an Admin. The handshake refuses it otherwise (1008, with a reason telling an Admin to issue a new one), a `view,agent` token of a non-Admin owner may still browse but not register an agent, and the relay logs at start how many agent tokens are affected.
  - The session cookie is checked against the users table on every use, so a removed member is refused everywhere at once — every HTTP route, `/uploads`, recordings, and the WebSocket handshake — instead of until the 7-day cookie expired. Open WebSockets are re-checked on the 30-second heartbeat and right after a member is removed or has their role changed, a token is revoked, or an invitation is accepted for an existing account: a socket whose member, token or cookie is no longer valid, or has expired, is closed with 1008, and an agent closed this way ends its sessions at once instead of holding them for the reconnect grace.

  A token's "last used" time now moves only when the relay accepts it, and a refused WebSocket is logged with its reason, once per token per minute. A database error while authenticating a WebSocket or an `/uploads` request closes that one connection (1011) or answers 500 instead of stopping the relay.

  A personal access token, an invitation link and a password-reset link now stop working at their expiry time. Each was compared as text against SQLite's clock in a different format, so it kept working until the end of its expiry day (UTC).

- 9751c9c: Viewer is now read-only. A Viewer can look at builds, test them in a QA Session and comment, but uploading a build (`POST /api/v1/builds`), changing its status (`PATCH /api/v1/builds/:id`), scheduling or cancelling its deletion, and every `/api/v1/webhooks` route — listing included — answer `403 { "error": "Viewers have read-only access" }`. This holds for a personal access token too: the owner's role decides, so a `builds:write` token owned by a Viewer can no longer upload. In the App Center a Viewer's **Add App** and **Upload build** buttons explain the refusal in a toast instead of opening a dialog, and build rows show the status without the status menu or the deletion button.

  QA can now create, rename and delete apps, as Developer can, and sees the apps section in Settings.

  The endpoints that check the role — team management, workspace settings, password-reset emails, issuing an `agent` scope token, deleting a comment, and uploading or changing builds, apps and webhooks — read it from the database on every request instead of from the 7-day login cookie, so promoting or demoting a member, including an Admin, takes effect there on their next request, without signing in again or issuing a new token. A member removed from the team, an Admin included, gets 401 from those endpoints on their next request.

- 853a2aa: The dashboard's **New token** dialog offers **No expiration**, matching the API, which has always read an omitted `expires_in_days` as a token that never expires. The expiry is now a choice of 7, 30, 60 or 90 days, a custom number of days (still 1–365), or **No expiration**; the default stays 30 days. Choosing **No expiration** shows a recommendation beside the field: such a token stays valid until it is revoked, so CI tokens should expire in 90 days or less. The token list marks tokens with no expiry **No expiration** instead of "Never", so an Admin can find them and clean them up.

  `POST /api/v1/tokens` now answers `400` for an `expires_in_days` that is negative, not a number or numeric string (an empty or blank string, a boolean or an array included), or too large to be a date. A negative count used to create a token that was already expired, and a value too large for a date failed with an error instead of a response. An empty string used to mean no expiry, so a CI template whose variable came out empty got a token that never expires; it is now rejected. Omitting it, `null` or `0` still means no expiry, a numeric string such as `"30"` still works, and the API has no 365-day cap like the dialog's: only a count too large to be a date is refused.

### Patch Changes

- e466590: `POST /api/v1/comments` accepts a personal access token with the `builds:write` scope, as `POST /api/v1/builds` does. The CI recipe in the Build Distribution guide uploads a build with a PAT and then posts the branch and commit as a comment with the same PAT, but the comment route accepted only the dashboard cookie, so that step got a 401 and, under `curl -sf`, failed the job. A PAT without `builds:write` gets a 403; the dashboard cookie works as before.

  A comment on a build that does not exist now gets a 404, and a comment the database refuses for any other reason — such as one posted from a browser whose user an Admin has since removed — gets a 500. Both used to fail inside an asynchronous callback where nothing caught the error, and a relay started with the `tapflow` CLI exited on it. The comment's `author` in the response also falls back to the email's local part when the user has no display name, as the comment list already did.

  - @tapflowio/protocol@0.25.0
  - @tapflowio/agent-core@0.25.0

## 0.24.0

### Minor Changes

- 2700746: Lean mode for iOS simulators. With `agent.lean: true` in `tapflow.config.json` (or `TAPFLOW_LEAN=on`), the agent turns off a fixed list of background services — Siri and Apple Intelligence background work, iCloud Keychain and backup, Health app and HomeKit, photo analysis, Screen Time, iMessage and FaceTime, Continuity, telemetry and similar — on each simulator it boots, and puts them back when it shuts the simulator down. Measured on iOS 27, a simulator uses about a quarter less memory. Wallpaper, widgets and the services apps commonly call (push, StoreKit, CloudKit, HealthKit, the photo picker, universal links and others) stay on; an app that needs one on the list should run with Lean mode off. `tapflow init` asks on a Mac (default off) and `tapflow doctor ios` reports it. iOS 18.5 or later. Android emulators get their own Lean mode in this release: four bundled Google apps kept disabled.
- 5407be5: **`tapflow migrate` runs every migration an install still needs.** It checks each one, lists what applies, asks once in a terminal and runs without asking elsewhere, and stops at the first failure with exit 1. Today that is `data-dir`, when the install has a `.tapflow-data/` with data in it, and `net-filter`, when the iOS network filter is installed but out of date or not filtering. A Mac that never installed the filter is left alone. `tapflow migrate data-dir` and `tapflow migrate net-filter` work as before.

  **Builds still install after their data directory moves** ([#836](https://github.com/jo-duchan/tapflow/issues/836)). The relay stored each build's full path, so after `tapflow migrate data-dir` every build uploaded before it failed to install with "cannot read this build file", and expired ones were removed from the list while their files stayed on disk. The relay now finds the file in its current `uploads/builds/` first and falls back to the stored path.

  `tapflow migrate data-dir` refuses while something is listening on the relay's port, since a running relay would put later uploads back into `.tapflow-data/`. It also rewrites `tapflow.config.json` before the move and puts it back if the move fails, where a config it could not write used to leave the data moved and the config pointing at the old directory.

- 9f3a141: **tapflow keeps one install per machine, in `~/.tapflow`.** `tapflow init` writes the configuration there instead of the directory you happened to be standing in, and every command finds the same install: `TAPFLOW_HOME` when it is set, the current directory when it already is an install, and `~/.tapflow` otherwise. `tapflow start` and `tapflow relay start` print the install directory, the configuration file and the data directory they resolved. Existing installs keep running where they are, and nothing moves.

  `init` also writes an `AGENTS.md` — a tapflow section between `<!-- tapflow:begin -->` markers, leaving anything you wrote outside them alone — and, when the directory is tapflow's own, a `CLAUDE.md` containing `@AGENTS.md`. A coding agent opened in the install directory then answers tapflow questions from the documentation, with the configuration and `tapflow doctor` in reach. Running `init` again keeps the configuration and refreshes only that section.

  Every CLI command used to leave a `jwt-secret` file in whatever directory it ran in, including `tapflow --version`: the relay created it when its configuration module loaded, and the CLI loads every command at startup. The relay creates it when it starts now.

### Patch Changes

- 0a29931: The App Center remembers which releases you opened or closed, per app and per browser. A release you never touched follows the default, where the newest is open, so a version uploaded since your last visit arrives open, and one you collapsed stays collapsed.

  With a status filter on, changing a build to a status the filter hides no longer drops focus to the top of the page. Focus moves to the next build in the release, or the previous one, or the neighbouring release's header, and that control says why the build disappeared. After a retry the first release is announced in its actual state from the start, instead of collapsed and then expanded. Release headers are headings, so a screen reader can move between releases. Scheduling and cancelling a deletion now say so. Every control on a build row names the build it acts on, and the deletion icons show what they do on keyboard focus as well as on hover.

- 75660db: Switching apps in the App Center no longer flashes "No builds yet" on the way. The page cleared the list the moment you clicked, before it had asked the server anything, so for one frame an app nobody had fetched yet looked like an app with nothing in it — and what you saw on a single click was the list, then that message, then "Loading…", then the new list.

  The list you were looking at now stays on screen until the new one arrives, with the release you had open still open.

  Two things the same page got wrong for the same reason are fixed with it. A slow answer for one app could paint its builds under a different app you had since selected. And a failed request was shown as "No builds yet", so a relay you could not reach and an app with no builds looked identical — including when the relay answered with an error rather than not answering at all, which the page had no way to tell apart. A failure now says so, and offers to try again.

- ad39cd2: The comment panel beside a QA session says so when its comments cannot be loaded, instead of showing "No comments yet". It reads through the same query cache as the rest of the dashboard.
- eb6fb90: The dashboard reads every server list through one query cache. When a list cannot be loaded, it now says so and offers a retry. Before, Tokens and Team settings took a failed response for their rows and broke, and recordings showed a failure as "No recordings yet". Saving the workspace name or logo updates the sidebar without a reload, and signing out clears what was cached, so the next person to sign in never sees the last one's data. An invite or password-reset link with no token shows as expired at once, not after a blank screen.
- 2a96beb: When the App Center's build list is replaced — by its failure state, by its empty state, or by the list again after a retry — focus moves to the first control in what replaced it, or to the search box when there is none, instead of falling to the top of the page. It moves only when replacing the view is what removed it. Wherever focus lands says what happened. A failed search fetched again in the background keeps its failure on screen with "Trying…" until the answer arrives, and "Trying…" keeps focus while it runs. Closing a build's "Schedule deletion" dialog returns focus to the button that opened it, and each release header says whether it is open.
- 6b71a1d: Form fields no longer report an error when you leave them without typing. Every form in the dashboard validated on blur regardless of whether anything had been entered, so leaving a field you had not touched showed `Enter a valid email` or `Password must be at least 8 characters` before you had done anything. Opening a dialog was enough on its own: it focuses its first control, so the next pointer move anywhere else triggered the message.

  In a dialog it also cost the first click on Close. The message enters the layout, everything below it moves, and a `click` needs its press and release on the same element, so the press that dismissed the dialog landed on nothing and it took a second one.

  Validation now runs when the form is submitted, and from then on corrects as you type. A message also names its field now, and the field points back at it, so it is read out with the field rather than left on screen for someone who cannot see it. Eight fields used to report the validation library's own developer text — "Too small: expected string to have >=8 characters" — and now say what they mean. This covers sign-in, first-run setup, the invitation and password-reset pages, and the team, token and settings forms, and the App Center's add-app dialog gained the announcement the others have.

- 96bd914: The dashboard is built with the React Compiler. It memoises the work React would otherwise repeat on every render, without the hand-written `useCallback` and `useMemo` that were doing part of that job.

  The bundle grows: the first load is 3,810 B larger compressed (170,543 → 174,353), because the memoisation the compiler adds is code. No behaviour change is intended — the compiler only memoises, and leaves alone any function it cannot prove — and the test run is compiled the same way the build is, so the suite exercises what ships.

- cc4676d: The setup page no longer shows its form to a browser that cannot create the first account. Only the relay host may create it, so opening a new relay from another machine showed the form and refused it only after the email and both passwords had been typed in. Such a browser now sees the instruction instead: run `tapflow admin init` on the relay host, or, for the Docker image, set `TAPFLOW_ADMIN_EMAIL` and `TAPFLOW_ADMIN_PASSWORD`. `GET /api/v1/auth/status` reports this as `canInitialize`, decided by the same check `POST /api/v1/auth/init` enforces, so the two cannot disagree; the refusal on submit stays as it was.
- adc07d2: <!-- changelog: internal — no behaviour changes; the one timing difference the refactor could have introduced was kept identical on purpose (see below) -->

  Neither device viewer compiled under the React Compiler. Both do now, and the two halves of the
  reason were in different places.

  `AndroidViewer` mirrored the current rotation into refs so `composeFrame` could read it without
  being rebuilt — a Rules of React violation rather than a style choice, because the closure was
  handed to `useClientRecording` and _then_ the turn it reads was written into a ref the hook already
  held. The recorder now takes a `setComposeFrame` setter and calls whichever composer was registered
  last, so the turn is an ordinary dependency again. Registration is a layout effect because
  `requestAnimationFrame` fires before paint, which is the timing the mirrors had. `IOSViewer` takes
  the same setter, but its composer reads what it needs live on every draw, so it registers once.

  The unmount cleanup that puts a rotated device back upright keeps its whole body in a ref, so its
  dependency list is honestly empty — the `react-hooks/exhaustive-deps` suppression it carried was
  enough on its own to keep the React Compiler out of the entire file.

- Updated dependencies [2700746]
  - @tapflowio/agent-core@0.24.0
  - @tapflowio/protocol@0.24.0

## 0.23.0

### Minor Changes

- e63e410: Foldable devices. Taps now land where you press them on a device whose display is rotated — the emulator's gRPC input takes coordinates in the display's natural orientation, and the viewer normalises against the rotated picture it is showing, so the two axes were swapped on every unfolded foldable. Folded, they also land in the right place: the emulator scales injected touch pixels by its own display size, which stays at the unfolded panel's, so scaling by the panel the guest reports sent every tap 1.92x too far across. A toolbar control folds and unfolds the device, keeping the orientation you were in, and the device frame follows the screen when it changes. A session starts unfolded and upright rather than inheriting whatever the last one left. Screenshots and recordings save the picture on screen rather than the frame behind it — the emulator captures a foldable's panel in its own fixed orientation, so an unfolded device was portrait on screen and landscape in the file, with the cursor overlay a quarter turn from the finger. `PosturableAgent` (`agent-core`) and the `input:posture` / `device:postures` messages carry it, with posture ids and labels owned by the platform so a device that folds differently needs no change outside its own agent.
- 7877bc9: Tunnel traffic no longer counts as local. The relay opens a loopback-only tunnel port (`TAPFLOW_TUNNEL_PORT`) where every connection must authenticate, and `tapflow start` and `tapflow relay start` open it on 4001 whenever a tunnel is configured (4002 when the relay itself runs on 4001). The CLI points the rathole client at it, warns when `tailscale serve` forwards to the relay port or `tailscaled` runs in userspace-networking mode, and stops rathole clients left behind by an exited tapflow process.

### Patch Changes

- 9d4cfd5: Use the configured public URL for member password-reset links instead of request headers, and warn when the configured URL uses HTTP.
- Updated dependencies [e63e410]
  - @tapflowio/protocol@0.23.0
  - @tapflowio/agent-core@0.23.0

## 0.22.0

### Patch Changes

- e2123d5: **The Mac Resources charts follow the clock now** ([#751](https://github.com/jo-duchan/tapflow/issues/751)). They were fetched once, when the page opened, and the window ended at that moment for as long as the page stayed open — so a monitoring screen showed nothing newer than when you arrived, and the space between the last time label and the right edge read as an axis skewed to one side. The window's edge now advances at a pace set by the range, labels enter on the right and fade out on the left, and the history is re-fetched on a cadence that matches what the relay stores: every minute on 1h and 6h, every five minutes on 24h, every fifteen on 7d. The charts stop advancing and refreshing while the tab is hidden, a history younger than its interval is not re-fetched on return, and a refresh that fails keeps the chart as it was instead of emptying it.

  **The line reaches the present.** The relay stores one averaged sample a minute, so the newest stored point is up to a minute old. The Mac's latest report, sent every five seconds and already part of the dashboard's Mac list, ends each line in a dot, and is never stored. Hovering the dot, or pressing End on the chart, reads its value at the current time. It is dropped within ten seconds of turning 30 seconds old, the same bound within which the QA Session cards call a Mac stale.

  **Time labels sit on local round times** ([#749](https://github.com/jo-duchan/tapflow/issues/749)). They were aligned in UTC, which is only round where the offset is a whole number of hours: in a 45-minute zone the 1h axis read 07:45, 07:55, and west of Greenwich a 7d label named the day before the midnight it marked. Across a daylight-saving change one gap is now 23 or 25 hours wide, because that day is 23 or 25 hours long.

- a12ff53: **The invite link the dashboard copies is the one the invitation email carries** ([#788](https://github.com/jo-duchan/tapflow/issues/788)). The email was built from the relay's configured address, while the dialog rebuilt the link from whatever address your browser was on — so on the Vite dev server it copied `localhost:3001`, and an admin working on the relay Mac copied `localhost:4000`. The dialog now shows the relay's link. The same applies to "Copy link to comment" and to the relay address in the agent command under Settings → Tokens: with `TAPFLOW_RELAY_URL` (or `relay.url`) set, all three use it. With nothing set they keep your browser's address, except that a browser on `localhost` gets the relay's LAN address, which the agent command already did. The invite response gains an `inviteUrl` field, `null` when the relay has no address a teammate can open.

  **A tunnel's address is the one it actually got** ([#794](https://github.com/jo-duchan/tapflow/issues/794)). Choosing Tailscale in `tapflow init` leaves `publicUrl` empty and `tapflow start` detects the MagicDNS name, but only the startup banner ever used it — invitations still pointed at `localhost:4000`. The tunnel now starts before the relay and hands over what it got, so invitations, dashboard links and the CORS allowlist use the detected address, and a tunnel that fails to start no longer leaves its configured address in any of them. A tunnel address is for teammates' browsers: the agent command uses `relay.url`, never the tunnel, so an agent on the relay's own network does not stream through it. If the port is already taken, the command now stops before touching the tunnel, rather than restarting a running instance's rathole server on its way to failing.

  **Running the relay image without `TAPFLOW_RELAY_URL` is said out loud.** The relay logs a warning at startup when it runs in a container with no address a teammate can open, since invitations then point at `localhost`. Inside a container it also stops offering its bridge address (such as `172.17.0.2`) as the LAN address for the agent command.

  **The invite dialog no longer claims a copy that did not happen.** It said "copied" even when the browser refused, and on a plain-HTTP page, which has no clipboard API, it reported the invitation itself as failed. The invite link, a new token and the agent command now sit in read-only fields that take focus, so on such a page they can be selected and copied by keyboard, and the invite dialog states its outcome to screen readers, which cannot hear a toast behind an open dialog. "Copy & close" on a new token no longer does nothing on a plain-HTTP page.

  - @tapflowio/protocol@0.22.0
  - @tapflowio/agent-core@0.22.0

## 0.21.0

### Minor Changes

- **The relay has a documented Docker deployment.** The image has been published since 0.20.0, and until now nothing said so — no page in the guide mentioned Docker, so the only way to find it was to guess the name. `docs/guide/self-hosting.md` now carries a Compose file, the settings a container needs that a local install does not, and the reasons behind both.

  **The image is the relay, not tapflow.** It serves the dashboard and brokers traffic. The agents that drive simulators and emulators are macOS-native and stay on your Macs, connecting outbound to the container with an `agent`-scope token. A container alone streams nothing.

  **Run it on the same Mac or a box on your own network — not on a cloud VM.** Every video and audio frame between an agent and a browser passes through the relay, so a relay outside your network sends app screen data out with it, and the detour costs more latency than a 30fps budget can absorb.

  Three things a container needs that a local install does not, each of which fails in a way that does not name its cause:

  - **The data volume is required, not a convenience.** The relay writes a per-install secret to `<dataDir>/jwt-secret` and reuses it. Without the volume that file lives in the container's writable layer, which `docker restart` keeps but anything that _recreates_ the container destroys — an image update, `docker compose down && up`, `docker rm`. A new secret logs out every user and drops every agent at once.
  - **`TAPFLOW_RELAY_URL` decides what invite links say.** The relay never reads its address from the `Host` header, because a forged one would turn an invite into a phishing link. Unset, invites point at `localhost:4000` — the recipient's own machine.
  - **`TAPFLOW_ADMIN_EMAIL` and `TAPFLOW_ADMIN_PASSWORD` create the first account.** The interactive setup a local install offers has no terminal to run in here.

  The build also gained the toolchain its own fallback assumed. `better-sqlite3` is fetched as a prebuilt binary and compiles from source when that fetch fails — except the builder had no compiler, so the fallback could never run and a failed _download_ surfaced as a missing Python. Forcing the source path through CI measured the fallback at 82s on amd64 and 90s on arm64, against about 35s when the prebuilt binary arrives.

  Every published image is booted in CI on both architectures before the manifest is pushed: the dashboard is fetched over HTTP, the auth endpoint is asked for its state, a WebSocket is opened, and the container is destroyed and recreated to prove the JWT secret survived on the volume.

  **Installing a build into it works, which it did not when this was written.** The relay used to hand the agent its own filesystem path, so a container — whose paths mean nothing on the Mac running the agent — could stream a device and never install anything onto it. That is fixed in this same release, and it is why the documentation ships now rather than earlier: a documented deployment that cannot do the thing tapflow is for would have been worse than no documentation at all.

### Patch Changes

- da074d3: Show a consistent unsupported-streaming status for Android and iOS viewers.
- 15e98fc: Pressing the upper half of an iPhone's Volume Up pressed the **Action** button instead. The tooltip said Action and the press followed it, so a tester reaching for volume changed a setting they never opened.

  A button's catchment was a fixed radius around its _centre_, and the first button in range won rather than the nearest — so on an iPhone 15 Pro, where the Action button sits close above a much taller Volume Up, Action's circle covered Volume Up's own pixels and claimed them because the agent happens to list it first. Catchment is now measured to each button's rectangle, the nearest one wins, and a press inside a button can no longer lose to a neighbour. Targets are as generous as before: the same margin now surrounds the button instead of radiating from its middle.

- bd7a9f5: Serve the dashboard compressed on plain-HTTP deployments. Browsers only offer Brotli on a secure origin, so over `http://<lan-box>:4000` the relay had only `.br` siblings on disk and sent every asset uncompressed — measured on the largest bundle, 300K where gzip is 92K. The build now emits `.gz` beside `.br` and `serveStatic` picks whichever the client will take, preferring Brotli when both are offered and honouring an explicit `q=0` over a permissive `*`. Assets under `/assets/` are marked `immutable`, `index.html` `no-cache`, and `Vary: Accept-Encoding` is always set so a shared cache cannot cross-serve (#260, #737).
- 7d8eb4e: **Installing a build works when the relay is not on the same machine as the agent.** It never did. The relay sent the agent its own filesystem path and the agent opened it, which is only true when the two share a disk — so on the topology the guide recommends, a relay on a LAN box with agents on Macs, every install failed. A relay in a container failed the same way for the same reason.

  **And it failed by blaming the build.** `unzip` said `cannot find or open`, the agent threw that away, and what reached the browser was "check this is a simulator .app.zip". The archive was fine every time. The tool's own words are in the message now, and a download that fails is reported as a download failing — the three causes a person acts on differently (a bad archive, a relay that cannot be reached, a transfer cut short) had been collapsed into the one sentence that was wrong for all of them.

  The relay now mints a single-use credential where it has already checked who owns the session, and serves that one build against it. Nothing is added to any token's permissions: an agent still cannot ask for a build it was not told to install, and `tapflow start` — whose agent runs with no token at all — keeps working, which a permissions-based approach would have broken. The agent builds the address from the relay URL it is already connected to rather than from anything the relay claims about itself, because that is the one address known to be reachable.

  A truncated transfer is caught against a size that travels with the instruction rather than against `Content-Length`, which a proxy is free to drop — a check that reads an absent header passes while looking at nothing, and hands on a half a file to be reported as a damaged one. Downloads have a stall timeout, so a half-open socket fails instead of hanging forever and leaving a temp copy of the build behind; the Android install path gained the cleanup it never had. An agent too old to fetch builds is unaffected and installs exactly as before, and the relay says so once in its log rather than guessing whether that agent is somewhere else — it cannot tell, and a check that is wrong in both directions is worse than none.

  `@tapflowio/agent-core` gains `downloadBuild`, and `@tapflowio/protocol`'s `app:install` gains `buildTicket`, `buildName` and `buildBytes` — additive, so an agent that predates them keeps working on the field it already reads. Both are named here rather than left to ride the version bump because a third-party platform built on `AgentRegistry.register()` reads those changelogs, and this is the API it would use to support installs from a relay it does not share a disk with.

- Updated dependencies [7d8eb4e]
  - @tapflowio/agent-core@0.21.0
  - @tapflowio/protocol@0.21.0

## 0.20.1

### Patch Changes

- 3d2aade: **A Docker install can now create its first account.** Until now it could not, at all. The bootstrap endpoint `POST /api/v1/auth/init` only answers a local client — that check is what stops a stranger claiming a public instance between first boot and the owner setting a password — and a container is always behind its bridge gateway, so the call answered 403 from the host's own browser and from the LAN alike. The error text points at `tapflow admin init`, but the image is relay-only by design and carries no CLI to run it. `docker compose up` therefore ended at a login screen nobody could get past.

  Set `TAPFLOW_ADMIN_EMAIL` and `TAPFLOW_ADMIN_PASSWORD` and the relay creates that first Admin while it boots, before it serves anything. They can go in `<dataDir>/.env` instead of the compose file, which keeps the password out of your shell history and inside the volume you already mount — but **`chmod 600` it yourself**. `tapflow init` creates that file 0600 and the relay-only image has no CLI, so a container operator writes it under their own umask; the relay now warns at boot when it is readable by others.

  It runs on every boot and does nothing when an owner already exists — your account is never replaced and nothing is logged, so a long-running relay does not collect a line per restart. **A password under 8 characters, or one variable without the other, stops the relay starting.** That only happens when an admin was asked for and there is none: an install that already has an owner returns before those checks, so a typo cannot strand a relay that is already serving. Serving anyway would leave the install ownerless and claimable by anything that can reach loopback, for as long as nobody notices — and an ownerless relay is not a working service to begin with. The password is never written to the log on any path, and is removed from the environment once used.

  Nothing changes for an install that does not set them, including the 403 above, which is still the right answer for a browser reaching a relay it has not been given.

  **Deploying tapflow with Docker is not documented yet** ([#352](https://github.com/jo-duchan/tapflow/issues/352)): there is no Compose file in the repository and no deployment guide, so this removes the wall that stood at the end of that path rather than opening the path. It is released as a fix for that reason.

- 07d4b40: Backfills: #739

  tapflow no longer pins any transitive dependency. The `pnpm.overrides` block is empty.

  Nothing you install changes: every package the block named already resolves at or above its security floor without it, verified by resolving the workspace both ways and comparing — `hono` 4.13.0, `axios` 1.18.1, `undici` 7.29.0, `body-parser` 2.3.0, `protobufjs` 7.6.5, `fast-uri` 3.1.7, `qs` 6.16.0, identical either way.

  It is recorded because three of the eight entries had gone stale in a way that mattered. Each pinned `fast-uri` up to a floor its advisories have since moved past — 2.4.4 where 2.4.5 is required, 3.1.5 where 3.1.6 is, 4.1.2 where 4.1.3 is — so had any of them ever taken effect it would have landed on a version that was still affected, while reading, to anyone scanning the block, as though the matter were handled. A fourth named a line with no patched version anywhere, which no override can rescue.

- da07ac4: The record button keeps keyboard focus while a recording is processed and saved, and announces both outcomes to assistive technology. It used `disabled` for those states, which took the focused button out of the tab order the moment "Stop recording" was activated, so focus fell to the page body and the name that changed to say what happened was read to nobody. It now stays focusable, refuses a click on its own while busy, and carries the outcome in a live region beside it.
- ea2b5cc: **The resource charts no longer reserve space for time that has not happened.** The window's right edge was rounded up to the next round tick so the tick labels would stay on clean times, which left up to a full step of axis that no sample can ever reach — an hour of empty chart on the 6h range, and 63 pixels of 504 on 7d. Empty because it is in the future, which reads as a gap in the data rather than as the edge of the window. The window now ends at the moment of the reading and the ticks are counted down from the last round step at or before it, so the labels stay round and the newest sample sits at the right edge. The same strip existed at both ends for a second reason — the plot was padded 16px inside the gridlines that frame it — so the window's own edges are now the grid's edges and the chart is filled from one side to the other.

  **The device viewer no longer draws a box around itself while you type.** Clicking the phone put the browser's focus on the whole viewer, and a focus has to be shown — so a ring appeared around everything at once, the phone and the buttons and the status card, and it came back mid-sentence on the keystrokes you were sending to the device. The viewer no longer takes focus at all. Nothing depended on it: tapflow starts forwarding your keys when you click the screen, not when the browser focuses something, so typing at the phone works exactly as before. The one place that focus was doing real work is kept — restart a device and you are put back on the restart button when it comes back, instead of at the top of the page.

- 916b02a: Add a stable page-level heading to Mac Resources, expose the selected Mac and its online/offline state to assistive technology via aria-current, and announce file-attachment validation errors tied to the attach button.
  - @tapflowio/protocol@0.20.1
  - @tapflowio/agent-core@0.20.1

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

- 2bac3f4: Add a restart control to the device toolbar

  The network control can report `not-armed`, whose remedy the protocol states as "reboot the device" —
  and there was no way to reboot a device from the session screen. `input:error`'s `not-booted` has the
  same shape. The only route was back to the device list, which loses the session.

  The control sits last in the Device group and asks before it fires, since the state a tester has built
  up on the device does not come back. It restarts only: wiping stays on the selector screen.

  `device:boot` on a running device does nothing on its own — the non-erase path issues a boot the
  simulator ignores — so a restart is a `device:shutdown` followed by a `device:boot`. Both already
  existed on the wire, so no agent, relay or protocol change was needed.

### Patch Changes

- 6d20bba: Advertise the first teammate-ready DNS host from an imported TLS certificate in relay startup output, preferring a concrete SAN over `localhost`. DNS SANs take precedence over the legacy subject CN; certificates with unusable DNS SANs keep the safe `localhost` fallback and now explain it with a warning.
- 9d0df7d: Make network-state request coalescing deterministic in tests and prevent a delayed trailing timer from sending a duplicate request after a new window begins.

  <!-- changelog: internal — relay scheduling and test determinism, nothing a user can observe -->

- 04c7090: **Take the device off the network from the browser.** The control that #607 asked for is on screen.

  A button in the simulator toolbar puts an Android emulator into airplane mode and takes it back out, so the offline banner, the failed retry and the stale cached screen can be seen without touching a terminal. It appears only for an agent that says it can do this, which is why the iOS half needed no dashboard change when it landed alongside this one.

  It has four positions rather than two, and that is deliberate. A device nobody has heard from yet and one whose report never came are drawn differently from each other and from both on and off — because saying "on the network" about a device nobody has heard from is exactly the mistake this feature exists to catch. Neither is disabled: clicking is what asks the device, so a session with no report has a way out rather than a dead end.

  A device whose network tapflow can no longer change still shows where it is. That is a separate thing from not knowing, and the button says which of the two it is.

  The toggle never moves on the click. It moves when the device answers, so what is on screen is where the device is rather than where someone asked it to go.

- 5e2fcc5: Split the network-control reason set so each member carries a remedy, and confirm that a simulator's rule is actually being enforced before reporting it offline.

  `unsupported-device` now means only what it says — the write was accepted, the read-back succeeded, and the device had not moved. Every other Android failure is `state-unconfirmed`, which a retry may fix. Two iOS members are new: `filter-unavailable` for a Mac that cannot take devices offline, and `enforcement-lost` for enforcement that stopped underneath a device that was already offline.

  On iOS the rule is now confirmed over XPC before the other layers are applied, and a request that cannot be confirmed is refused rather than half-applied — applying the app-facing layers alone tells an app it is offline while its requests keep succeeding. Enforcement is watched while any device is offline, so an outage that used to pass silently is reported instead of leaving a tester signing off on requests that succeeded.

  The dashboard says what to do per reason, stops offering a retry where a retry cannot help, and interrupts rather than re-colouring when a finished check has been invalidated.

- 7152b21: Stop the network control describing a device that is rebooting, and settle what the toolbar's groups mean.

  A device that restarts keeps its session, and the control only forgot what it knew when the _session_ changed — so for the 30–60 seconds an emulator takes to come back, the toolbar showed the position from before it. Worse than merely stale: the agent's boot path turns airplane mode off and reports the device online, so an amber "offline" sat over a device being reset to the opposite, and nothing ever replaced it. The control now forgets the moment the device stops being ready, and starts waiting for the report again.

  The toolbar's buttons were grouped by a criterion nobody had written down. They are now grouped by what the tester is doing to the device — **move around the app → leave the device in a condition → take the state out of the session → change what the device is sitting in** — and the rule, with its worked examples, is in `packages/dashboard/AGENTS.md`. A new button has an answer before anyone argues: GPS goes in Environment, Shake in Device.

  Where a button sits is now decided in one place. Android's toolbar was ordered by the _agent_, because its buttons arrive as a capability list and the dashboard rendered that array in array order — so reordering that list moved buttons in the browser, and nothing on either side would have said so. The dashboard names its own order now and looks each button up. A button the agent adds and no group claims does not render — deliberately, so that where it belongs is a decision rather than an accident, and a check fails if one is left unclaimed.

  Also recorded rather than changed: `NetworkControlCapability` is an in-process API. `mcp-server` and `flow-runner` hold a relay client and address devices by session over the wire, so the network tool they would expose goes through `network:set`, which already names its session and answers with a correlated report. Two issues had been filed asking this interface to take a session id and report on the wire, on the premise that MCP calls it.

- 1823117: The dashboard's icon set moved to lucide-react 1.x, from 0.577.

  Housekeeping ahead of the network control for #607, which will use `radio-off` — an icon added in lucide v1.6.0. Not a necessity: 0.577 already carries `wifi-off`, `plane`, `signal` and `antenna`, and the slash could have been drawn by hand. It is a preference for the glyph that says "no radio at all", which is what airplane mode does, and doing the bump now keeps it out of the diff that adds the control.

  Nothing you interact with changes. Forty-nine of the fifty icons in use are drawn from identical data; the fiftieth is the book on the sidebar's Docs link, and it has been redrawn — same book, rounder corners. All the JS the dashboard ships grows by 30 bytes.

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

### Patch Changes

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

- edfc65d: fix(dashboard): tell the tester when an input never reached the device

  The relay forwarded `input:done` / `input:error` to the browser and the dashboard dropped both. They
  were declared in `lib/types.ts` and had no handler anywhere, so the only consumer of a failed input
  was `mcp-server` — the experimental path. Manual testing, which is tapflow's primary use, heard
  nothing.

  That mattered more after #484/#488/#490. Before those, an agent reported a dropped input as success;
  now it reports the truth with a machine-readable `reason`, and the truth was being discarded before it
  reached a human. Concretely, a session whose input channel has permanently failed (a helper binary
  that is missing or built for the wrong architecture) showed a stream that kept updating, taps that did
  nothing, and no indication anywhere.

  A failed input now raises a toast whose copy is chosen by `reason`, so the tester is told what to do
  rather than just that something failed — reconnect, start the device, report a bug, or that the input
  has no equivalent on this device. `not-booted` gets its own wording because the protocol prescribes a
  different action for it than for `channel-unavailable`. The wire `message` rides along as the
  description, which is where its detail (`unknown key code: KeyFoo`) is useful; it is not used as the
  headline, because it is free prose each agent owns and cannot be localised.

  Two reasons are deliberately shown nowhere: `channel-starting` (the input channel is up ~200ms later)
  and `no-gesture` (the gesture is gone; a fresh one works). Reporting an error for something already
  fixed by the time it is read is noise.

  There is **no session-level "input unavailable" state**, which was the first design and was discarded
  after review. Per-input acks cannot support one: no message carries evidence that input is working
  again — a replaced helper announces nothing, and an agent restart is not the same as a healthy channel —
  the acks are not ordered (a dispatch is awaited before its ack while a refusal is not), and an ack does
  not say which channel answered, so on Android, where buttons always take the adb path, a working Home
  button would have erased a warning about a dead touch channel. The toast's own lifetime carries it instead:
  repeats reuse one id, so it stays up while inputs keep failing and fades when they stop.

  Nothing is shown while the agent is away, either: the relay answers every terminal input itself in that
  state, and the viewer already says the session is being held open and waiting.

  Dashboard-only change, released as part of `@tapflowio/relay` because that is the package the built
  dashboard ships inside.

- 252262b: Split stable dashboard vendor dependencies into smaller chunks to reduce maximum bundle size and improve cache reuse across releases.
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

- 96b8ce8: fix(relay): carry a reason on `input:error`, and stop blaming an agent for a session it never had

  The relay answers a terminal input it cannot dispatch — `input:touch:end`, `input:pinch:end`,
  `input:key`, `input:button` — so an MCP or browser caller fails immediately instead of waiting out its
  own timeout, which its fallback would report as success. That reply carried no `reason`, making the
  relay the last producer of `input:error` without one, and the one whose answer was least in doubt: an
  agent infers a reason from its own state, while the relay is looking straight at the socket.

  It now sends `reason: 'channel-unavailable'`. Two things change visibly: `mcp-server` puts the reason in
  the error it raises, and the dashboard's guidance for this reason is reworded (below). What does _not_
  change is the dashboard's branching — its unknown-reason rule already resolved to this same reason, and
  while the agent is away it suppresses the notice entirely. So the field itself buys something narrower
  and more durable: **absence now means an agent older than it and nothing else**, which is what makes it
  possible to require the field later.

  The prose was also wrong for half the cases it covered. Two situations reach that reply: the session
  is held with a socket that is no longer open, or there is no such session — evicted after the reconnect
  grace expired, or never valid. Only the first is the agent's fault; in the second the agent can be
  perfectly healthy, and `agent offline` sent the reader after the wrong problem. It now says
  `Session not found` there, the same two strings `device:boot` already used for the same pair.

  Both keep `channel-unavailable` rather than splitting into two wire reasons. The set is derived from
  what a consumer must do differently, and a reconnect or a re-join answers both — the machine field was
  right for both cases while the prose was wrong for one, which is exactly why consumers should branch on
  `reason` and display `message`.

  One consequence of that collapse had to be followed through: the dashboard's copy for this reason told
  the reader to check the agent on the Mac, which is a wild goose chase for a session the relay simply no
  longer has. It now says to rejoin the session and leaves the specific cause to the message shown beside
  it.

  No protocol change: `reason` has been optional on this message since it was introduced, so this is
  additive. Absence of the field now means an agent older than it, and nothing else.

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

- 76a00e7: Stop telling a viewer a device is ready when nothing is streaming.

  The relay replays `device:ready` when a browser joins, so a tab that lost its socket mid-session gets a picture back without waiting for another boot. The condition for that replay was `deviceStatus === 'booted'` — and `deviceStatus` starts life as the agent's `simctl list` snapshot at registration. Since the relay opens a session for every device an agent reports, a simulator somebody left running had a session marked booted before the agent had done anything with it. Joining that session produced a `device:ready` with no stream behind it.

  The replay now keys off whether this session announced a stream and has not since taken it back, tracked separately from the device's own state. `deviceStatus` is unchanged and still answers "is this device up" for the device list and the REST guards — the two questions were sharing one field.

  The flag is cleared on three events: `device:shutdown-done`, `device:booting`, and the stream socket closing.

  `device:booting` already cleared the cached chrome for the same reason — a browser joining mid-boot should not be promised a stream that is being torn down. The stream socket matters because the agent does not always get to report the end: `handleDeviceShutdown` tears the streamer down before running `simctl shutdown`, and if that throws, no `device:shutdown-done` is ever sent.

- bd9eb37: Fix Full reset erasing devices nobody asked to erase, and failing on the ones people did.

  Two defects that were only safe together. `resetMode` lived in a `useState` that nothing reset: leaving a session with `← All Macs` is a conditional re-render, not an unmount, so an armed toggle survived it and the _next_ device the tester picked was erased too. Separately, `IOSAgent` called `simctl erase` without checking device state, and `erase` refuses a device that is not shut down — so an explicit Full reset on a device that was already running died with `Boot failed: Command failed: xcrun simctl erase <udid>`.

  The second was containing the first: the unwanted erase usually targeted a booted device, so it threw and destroyed nothing. Fixing only the agent would have turned that loud failure into silent data loss, so both move together.

  - **dashboard**: Full reset is now a one-shot intent — arming it applies to the next device you pick and then disarms itself. Asking twice means turning it on twice. The mode the viewer was launched with is held separately from the toggle, so disarming does not disturb the running session.
  - **dashboard**: only the first `device:boot` of a viewer mount carries the reset. `session:joined` arrives again on every socket reconnect, so a Wi-Fi blip or a sleeping laptop would otherwise re-erase the device the tester is looking at, with no click involved.
  - **dashboard**: the toggle is not offered on Android, where nothing acts on it (#447). It used to stay visibly on having done nothing; self-disarming would have made that read as "done".
  - **ios-agent**: shut a running device down before erasing it. Any state other than `Shutdown` gets the shutdown — `Booting` and `Shutting Down` refuse an erase exactly as `Booted` does, and re-picking a device while its shutdown is still draining lands there. The request is never silently skipped.
  - **ios-agent**: if the erase itself fails, boot the device back up before reporting the error — but only when the device really was running and no newer boot has overtaken this one. The shutdown was ours to undo; a device that was already stopping, or one the tester has since asked to stop, is not.

- bd6e64f: Keep a session alive across an agent restart — the relay half (#426).

  Restarting a device agent ended every session it held: the browser was told `session:terminated` and sent back to the Mac list, losing its navigation for something that should have been invisible. The relay now recognises the restart for what it is on the wire — a second socket registering the same devices under the same identity — and re-points the session at it, keeping the id and telling the viewer with `session:rebound`, which the viewer answers with a fresh `device:boot`.

  Only devices the restarted agent still reports are kept. One that is gone gets the old treatment: its session ends and its viewer is told why.

  `SessionManager.rebind()` owns the whole move, rather than the call site doing it inline:

  - **The index order is load-bearing.** The session's id has to leave the old socket's set _before_ `agentSocket` is reassigned. Following the idiom in `remove()` — dereferencing the index through `session.agentSocket` — deletes it from the new set and leaves the old one holding it, so the old socket's close, which the relay itself triggers, evicts the session that was just re-pointed.
  - **Agent-derived fields now have one writer.** `create()` and `rebind()` both take them from a single function, so a field added to a session cannot land on one path only — and `rebind` is the path that would be missed.
  - Capabilities are refreshed, because an upgrade is the usual reason to restart an agent and `session:joined` is only sent once. The device's reported status is refreshed too: left stale, a device that came back down still reads `booted` to the REST guards.
  - `readySent` goes false. Carried across, a browser joining just after the restart would be replayed a `device:ready` for a stream that died with the old process.
  - The old socket's resource entry is dropped. `evictAgentSocket` normally does this, but it returns early when the socket has no sessions left — exactly the case where all of them were rebound — so the map would otherwise keep a dead socket per restart.

  Two things that used to be handled by the eviction the rebind now skips: in-flight screenshot and UI-tree requests are rejected outright instead of waiting out their timeout, and a device that gets a new session is left out of `create()` so the same simulator cannot end up behind two of them. `agent:registered` pairs devices with sessions by id rather than by position, which stops holding the moment some devices are rebound and others are new.

  A device named twice in one register payload now gets one session rather than two, one of which the agent was never told about — the same orphan the rebind prevents, arriving by a different door.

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

- Updated dependencies [2aebd34]
- Updated dependencies [f4235e5]
- Updated dependencies [7637be3]
- Updated dependencies [a391b85]
- Updated dependencies [273c016]
  - @tapflowio/protocol@0.18.0
  - @tapflowio/agent-core@0.18.0

## 0.17.0

### Minor Changes

- 661356e: Share the clipboard between the dashboard and the simulator/emulator.

  **Paste** works everywhere, including plain-HTTP LAN deployments: Cmd/Ctrl+V in the viewer sends your clipboard to the device and pastes it there.

  **Copy** needs the dashboard served over HTTPS (or localhost). Cmd/Ctrl+C then brings what you copied on the device to your own clipboard in one press. On plain HTTP the copy still lands on the device and the dashboard says why it stopped there: proving the copy actually happened takes a round trip, and no clipboard API available on plain HTTP accepts a value that arrives that late. tapflow already supports LAN HTTPS, which WebCodecs hardware decoding also benefits from.

  Previously neither direction existed: text copied inside the simulator had no way out, so accounts, tokens and deep links had to be retyped by hand.

  - iOS reads and writes the device pasteboard through `simctl pbpaste`/`pbcopy`.
  - Android uses the emulator's gRPC clipboard API (the AVD images do not implement `adb shell cmd clipboard`). Devices on the scrcpy backend report the feature as unsupported instead of failing silently.
  - The agent presses the device-side chord itself and confirms the clipboard actually changed before answering, so a slow or busy device cannot hand back the previous value as if it were freshly copied. When it cannot, it says whether its marker is still on the device, so the viewer knows whether pressing the plain chord as a fallback is safe.
  - Adds the `clipboard:read` / `clipboard:write` / `clipboard:data` / `clipboard:write-done` / `clipboard:error` messages, and an agent capability list in `agent:register`. Additive on the wire: an agent that does not advertise `clipboard` is never sent these messages at all, and the viewer keeps forwarding the shortcuts as plain key input exactly as before — so **an agent running an older version keeps working, it just copies and pastes within the device only.** Update the agent to get the bridge.

- eaa78ac: MCP input tools now report what actually happened instead of always reporting success.

  `tap`, `swipe`, `press_key` and `press_button` were fire-and-forget: the tool answered `{tapped: true}` no matter what the agent did with the input. Against a session whose device is not booted the input was dropped and still reported as success — a false positive that also makes parallel test results untrustworthy.

  Agents now acknowledge a gesture's terminal message with `input:done` or `input:error`, and the tools surface that. `done` means the agent dispatched the input to a booted device; as with the existing `input:type-done`, it is not a guarantee the app reacted.

  Additive: an agent that does not send the ack is handled as before.

### Patch Changes

- @tapflowio/agent-core@0.17.0

## 0.16.0

### Patch Changes

- @tapflowio/agent-core@0.16.0

## 0.15.0

### Minor Changes

- Unify project state under a single `.tapflow/` root and harden Android build ingestion.

  - **Breaking — default data directory moved** from `.tapflow-data/` to `.tapflow/data/`, unifying all project state under one `.tapflow/` root (`data/` runtime, `flows/` committed, `artifacts/` screenshots). Existing installs keep working without action — a pinned `local.dataDir` is honored and a config-less default install keeps reading a pre-existing `.tapflow-data/`. Run `tapflow migrate data-dir` once to unify the layout (atomic rename, no data loss; repoints `local.dataDir` and updates `.gitignore`). Docker: remount your data volume at `/app/.tapflow/data`.
  - **Breaking — stricter APK ingestion.** `POST /api/v1/builds` now returns `400` for an `.apk` uploaded with `app_id` when the relay can't read the APK's package name (Android build-tools / `aapt` missing, or the archive is unreadable), instead of storing an unversioned build under that app. Install build-tools with `tapflow setup android`, or omit `app_id` to file the build separately.
  - Added `tapflow migrate data-dir`, an Android `build-tools` install in `tapflow setup android`, and an `aapt (build-tools)` check in `tapflow doctor`.
  - `tapflow flow run` writes failure screenshots to `.tapflow/artifacts/` by default, matching the `--artifacts` help text.
  - Fixed: an `.apk` with unreadable metadata is no longer merged into an unrelated app or false-promoted to platform `both`; `tapflow doctor` and the relay now share the same `aapt` search paths.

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

## 0.13.0

### Minor Changes

- Outbound webhooks for build review-status changes

  The relay now POSTs to registered URLs when a build's review status transitions to `Done` or `Rejected`, so review outcomes can flow into Slack or the next CI step. Endpoints are registered at runtime via the REST API (`/api/v1/webhooks`, `builds:write` scope) or declared in `tapflow.config.json` (`webhooks`, with signing secrets read from env vars). Deliveries carry metadata only — never app binaries — and are HMAC-SHA256 signed (`X-Tapflow-Signature`) when a secret is set. Registration blocks loopback and cloud-metadata addresses.

### Patch Changes

- @tapflowio/agent-core@0.13.0

## 0.12.0

### Minor Changes

- Accept EAS `eas build` iOS simulator artifacts (`.tar.gz` / `.tgz`) as a first-class build upload, alongside `.app.zip` and `.apk`. The archive is stored as-is (no re-zip) and extracted with `tar` at install time, so the `.app`'s executable bits and symlinks are preserved. Uploads are validated before storage — path traversal (`..`/absolute), symbolic/hard links, corrupt gzip, and gzip bombs (`TAPFLOW_MAX_UNPACKED_BYTES`, default upload cap ×4) are rejected. This removes the CI re-packaging step for Expo/EAS teams: `eas build → CI → tapflow` uploads the native `.tar.gz` directly.

### Patch Changes

- @tapflowio/agent-core@0.12.0

## 0.11.1

### Patch Changes

- @tapflowio/agent-core@0.11.1

## 0.11.0

### Patch Changes

- 3377bfe: Fix the package type entrypoint for npm consumers (#345). `exports.types` now points at the published `dist/*.d.ts` instead of `src/` — which isn't shipped in the tarball (`files` ships only `dist`/`bin`), so consumers couldn't resolve the package's types.

  The monorepo moves to **TypeScript project references** (each lib package gets `composite: true` + `references`, plus a root solution `tsconfig.json`). `typecheck`/`build` run via `tsc -b`, so workspace typecheck stays build-light (incremental, no manual dist build) while the published packages expose correct types from `dist`. No runtime or public API changes.

- Updated dependencies [3377bfe]
  - @tapflowio/agent-core@0.11.0

## 0.10.0

### Minor Changes

- Build review status is now decoupled from the storage deletion lifecycle (#258). Marking a build **Done** no longer schedules it for deletion — `status_label` is a pure review state, and purge keys off a new nullable `delete_after` timestamp instead of `completed_at`. Deletion is an explicit action via `POST /api/v1/builds/:id/schedule-deletion` (and `DELETE …/schedule-deletion` to cancel); the response and build payloads now include `delete_after`. Migration `012` adds the column and grandfathers builds already on the old `completed_at` clock (`delete_after = completed_at + TTL`) so upgrades keep reclaiming disk. The dashboard shows a deletion-countdown badge separate from the status column with explicit schedule/cancel actions.

### Patch Changes

- 9864d2d: Build-upload validation errors are now returned in English, matching the rest of the API (previously the `.app.zip` format, missing-`.app`-directory, and device-only-slice messages were Korean only). Internal code comments are unchanged.
- d1b36a9: The relay now runs a WebSocket heartbeat (ping/pong, 30s) over every socket and terminates one that misses a pong window, so dead agent/browser/stream sockets (Wi-Fi loss, sleep, cable pull) are detected promptly instead of lingering until the TCP timeout. Termination reuses the existing close cleanup, evicting stale sessions and clearing the duplicate "Stale" card.
  - @tapflowio/agent-core@0.10.0

## 0.9.2

### Patch Changes

- - Bump nodemailer to 9.0.1, resolving the `raw`-option file-access / SSRF advisory (GHSA-p6gq-j5cr-w38f).
  - Reject in-flight screenshots when an agent is evicted on re-register.
  - Dedup agent re-register by machine id to remove duplicate "Stale" cards.
  - Extract `startTlsBackgroundTasks` (cert renewal + address publish) shared by all three entry points.
- Updated dependencies
  - @tapflowio/agent-core@0.9.2

## 0.9.1

### Patch Changes

- The relay now loads `.tapflow-data/.env` before reading its config, so every secret can live in that file — not just DNS/ACME tokens. `JWT_SECRET`, the SMTP password, and the tunnel token are all picked up from `.env` now. Precedence is shell env > `.env` > config file (a shell variable still overrides the file). `TAPFLOW_DATA_DIR` is the one exception, since it decides where `.env` lives.
  - @tapflowio/agent-core@0.9.1

## 0.9.0

### Minor Changes

- LAN HTTPS — terminate TLS in-process with automatic certificates.

  - relay: in-process TLS termination with a disk-backed certificate store and automatic renewal. Two providers: `AcmeCertProvider` (Let's Encrypt via DNS-01) and `ImportCertProvider` (bring your own cert).
  - relay: pluggable `DnsProviderRegistry` for DNS-01 challenges, with `CloudflareDnsProvider` and `VercelDnsProvider` adapters. New DNS providers register without touching relay code.
  - relay: auto-publishes the detected LAN IP to the configured domain's A record and self-heals it on change, so the HTTPS hostname keeps resolving on the local network.
  - relay: DNS/ACME credentials load from a gitignored `.env` file, namespaced under `TAPFLOW_`. Requires Node >= 20.12.0.
  - cli: `tapflow init` gains a guided HTTPS setup step for the LAN path; `tapflow start` wires `--trusted-proxies` / `--cors-origins`.

  This enables WebCodecs-based low-latency streaming, which requires a secure context on the LAN.

### Patch Changes

- da68b9e: Further harden the relay for public exposure:

  - CORS is restricted to the configured origins (public URL + loopback) instead of `*`, so an `Authorization` token can't be used from an unlisted cross-origin script.
  - Cookie-authenticated state-changing requests must come from a same-origin or allowlisted origin (lightweight CSRF guard); PAT-authenticated requests are exempt.
  - Invite links are built from the configured base URL (tunnel public URL / relay URL) instead of the request `Host` header.
  - Uploads that exceed the size limit are rejected and their partial files removed (builds and comment attachments). Limits are configurable via `TAPFLOW_MAX_BUILD_BYTES` / `TAPFLOW_MAX_COMMENT_BYTES`.

- 37f1aae: The relay now logs handler exceptions (method, path, stack) instead of silently swallowing them, so 5xx failures are diagnosable. Response bodies still return only a generic message, and PATs are masked in the logs.
  - @tapflowio/agent-core@0.9.0

## 0.8.2

### Patch Changes

- 859f9e3: Harden the relay for public and proxied exposure:

  - A per-install JWT secret is generated and persisted automatically when `JWT_SECRET` is unset, replacing the shared development default.
  - Authentication endpoints apply rate limiting with exponential backoff.
  - Bootstrap (`auth/init`) is restricted to localhost — on headless servers, run `tapflow admin init` on the relay host.
  - New `TAPFLOW_TRUSTED_PROXIES` resolves the real client IP from `X-Forwarded-For` when the relay runs behind a same-host reverse proxy.
  - @tapflowio/agent-core@0.8.2

## 0.8.1

### Patch Changes

- 129b5b1: relay: bind the server dual-stack (IPv4 + IPv6). A bare `listen(port)` bound IPv6-only on some macOS/node setups, so an agent on another Mac connecting over `ws://<ipv4>:4000` timed out (TCP/HTTP reached the host, but the WebSocket handshake never hit the server). The relay now binds with `{ host: '::', ipv6Only: false }`, so LAN agents connect over IPv4 without a workaround.
- 6e4801a: Restore remote agent connections to the relay (#271). The WS auth gate added in 17b8615 closed every non-loopback connection without a cookie/PAT, so no remote agent could register — the agent then hung forever on a silent pre-registration close ("Connecting ios agent…"). Remote agents now connect again, authenticated with a token.

  **Changed — remote agents now require a token.** A relay on a different machine only accepts agents that present a PAT with the new `agent` scope (create one in Settings → Tokens, pass it via `--token` or `TAPFLOW_AGENT_TOKEN`). Agents connecting to a relay on the same machine (`localhost`) stay unauthenticated, so `tapflow start` is unchanged. See [Remote relay authentication](https://www.tapflow.dev/operate/agents#remote-relay-authentication).

  Details:

  - relay: remote connections presenting a PAT with the new `agent` scope are accepted and roled by their first message (`agent:register` / `stream:register`); the rejection close reason explains the fix and is logged. Token creation API accepts a `scope` field (`agent` scope is Admin-only; default scope unchanged).
  - dashboard: token dialog gains an API/Agent type selector; creating an agent token shows a ready-to-run `tapflow agent start --token` command.
  - agents (iOS/Android): new `token` option sends `Authorization: Bearer` on the control and stream WS; pre-registration closes now reject with the close code/reason instead of hanging; handshake timeout (10s default); reconnect failures log their cause.
  - cli: `tapflow agent start --token` flag (or `TAPFLOW_AGENT_TOKEN` env); a 1008 rejection prints token setup guidance. Local (`localhost`) agents stay unauthenticated — `tapflow start` is unchanged.

- Updated dependencies [6e4801a]
  - @tapflowio/agent-core@0.8.1

## 0.8.1-next.0

### Patch Changes

- 129b5b1: relay: bind the server dual-stack (IPv4 + IPv6). A bare `listen(port)` bound IPv6-only on some macOS/node setups, so an agent on another Mac connecting over `ws://<ipv4>:4000` timed out (TCP/HTTP reached the host, but the WebSocket handshake never hit the server). The relay now binds with `{ host: '::', ipv6Only: false }`, so LAN agents connect over IPv4 without a workaround.
  - @tapflowio/agent-core@0.8.1-next.0

## 0.8.0

### Patch Changes

- @tapflowio/agent-core@0.8.0

## 0.8.0-next.4

### Patch Changes

- @tapflowio/agent-core@0.8.0-next.4

## 0.8.0-next.3

### Patch Changes

- @tapflowio/agent-core@0.8.0-next.3

## 0.8.0-next.2

### Patch Changes

- @tapflowio/agent-core@0.8.0-next.2

## 0.8.0-next.1

### Patch Changes

- @tapflowio/agent-core@0.8.0-next.1

## 0.8.0-next.0

### Patch Changes

- @tapflowio/agent-core@0.8.0-next.0

## 0.7.0

### Minor Changes

- Low-latency render pipeline.

  - **Android host-encode**: emulators now capture over gRPC and encode H.264 on the Mac host (VideoToolbox). The gRPC backend is the default for emulators, with a 30fps cap and automatic scrcpy fallback; real devices continue to use scrcpy.
  - **Unified downscale**: per-session resolution is chosen from the viewer's connection context (native on a secure context, 1280px on LAN-HTTP, 1000px external) and is tunable via `TAPFLOW_MAX_SIZE` and the per-platform / `_LAN` / `_EXTERNAL` overrides.
  - **Relay IDR-on-rejoin**: the relay requests an IDR keyframe when a browser (re)joins a booted device, so a late joiner paints immediately.
  - **iOS**: static-frame skip, tear-free framebuffer snapshots, and keyframe-aware backpressure on the agent→relay stream.
  - **Android**: keyframe-aware backpressure and 16-aligned encode sizing to avoid macroblock padding on the WASM decoder.

  The dashboard unifies iOS/Android decoding and perf telemetry behind a single `useDecoderStream` hook (hardware WebCodecs on a secure context, WASM fallback otherwise).

### Patch Changes

- Updated dependencies
  - @tapflowio/agent-core@0.7.0

## 0.6.1

### Patch Changes

- @tapflowio/agent-core@0.6.1

## 0.6.0

### Patch Changes

- Updated dependencies
  - @tapflowio/agent-core@0.6.0

## 0.5.1

### Patch Changes

- @tapflowio/agent-core@0.5.1

## 0.5.0

### Minor Changes

- H.264 streaming pipeline with automatic codec negotiation.

  - iOS streams H.264 by default (VideoToolbox encoder), cutting bandwidth ~10× vs JPEG (~16–27 KB/frame vs ~235 KB) for noticeably lower latency. Android streaming moves to a runtime decoder layer.
  - The browser advertises its decode capability (`acceptH264`) at boot; the agent picks H.264 only when the client can decode it, otherwise falls back to JPEG — no black screens on older browsers.
  - Tiered browser decoders: HTTPS → WebCodecs, plain-HTTP LAN → WASM (tinyh264), both WebGL2-rendered.

  Backward compatible: the envelope codec/keyframe marker reuses a previously zero flag byte, so older clients read frames as JPEG and the relay forwards payloads untouched. Agents without `acceptH264` (version skew) default to JPEG. Opt out of H.264 anytime with `TAPFLOW_IOS_CODEC=jpeg`.

### Patch Changes

- Updated dependencies
  - @tapflowio/agent-core@0.5.0

## 0.4.1

### Patch Changes

- 17b8615: fix: path traversal in /uploads/ and unauthenticated WebSocket access
- Updated dependencies [17b8615]
  - @tapflowio/agent-core@0.4.1

## 0.4.0

### Minor Changes

- feat!: tapflow init redesign, Tailscale tunnel, web onboarding, and UX improvements

### Patch Changes

- Updated dependencies
  - @tapflowio/agent-core@0.4.0

## 0.3.1

### Patch Changes

- Fix mcp-server release: add publishConfig for experimental tag and public access
- Updated dependencies
  - @tapflowio/agent-core@0.3.1

## 0.3.0

### Minor Changes

- bec7ff1: Release v0.3.0

  - relay: add screenshot REST endpoint (`GET /api/v1/sessions/:id/screenshot`) for CI and AI agent use
  - relay: enforce PAT scope checks on builds endpoints; new tokens include `view` scope by default
  - relay: add `session:leave` message type — MCP clients can disconnect without ending the session
  - relay: fix `.app` bundle names with spaces in zip upload validation
  - dashboard: add deeplink URL execution from QA session toolbar
  - dashboard: add keyboard shortcuts and Kbd UI to simulator toolbar
  - dashboard: add streaming performance overlay

### Patch Changes

- Updated dependencies [bec7ff1]
  - @tapflowio/agent-core@0.3.0

## 0.2.2

### Patch Changes

- 306d859: feat: auto-delete build files 7 days after done status

  - Add `completed_at` column to builds table (migration 010)
  - Record timestamp when build status changes to Done
  - Block status changes on completed (Done) builds
  - Run TTL cleanup on server start and every 24 hours
  - @tapflowio/agent-core@0.2.2

## 0.2.1

### Patch Changes

- fix: WebSocket backpressure, Android pinch via scrcpy multi-touch, dashboard skeleton visibility
- Updated dependencies
  - @tapflowio/agent-core@0.2.1

## 0.2.0

### Minor Changes

- Add typed errors, CLI install banner, and dashboard toast feedback

  - **typed errors** (`agent-core`): `ValidationError`, `PlatformError`, `AuthError` exported from `@tapflowio/agent-core`; key runtime throw sites updated for typed `instanceof` handling (#63)
  - **CLI install banner**: `postinstall` prints success banner after global npm install (suppressed in CI / non-TTY / local workspace); `tapflow` with no args shows version banner and quick-start commands (#90)
  - **dashboard toast feedback**: sonner toasts on all key mutation flows — token create/revoke/copy, workspace/profile/password/app settings, app creation, build upload; `confirm()` replaced with `AlertDialog`; `toast.promise` for upload progress (#91)

### Patch Changes

- Updated dependencies
  - @tapflowio/agent-core@0.2.0

## 0.1.0

### Patch Changes

- f13bd85: **Breaking change**: default `dataDir` renamed from `.tapflow` to `.tapflow-data`.

  If you have an existing `.tapflow/` directory, either rename it to `.tapflow-data/` or set `dataDir: ".tapflow"` in `tapflow.config.json` to keep using the old path.

  - @tapflowio/agent-core@0.1.0

## 0.1.0-alpha.8

### Patch Changes

- @tapflowio/agent-core@0.1.0-alpha.8

## 0.1.0-alpha.7

### Patch Changes

- f13bd85: **Breaking change**: default `dataDir` renamed from `.tapflow` to `.tapflow-data`.

  If you have an existing `.tapflow/` directory, either rename it to `.tapflow-data/` or set `dataDir: ".tapflow"` in `tapflow.config.json` to keep using the old path.

  - @tapflowio/agent-core@0.1.0-alpha.7

## 0.1.0-alpha.2

### Patch Changes

- @tapflowio/agent-core@0.1.0-alpha.2
