# @tapflowio/android-agent

## 0.39.1

### Patch Changes

- @tapflowio/protocol@0.39.1
- @tapflowio/agent-core@0.39.1
- @tapflowio/audiotap-helper@0.3.26

## 0.39.0

### Minor Changes

- a7bb8f5: On Android, repeated reads of a screen that has not changed share one UiAutomation connection, so a flow step that waits polls in a few milliseconds instead of about 0.33 s. A read soon after an action, or of a screen not yet read twice the same, still connects anew and waits for the screen to go quiet. A Flow Capture recording on Android 9 no longer goes without what each touch hit when its connection got no windows. A tap whose target position cannot be read yet, on a screen just coming up, is checked again before it is sent; it could be lost. The UI tree XML no longer goes through the platform's dumper, which failed on some screens.
- d39f170: `launchApp: { restart: true }` stops a running app and starts it again, keeping its data. `tapflow flow import --from maestro` writes it for a Maestro `launchApp` without `stopApp: false`, and puts a `clearState` at the start of a fully converted flow that opens the app first, unless the source clears the data itself or its first `launchApp` says `clearState: false` or `stopApp: false`.

### Patch Changes

- 4ad13ba: The iOS and Android agents refuse a boot or a shutdown that names a device other than its session's, as the relay has since 0.38.0. This is a second check behind the relay's (GHSA-5vwh-v5pm-gjc2), and it also covers an agent connected to an older relay.
- cfbbcb5: Android: a network switch waits up to 5 seconds for the device's network to go or come back before it is answered, and airplane mode left on is turned off before the device is reported ready.
- Updated dependencies [4ad13ba]
- Updated dependencies [d2fad91]
- Updated dependencies [d39f170]
  - @tapflowio/agent-core@0.39.0
  - @tapflowio/protocol@0.39.0
  - @tapflowio/audiotap-helper@0.3.25

## 0.38.1

### Patch Changes

- c5156d2: The agents' helper programs are executable as installed, so iOS simulators and device audio work after an install that blocks install scripts. No tapflow package runs a script at install any more.
- Updated dependencies [c5156d2]
- Updated dependencies [a006020]
  - @tapflowio/audiotap-helper@0.3.24
  - @tapflowio/agent-core@0.38.1
  - @tapflowio/protocol@0.38.1

## 0.38.0

### Minor Changes

- 5956865: On Android, `turnOn` and `turnOff` find an unnamed switch or checkbox by the title of its row, as in the Settings app and a Compose `toggleable` row. The UI tree gives such a control `rowLabel`. A `tapOn` by the same name still finds the title alone. A step on an unnamed Compose row, selected by `role` and `index`, no longer fails with `was not where the screen was read`.
- cb17f53: Flows can turn a switch or checkbox on or off with `turnOn` and `turnOff`: pressed only when it is not in that state yet, and failed when it does not change. The UI tree now gives a switch or checkbox that is off `checked: false`, which it used to leave out; an element without `checked` has no known state.
- bfe340f: On Android, Flow Capture says when it could not read what a tap touched, instead of naming the step from the screen alone without a word. Edit asks you to check the step, and marks it fragile when it taps a point, finds its element by its place, or taps a switch or checkbox. New agent → relay message `capture:missed`, sent only to a relay that names `touch-missed`.

### Patch Changes

- ec2cb8a: Clearing an open app's data no longer makes Android 14 kill the app's next launch: the agent closes the app and waits until its screens are gone before `pm clear`.
- 811cb03: On Android 11 and later, an element beside Gboard's floating toolbar is no longer reported as covered. The bounds of the toolbar's window span most of the screen, so a tap on a button next to it failed with `is covered by FrameLayout 'Show emoji keyboard'`, and Flow Capture recorded a touch there as one on the keyboard. Only the part of a window that takes touches (`AccessibilityWindowInfo.getRegionInScreen`) counts now.
- 98750ec: `tapflow setup android` works on Linux (x64 only) like it does on Windows: it finds or installs a JDK, installs the Android SDK in `ANDROID_HOME`, `ANDROID_SDK_ROOT` or `~/Android/Sdk`, creates the AVDs, and reports whether KVM hardware acceleration is available. On arm64 it stops unless an emulator is already installed, since Google's Android SDK does not ship an emulator package for Linux arm64. Plain `tapflow setup` offers Android on Linux when `adb` is missing, and the Android agent's "not found" error suggests the Linux SDK path. Linux is community-supported; starting and streaming an Android emulator on Linux has not been verified yet.
- 09a22cb: A recorded touch's report (`capture:touched`) says whether the switch or checkbox the finger went down on was on, read before the touch changed it. Flow Capture writes `turnOn` and `turnOff` from it.

  <!-- changelog: internal — a field on the recording's touch report; Flow Capture writing turnOn and turnOff from it has the entry -->

- be79033: On Android, Flow Capture finds the switch a recorded tap touched by the title of its row, instead of taking the nearest switch with the same identifier when the list stopped at another place. When it cannot tell which one it was, the tap keeps its recorded point and is marked fragile.

  Two taps on one element are no longer taken for a tap and its retry when their recorded pictures are blank, or when the app reported the switch in different states.

- Updated dependencies [5956865]
- Updated dependencies [cb17f53]
- Updated dependencies [bfe340f]
- Updated dependencies [09a22cb]
- Updated dependencies [be79033]
  - @tapflowio/protocol@0.38.0
  - @tapflowio/agent-core@0.38.0
  - @tapflowio/audiotap-helper@0.3.23

## 0.37.0

### Patch Changes

- @tapflowio/protocol@0.37.0
- @tapflowio/agent-core@0.37.0
- @tapflowio/audiotap-helper@0.3.22

## 0.36.0

### Minor Changes

- 9a0f9d3: On Android Emulator 37.2.12 or later, emulator frames reach the encoder through a shared file instead of the agent's event loop, so one agent can stream several emulators at native size without slowing each of them. `TAPFLOW_ANDROID_MMAP=0` turns it off; older emulators keep the previous path.

### Patch Changes

- e0637f7: The committed macOS `emulator-encoder` is built by `build-emulator-encoder.sh` and recorded in `emulator-encoder-shipped.json`, and a test fails when its source moves without the binary.

  <!-- changelog: internal — contributor build and guard; the rebuilt binary is byte-identical to the shipped one -->

- ecba2e8: Escape punctuation typed from the dashboard keyboard on Android (#1470). `AndroidAgent.typeCharacter` now routes through `AdbWrapper.inputText` instead of calling `adb shell input text` unescaped via `sendInput`, and `encodeAdbInputText` now also escapes `?`, `[`, `]`, `{`, and `}` so `mksh` does not glob or brace-expand them.
- Updated dependencies [cdb02ef]
  - @tapflowio/protocol@0.36.0
  - @tapflowio/agent-core@0.36.0
  - @tapflowio/audiotap-helper@0.3.21

## 0.35.0

### Minor Changes

- f2dd932: `pressKey` with modifiers on Android presses the keys it was given, or fails as the device's limit (#1126). Android 13 and later hold a key combination as asked; below 13 a combination is refused with the new input error reason `device-lacks`, which flow-runner reads as a `DeviceLacksError` (environment, device kept), instead of being pressed without its modifiers. The exceptions, on every version: copy, paste and cut keep their own keys, and Shift on a key it does not change (Space, Enter below 13; Space on 13+, where Gboard takes Shift+Space as its language switch) is left out. `@tapflowio/protocol/keys` exports `KEY_NAMES`, the key names both agents know: a name off it is `unsupported` on either platform. Android now presses the keypad (its digits and point type the character, as on a Mac and iOS, since Android's Num Lock is off) and the modifier keys, and Lang1 switches the keyboard's language as Caps Lock does.

### Patch Changes

- f7fdf51: The Android agent refuses a package name that is not one before it reaches `adb shell`, where the device shell parsed it again: a name with `;` or `$(…)` in it, from clearing app data, or from an uploaded APK's manifest through its launch or install, ran commands on the device as `shell`.
- 8e2531d: Move the clipboard copy/cut fallback chord from the viewer into each agent's per-device clipboard queue (#421), and remove `sentinelParked` from `ClipboardErrorPayload` and `useClipboardBridge`.

  - `IOSAgent` and `AndroidAgent` now press the plain copy/cut chord inside `clipboardQueue` whenever a `clipboard:read` with `press` fails before parking a sentinel (a failed read of the original clipboard on iOS or Android gRPC, or Android's unsupported scrcpy backend).
  - `useClipboardBridge` no longer sends a fallback copy/cut `input:key` on `clipboard:error`, eliminating the in-flight race where a concurrent clipboard operation on the same device could park a sentinel and restore over the copy. The `unsupported` paste fallback on `clipboard:write` stays in place so scrcpy devices keep pasting on-device in the viewer without pasting stale clipboard text in headless callers.
  - **Upgrade note:** Update the agents alongside the relay to preserve the copy fallback. On a mixed-version setup with this release's relay and dashboard paired with an older agent, neither side presses the fallback chord, so a failed bridged copy has no fallback.

- 7b9b377: The relay takes a device's status from the agent's device list while it is not tracking that device itself, so a simulator or emulator started or quit outside tapflow is seen within about 30 s (#1410). The device list watcher sends a status change and resends the list every 5 minutes. An Android re-read reports an emulator adb did not place as `shutdown` only when no emulator process holds its AVD, and `unknown` otherwise; when the processes cannot be read, it decides by adb alone as before. The Android emulator probe recognises an emulator started as `emulator @Name`, which a Full reset used to read as stopped. The iOS capture helper exits when its simulator shuts down, where it used to send the last picture for good, and the agent then ends that simulator's stream, so the relay stops treating it as streaming.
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
  - @tapflowio/audiotap-helper@0.3.20

## 0.34.0

### Patch Changes

- fe0dc39: <!-- changelog: internal — AdbWrapper takes its clock as a constructor parameter for its tests; no behaviour change -->

  AdbWrapper counts the UI dump's time budget on a clock it is given, the real one by default.

- 49b7ad8: Android deep links are quoted for the device shell, so a `&`, `;` or space in the URL reaches the app whole (#1307).
- 1573f7c: The Android agent's log says why a UI tree read failed: the reason a read through the field server fell back, which request the field server left unanswered before it was restarted, and the error of a read that failed outright. The relay answers a failed read with a 502 and keeps no reason, so a stalled Flow Capture Match could not be explained from either log.
- 6b18b4a: MCP Flow Capture on Android names an agent's coordinate tap by what it hit. An AI client's tap is down and up back to back, so its up always beat the agent's read of what the down hit and the observation was always dropped. The relay now marks a machine holder's touch end (`RelayedTouchEnd.machine`), and an Android agent observing touches holds that tap's up in the emulator's touch queue until the read answers, at most 250 ms after the down. A person's tap, a drag or a fling is never held. Needs the relay and the Android agent from this release.
- 062b4ce: A screenshot the device could not produce is refused with an explicit error, instead of being written out as a broken image. A device with several displays writes a warning ahead of the PNG, and when it writes the warning with no picture behind it, the bytes are not an image at all.
- 4c5a6d8: <!-- changelog: internal — screenshot warning strip moved into AdbWrapper; no observable change -->

  The leading warning a multi-display device writes ahead of the PNG is now cut where the bytes are read, in `AdbWrapper.screenshot`, instead of in the MCP `screenshot:request` handler. Every consumer of a screenshot already went through that handler, so no user-visible behaviour changes.

- a86e16f: The QA session's app log follows the app, not the Launch button. The relay asks an agent naming `app-log-watch` to watch the installed app (`app:logs:watch` / `app:logs:unwatch`) for a person holding the device, never for an MCP client or a flow run. The agent keeps the watch across boots and installs and streams the app however it is opened: iOS by its executable's path (one `log stream` outlives each run and a reinstall), Android by its uid with each line's pid. It marks each run with `app:log:run` (`started`, `running` for an app already up, `exited`). The viewer keeps one log for the session with a separator line per run; only an install and a clear state empty it. Agents and relays without the feature keep the per-launch stream.
- <!-- changelog: internal — #1380 changed one code comment in AndroidAgent.ts (scrcpy pins the software encoder); nothing a user can observe -->

  Backfills: #1380

- 14a2bff: Backfills: #1197

  Depend on `ws` 8.23.0, which fixes a memory exhaustion by a peer that floods Ping frames and stops reading.

- beae76d: A UI tree carries the aspect of the space its frames are fractions of (`aspect` on `ui:tree:response` and the `/ui-tree` body), and Flow Capture reads a list's frame by it, so a list in landscape or on an iPad is told the way it scrolls.
- eb484d9: Flow Capture knows where each recorded touch went down on Android (`capture:landed`, #1214): the app, the home screen, a system surface, a prompt the app raised, or another app. The default range keeps a permission prompt answered before a trip home and a sheet another app showed as the app opened, and still skips the Google feed. iOS reports it too, in this release.
- d0e49ea: Stream active app logs to the QA session viewer on supported agents.
- b06df9c: An MCP client can turn on record-time touch observation for the device it holds, without a boot, and get back what the agent observed for each touch it sent (`capture:observe`, `capture:observation`). The relay forwards the request to an agent naming `capture-observe`, keeps observation on across that client's own boots and the agent coming back, turns it off when the client goes, and keeps none of what was observed. MCP Flow Capture (`connect_device` with `capture: true`) uses it, in this release.

  <!-- changelog: internal — nothing in this release sends `capture:observe`; the MCP capture tools that use it come in a later PR of L6a, with their own changelog entry. -->

- ad8b4df: `tapflow flow run` asks the device for JPEG screenshots, which the Android agent now makes with macOS `sips`, so a large screen's screenshot stays under the relay's 5 MB limit. A flow whose screenshot was still not kept says why on the Flow Runs page; the relay records it as `screenshotNote`.
- b21f873: Windows hosts can find an Android SDK (#1100). `tapflow doctor`, `devices`, `reset` and `boot`, the
  Android agent's registration and SDK lookup, and the relay's `aapt` lookup now probe `adb.exe`, `emulator.exe`,
  `aapt.exe` and `sdkmanager.bat`, check `%LOCALAPPDATA%\Android\Sdk`, and search PATH without `which`. The agent's
  one-per-machine claim uses a named pipe on Windows.

  macOS and Linux behaviour is unchanged. Windows remains community-supported and is not verified by the maintainers.

  agent-core exports the shared helpers from `@tapflowio/agent-core/utils`: `hostExecutableName`, `findOnPath`
  and `androidSdkCandidates`.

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
  - @tapflowio/audiotap-helper@0.3.19

## 0.33.0

### Minor Changes

- d5b62f1: Flow Capture records what each Android touch hit, as the iOS agent does, so Match and Edit treat Android taps the way they treat iOS ones. For a boot the relay marks as a recorded person's (`observed` with `touchObservations`), the agent asks, just after each touch-down is sent, what the accessibility tree has at that point (`Hit` in the uidump jar, through the field server, which holds its UiAutomation connection while the person is recorded, clearing its node cache before each answer, and lets go of it for a tree dump), and 0.85 s after the lift reads the app's frames once (`dumpsys gfxinfo <pkg> framestats`). It sends one `capture:touched` per gesture on the app under test — the element and button named by the UI tree's rules, whether a list was still gliding under it (a fling just before, the app drawing up to the touch and stopping at it, a list there), whether the app drew in answer (`acted`, unknown wherever the frames could be someone else's), the double-tap count and the touch's number in the app's process, left out once a touch in that process may have gone unreported. A hit read after the up reached the app is dropped with its report. Touches on the launcher, the status bar or on another app's dialog get none; a key on the soft keyboard is reported as `surface: 'keyboard'`. In the dashboard, Match finds a named tap by scrolling the way the swipe before it went on the screen, also when an Android device held sideways sent that swipe in its frame's space. In flow-runner, `recordedTarget` and `recordedSelector` tell elements that share an Android resource id (`pkg:id/name`, one per row of a list) apart by the reported label, and name none when that label is gone, so the tap goes to its point and is compared; any other identifier still names its one element whatever its label says now.
- 3b600c8: Flow Capture reads typing on Android and tells soft-keyboard taps from app taps (#1135). The Android agent reads the focused field through the uidump jar's new `Focused` class (`field-value`), sets typed text with `ACTION_SET_TEXT` at the caret (`input:type`, so `inputText` and MCP `type_text` take any text; ASCII still goes through `input text` with no field focused), holds Ctrl+A for select-all and Shift+Space for Caps Lock (Android 13+), and presses a field's IME action for the new `ImeAction` key code (Android 11+). Both agents answer `ui:keyboard:request` with where the soft keyboard is (`keyboard-state`; iOS through the tree runner's new `GET /keyboard`, carried into the touch space by the app's turn) and take `device:keyboard-set` with a done or error reply (`keyboard-set`): iOS writes the keyboard and restarts its daemon, Android switches Gboard with Shift+Space until its title matches, and only while it is up. `ui:field:response` carries the keyboard and its language. The relay reads the keyboard after each recorded input, one read at a time, and records it as `keyboard` entries, with a settled read once the person pauses; a tap that starts on the keyboard continues a run of typing. flow-runner judges each touch by those reads (`keyboardKey`, `imeAction`, `keyboard-unknown`), adds the `imeAction` step, and no longer refuses `replace` on Android before a run: a device that cannot select fails the step. The `paste-not-typeable` skip is gone. An iOS `flow run` boot resets the keyboard to its first language with its run reset.
- 41b8494: Flow Capture's default range starts at the first step taken in the app when the app was opened from its icon, leaving out the home-screen swipes and taps that found it. `KeyboardState` gains `onHome`: on Android, whether the window the keyboard would type into belongs to the device's home app (read from the same `dumpsys window InputMethod`, with the home package resolved once per device); on iOS, whether the app under test is not in front, from the runner's existing answer. The relay keeps reading after an input while the home screen is in front (every 500 ms, up to 20 reads), so the read before the first tap in a slow-starting app is not left saying home, and reads again once the agent reports an install, launch or clear-state done (`app:*-done`), since the read the command started answered about the screen before it. The Android agent resolves the home package again when a serial is bound to another emulator. `segment` marks each step with the last read before it, `defaultRange` skips only the home-screen steps straight after the clean start and stops at a step no read placed, and `no-launch-at-start` is not raised for a range that starts in the app.
- ae37d23: Flow Capture, first part (#1125). The relay remembers, in memory and for the length of the session, the steps a person takes on a device in the dashboard, so Flow Capture can save them as a flow. Each person turns it on or off with **Capture my steps** in the **Flow Capture** card in Settings → Default (`PATCH /api/v1/me/preferences`, on by default), and the device's info card says whether it is on. UI tree elements gain `secure` on every text field and `focused` on the one taking typing.
- 6b8bb08: Flow Capture's Match and Verify start from the reset `tapflow flow run` gives a device (#1139). The new `device:run-reset` (agent capability `run-reset`) resets a device the session already holds and answers with what it did (`device:run-reset-done`, a `RunResetReport`) or why it could not (`device:run-reset-error`, `reason: 'unsupported'` from the relay for an agent without it). iOS reinstalls each named app in place, copying the installed bundle aside first, so it starts as a run's fresh install does, then resets the keychain, privacy permissions, pasteboard, location and keyboard language; Android `pm clear`s the apps and, over gRPC, empties the clipboard. Both put a device taken offline back online, and turn it upright (on Android, an emulator over gRPC), reported as the new `RunResetItem`s `app-reinstall`, `network` and `orientation`. A reset cut short by a shutdown or a newer boot answers an error, never a partial report. iOS runs a keyboard set behind a reset in flight on the same device. The relay answers a `device:keyboard-set` or `device:run-reset` an agent rebind stranded, as it answers a boot. The dialog shows what was reset, falls back to clearing the app's data on an agent without the request, and a flow whose range began turned sideways gets `setOrientation: landscape` after its launch.
- bee37cc: A touch lands where the device says it reaches its element, and a flow checks what the touch brings (#1125). protocol: `ui:reach:request`/`ui:reach:response`, `ReachTarget`, `ReachResult`, `UIElement.checked`/`selected`, `fromFramePoint`. agent-core: the `reach` capability. ios-agent: the UI-tree runner's `/reach` (`isHittable` and the hit point), and switch and selection state in the tree. android-agent: the uidump jar's `reach` mode (window layer and drawing order), and `checked`/`selected`. relay: `POST /api/v1/sessions/:sessionId/reach`, run records keep a step's `reach`, `reachNote` and `effect`, and the dashboard's Verify and Flow Runs show unchecked touches and touches that changed nothing. flow-runner: `tapOn`, `longPressOn` and `pinch` press the reached point, `scroll { until }` stops only at a reachable center, steps take `expect` and flows `viewport` (a flow carrying either cannot be read by an older flow-runner), `observeEffects`, and Flow Capture's swipe and point rules use reach. mcp-server: `run_flow` presses the reached point. cli: `flow run` says which touches were not checked.

### Patch Changes

- 88b037a: On Android, a dialog's elements were placed by the dialog's own window: with an AlertDialog in front, uiautomator's dump has the dialog as its root, and the tree was normalised by it, so the dialog's OK read 0.36 of the screen below where it is drawn. A flow's `tapOn "OK"` pressed below the dialog, and Flow Capture exported the tap as a point. The tree and the reach check now measure a floating root against the screen.
- 91c4443: Each Android app-launch command is now bounded on the host as well as on the device: the launcher lookup at 5 s, and `am start -W` or the monkey fallback at 12 s each, in sequence, so the launch as a whole is not bounded at 12 s. `am start -W`, bounded on the device by `timeout 10`, could hold the adb call for 30 s (measured), past Flow Capture's 30 s launch wait, which reported "app launch timed out" with the app on screen. A command cut on the host whose intent went out still counts as launched; a launch with arguments and `openUrl` are bounded the same way. A launch slower than 10 s is logged with where it waited.
- 9960307: An Android UI tree read goes through the agent's resident field server instead of starting a process on the device for each read: about 0.3 s instead of 1.3 s on an emulator, and about 15 ms between reads while a person is recorded. The XML is the same as before. A read no longer lets go of the accessibility connection held while a person is recorded, so the first tap after a tree read is reported like any other. If the server cannot answer, the read goes the old way.
- 61560fd: Flow Capture, second part (#1125). Flows gain `tapOn: [x, y]`, `longPressOn` with a point, and `inputText: { secret: NAME }`, typed from a value `tapflow flow run --secret NAME` reads from the environment and never logged. `@tapflowio/flow-runner/browser` adds the capture module the dashboard uses to turn a person's recorded steps into a flow, and `SessionChannel` gains `replayInputs` and `pasteText` for replaying them. `@tapflowio/protocol/capture` holds the record's types, and the relay keeps each gesture's last move when it thins a long record. A run missing a secret stops before a device is chosen (`run_flow` before its install), and Android's `inputText` no longer puts the typed text in an error.
- fcc3c9b: Flows can press hardware buttons (`pressButton`), hold an element (`longPressOn`) and pinch (`pinch`). A flow pressing a button the device lacks fails before its first step, as an environment failure. A button the platform never has (`back` on iOS) fails before a device is chosen when `--build` or `--parallel --platform` names the platform; one that depends on the device (`lock` on iOS) is checked against the device before the first step. `@tapflowio/protocol/buttons` holds which buttons each platform can press, read by both agents and by flow-runner. MCP `tap` takes `holdMs` for a long press. On Android's adb fallback a held touch is now a long press rather than a tap, and `flow run` ends a gesture in progress when it leaves a session.
- e741247: Flows can turn the device (`setOrientation: portrait|landscape`) and fold it (`setPosture: folded|unfolded`). Both wait until the device reports the new state; a step the device cannot do ends as an environment failure, and a `--parallel` worker keeps the device. android-agent takes down the "Swipe up to continue" lock screen a fold puts up, unless the device was locked before or has a secure lock. The UI tree response carries `interfaceTurn` on iOS, read from the app by the tree runner, and `@tapflowio/protocol/screen` turns a point from the app's interface onto the device's portrait screen, so flow steps on an iOS app drawn in landscape land where the tree says.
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
  - @tapflowio/audiotap-helper@0.3.18

## 0.32.0

### Minor Changes

- 78a6545: The QA session device list follows the Mac without an agent restart: agents re-read their simulators and emulators every 30 s and send the list when it changed (`agent:devices`, to a relay that announces `'device-updates'` on `agent:registered`). The list is grouped by OS version with each person's favourites on top, and an Admin can rename or hide devices for the team (`PUT /api/v1/device-prefs`, `PUT`/`DELETE /api/v1/device-favourites`, migration 021). Hidden and renamed devices stay listed under their own names for MCP clients and runs. An Android emulator that is not running reports the version of its system image.

### Patch Changes

- Updated dependencies [78a6545]
- Updated dependencies [f967adf]
- Updated dependencies [66fa54f]
  - @tapflowio/protocol@0.32.0
  - @tapflowio/agent-core@0.32.0
  - @tapflowio/audiotap-helper@0.3.17

## 0.31.0

### Minor Changes

- 3f53fb4: An Android emulator streaming over gRPC now turns the way it is held, as iOS simulators do. The agent reports `AndroidChrome.bodyRotation` — how far the emulator's body is turned clockwise — and turns the body a quarter at a time on `input:rotate { direction }` with `adb emu rotate`, from a fresh accelerometer reading on the emulator console. It no longer writes `wm user-rotation lock`: the lock earlier versions set is freed once per AVD (a marker file beside the AVD), and a lock set after that is left alone. A boot that starts the emulator, and a flow run, stand the body upright; any other session joins it where it is held. `AndroidChrome.streamRotation` keeps its meaning, and a touch still means the screen Android draws, so MCP, flows and older dashboards are unaffected. `input:touch:start`/`move` and `input:pinch:start`/`move` take an optional `space: 'frame'`, which says the point is on the video frame as it arrives; the agent turns it by that frame's own orientation, so a viewer drawing the body can send a touch the moment a turn lands instead of waiting for the chrome to catch up. A `direction` never answers with a rotation lock, even while the gRPC stream restarts, and a lock tapflow writes on an emulator without gRPC is freed again by its next gRPC session.

  A flow run also stands an iPhone Duo upright, through its helper.

### Patch Changes

- Updated dependencies [3f53fb4]
- Updated dependencies [1e57d34]
- Updated dependencies [990b959]
  - @tapflowio/protocol@0.31.0
  - @tapflowio/audiotap-helper@0.3.16
  - @tapflowio/agent-core@0.31.0

## 0.30.0

### Minor Changes

- 724835d: An app can be launched with launch arguments and, on iOS, environment variables (#1047). A flow writes `launchApp: { arguments, env }`, and MCP's `launch_app` takes the same two inputs. Arguments are a map of strings, whole numbers, booleans and lists of strings: iOS receives them as `-key value` after the bundle id, which `UserDefaults` reads, and Android as intent extras typed by value. `env` reaches the app's process on iOS and is refused on Android, which has no such channel. A launch carrying either restarts a running app, since a running process has already read its arguments.

  Nothing is dropped silently. One check in `@tapflowio/protocol/launch` refuses the same keys and values at flow load, at the MCP tool, at the relay and at the agent: fractions, keys written with their iOS dash, environment names tapflow's network hook depends on, and launches longer than 8,192 characters. The relay advertises `launch-options` in `agents:listed.features` and refuses arguments for an agent without the `launch-options` capability; clients check the feature before sending, and fail a launch whose `app:launch-done` does not name the applied keys. Run records show argument values and mask env values.

- d5432ce: An app can have launch defaults in `tapflow.config.json` (#1047): `launch.<bundle id>` with `arguments`, `env`, and `envFrom`, which reads an environment value from another variable by name so a secret stays in `.env`. The relay merges them into every `app:launch` for that app (the dashboard's Launch button, MCP `launch_app`, a flow's `launchApp`), key by key with the caller's values winning. An invalid entry, an unset `envFrom` variable, or one naming the relay's own secrets stops the relay from starting; only the commands that start a relay read the section, so `tapflow doctor` and the agent are unaffected.

  Defaults a device cannot take are left out with a warning rather than failing the launch: env on an agent without the new `launch-env` capability (only iOS has it), everything on an agent without `launch-options`. A launch carrying only defaults is marked `defaultsOnly` to the agent, and Android launches without them when no single launcher activity resolves. `app:launch-done.applied` names what reached the app; `RelayClient.launchApp` and `TapflowClient.launchApp` return it, `FlowDriver.launchApp` may resolve to it, run records append the defaults' keys to the `launchApp` step, and MCP's `launch_app` result carries it.

### Patch Changes

- 16c78be: A drag on a device no longer stutters at a steady interval. The agents ran four child processes synchronously on timers, on the event loop that forwards every video frame and touch: the iOS agent's audio poll (`ps` and `plutil`, about 45 ms every 1.5 s) and both agents' resource report (`vm_stat` and `sysctl`, every 5 s). They run asynchronously now, by absolute path and with timeouts, so the stream keeps moving while they do.

  `createResourceSampler()` in `@tapflowio/agent-core/utils` changes with it: `getMemoryUsage()` and `getMemoryPressure()` return promises, and the function takes optional paths for the two tools. Only the agents call it.

- Updated dependencies [16c78be]
- Updated dependencies [724835d]
- Updated dependencies [d5432ce]
  - @tapflowio/agent-core@0.30.0
  - @tapflowio/protocol@0.30.0
  - @tapflowio/audiotap-helper@0.3.15

## 0.29.0

### Minor Changes

- 64a7bc0: The boot gate refuses new devices on a Mac whose kernel reports critical memory pressure. Agents report `kern.memorystatus_vm_pressure_level` as `agent:resources.resources.memoryPressure` (`normal`, `warn`, `critical`; macOS only, absent elsewhere). While an agent on a Mac reports `critical`, the relay refuses automated cold boots there with `device:boot-error` `reason: 'host-memory-critical'`, and holds a person's cold boot in the reservation as it does behind another boot; the reading lapses 15 s after the last report that said so. `device:boot-waiting` carries an optional `reason` and is sent again when the wait's reason changes. flow-runner and MCP treat any `reason` on a refused boot as a busy Mac, including one they do not know (`AdmissionReason`, `'unrecognised-refusal'`), so a newer relay's reason is waited out instead of failing the run.
- d310508: `tapflow flow run` resets the device before its flows, and `--no-reset` turns that off. `device:boot` takes `runReset: { uninstall, clear }` (app ids), which a relay drops rather than refusing the boot when it is malformed; the agent carries it out after the device is up and before `device:ready`, and reports `runReset: { done, failed }` there as `RunResetItem`s. iOS uninstalls the apps the run will install, clears the files of the rest, waits for `simctl bootstatus` on a cold boot, then resets the keychain, `simctl privacy` grants, pasteboard and simulated location; Android `pm clear`s every named app and clears the clipboard over gRPC. `agent-core` adds `runResetSteps`, `resetApps` and `RESETTABLE_APP_ID`, which keeps an id that is not an app id away from `adb shell`. `RelayClient.bootDevice` now returns what the ready said (`BootOutcome`). Run records gain `device_reset_json` (migration 019), written as `requested` at creation and filled from `POST /api/v1/runs/:id/device` right after the boot; the run page shows it.

### Patch Changes

- 259f8c7: On an emulator, a tap's up could overtake its down and leave the touch pressed. Each touch event is its own gRPC call, and the emulator does not take concurrent calls in the order they were sent: while it was busy right after an app install, the up arrived first, the kernel dropped it as a release of a touch that was already up, and the down that followed stayed pressed, so the app ignored that tap and the next one. Touch calls from a stream now go out one at a time, each after the one before it is answered or times out; a call that timed out may still be applied after the next one. Measured on Android 14: 3 of 16 fresh-install runs missed a tap before, none of 19 after.
- 7830e81: The Android UI tree keeps a node that has an id even when it is neither clickable nor labelled, as the iOS tree does. A Compose `Slider` (a `SeekBar` that is focusable but not clickable) and the selected item of a navigation bar (which reports `selected` and drops `clickable`) were missing, so a selector naming them by `id` never matched. Keeping more nodes surfaced a rounding defect too: a node flush with the bottom edge came out at `y + height = 1.0001`, and every client refuses the whole tree for one element outside 0–1. The far edge is now rounded down, as on iOS. The window's decor (`android:id/content` and the status and navigation bar backgrounds) is left out: Android puts an id on nearly every view, the framework's included.
- fe644c9: `device:ready` carries an optional `payload.cold`: whether this boot brought the device up, as opposed to finding it already running. Both agents report it. The relay's per-host boot gate, in this release, charges a boot by it. Absent means unknown, never `false`.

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
  - @tapflowio/audiotap-helper@0.3.14

## 0.28.1

### Patch Changes

- @tapflowio/protocol@0.28.1
- @tapflowio/agent-core@0.28.1
- @tapflowio/audiotap-helper@0.3.13

## 0.28.0

### Patch Changes

- 1314039: The Android agent reads the UI tree with `bin/tapflow-uidump.jar` (run through `app_process`, using the device's own uiautomator classes) instead of `uiautomator dump`, so a screen that never goes idle no longer fails with `could not get idle state`: the idle wait is bounded at a second and not fatal. A still screen reads in 1.3 s instead of 2.05 s (emulator). `uiautomator dump` remains the fallback for an image without those classes.
- 63ec021: The published packages carry the license texts they need. `tapflow` includes `LICENSE`, which `files` already listed but which was missing from the package directory. `@tapflowio/android-agent` and `@tapflowio/ios-agent` add `LICENSE-APACHE-2.0` and a `NOTICE` for the Apache-2.0 code they ship: scrcpy-server and the Android Emulator's `emulator_controller.proto` in the Android agent, logic derived from baguette in the iOS agent.
- e4b34fd: `launchApp` waits until the app's UI-tree structure (role, label, id of each element) holds still for a second, where 0.27.1 ended as soon as the app's process started. An app that draws its own splash is therefore not taken as ready on the splash, and a screen with no tree elements (a game, a canvas) moves on after a second; a screen that never holds still moves on 3 s after its first read. The Android agent launches with the launcher's intent through `am start -W` (bounded at 10 s, `monkey` as the fallback), so its launch reply comes after the app's first frame, or once that 10 s bound runs out. The `launch_app` MCP tool says that returning does not mean the screen is up.
- Updated dependencies [9b68ce4]
- Updated dependencies [d17a75f]
- Updated dependencies [acaf4dc]
  - @tapflowio/protocol@0.28.0
  - @tapflowio/agent-core@0.28.0
  - @tapflowio/audiotap-helper@0.3.12

## 0.27.1

### Patch Changes

- ff34894: The agents hold up better when a device misbehaves. An iOS screen stream that keeps ending before its first frame — a simulator shut down from outside, or one still starting — is restarted with a growing delay (up to 5s) instead of in a tight loop, and a stream that ended in an error no longer risks ending the agent when the session is torn down. A reconnect to the relay no longer waits forever on a stuck `simctl list`: the attempt gives up after 10 seconds and tries again. On Android, stopping the host-speaker mute no longer blocks the agent, and a quick re-boot of the same emulator cannot cancel its own new mute.
- 036c681: An agent that drops off the relay can now be diagnosed afterwards. Relay and agent output lines start with the local time. In `tapflow logs` the relay records agents connecting, an agent's connection closing or being replaced by a new one, and a connection it ended because it stopped answering, with the agent's name and how long since it last answered; it also notes a check that ran late because the relay itself was held up or the machine slept. The agent's "relay disconnected" line now carries the close code, any network error, and how long since the relay last checked on it. In the terminal output, a process whose work was held up for about three seconds or more prints a `[stall]` line with a lower bound on how long, a window for when it began, and whether it was busy or waiting. Under `tapflow start`, where the relay and agents share one process, that line cannot say which of them was held.
- Updated dependencies [036c681]
  - @tapflowio/agent-core@0.27.1
  - @tapflowio/audiotap-helper@0.3.11
  - @tapflowio/protocol@0.27.1

## 0.27.0

### Patch Changes

- 7cda6f7: A boot owns the stream it starts (#587). `startVideoStream` checks the boot's seq after each await and before each write to the shared device state, including inside the screen reconcile and posture normalisation it awaits; a start that has been overtaken stops the handles it created, clears a shared field only while it still points at its own handle, and never falls back from gRPC to scrcpy over the newer boot. A restart captures the seq too and passes "restart" as an argument rather than through a shared flag. A boot whose emulator stopped mid-boot (#611) now answers `device:boot-error` before it describes the device or declares it ready, and a stream restart that finds its emulator gone reports it.
- 58963d8: The Android agent reports each AVD's form factor, read from its config.ini at register: a hinge with a tablet-sized unfolded screen is `foldable`, a smallest width of 600 dp or more is `tablet`, otherwise `phone`. A flip folds to a phone and is reported as one, a resizable AVD is read by its screen, and a TV, Wear, desktop or automotive image reports none. The AVD is looked up where the emulator looks for it. The boot skeleton takes the device's shape: a phone, an iPad or a foldable upright, or an Android tablet on its side.
- 66ef530: A gesture stays on the backend that opened it (#487). The opening and closing frames of a touch or pinch used to choose between the pointer channel and the adb helper by different conditions, so a gesture opened on the helper during a stream restart closed on the channel that came back: a touch-up with no touch-down answered `delivered`, and the helper, left mid-gesture, tapped the abandoned position on the next end it received. The backend is now recorded when the gesture opens and compared by identity; an end whose backend was replaced is answered `no-gesture` — before `channel-down`, since its touch-down did land — and released best effort on the channel serving now, because a gRPC emulator keeps a pointer down across the client a restart replaced; a move with no gesture behind it is dropped. The record is released before the end dispatches, so a fast next tap keeps its own, and `AndroidTouchHelper.stop()` forgets an open gesture.
- c2028ae: An Android install that fails because the device's `/data` is full now says so and what to do, instead of passing PackageManager's `Requested internal only, but not enough space` exception through. It matches the measured streamed-install exception, `Failure [INSTALL_FAILED_INSUFFICIENT_STORAGE]` (which the code-only branch used to reduce to a bare code), and `ENOSPC`, the expected but unobserved shape of a write that runs out after the size pre-check passed. The match ignores adb's `failed to install <path>:` prefix, so a build whose name mentions ENOSPC is not misread, and the original error is kept as the `cause`. The advice is a Full reset, raising `disk.dataPartition.size` first for a larger partition: on a metadata-encrypted user build the partition cannot be grown in place.
- fed0255: **Launch app** opens the app on Android emulators. tapflow launched it with `monkey`, which by default spends part of its events on system keys and, on a device with no physical system keys (an AVD with `hw.mainKeys=no`, as Pixel profiles have), stops before sending any event, the launch included. In the dashboard the button stopped spinning and the app stayed closed, with nothing on screen to say why; a flow's `launchApp` step, run by `tapflow flow run` or the MCP server, failed with the `monkey` command in its error. tapflow now tells `monkey` to send no system keys.
- 55b05fc: An install that fails for lack of space now rolls back the updates of `LEAN_PACKAGES` that carry one under `/data/app`, then retries, waiting 0, 3 and 6 seconds between attempts (about 9 s in all), because the package manager frees the old code path on a delay (measured ~5.5 s on API 35) (#918). Only on an emulator this agent launched, and each rollback rechecks the boot. GMS, WebView and Play Store are never rolled back, a disabled package stays disabled, and `pm uninstall-system-updates`' exit code 1 on success is read through its output. With nothing to roll back, or not enough freed, the `StorageFullError` (#919's message) is returned unchanged.
- 0b3f690: The Android agent finds the SDK without `ANDROID_HOME`, the same way `tapflow doctor` does, and says so when it cannot list AVDs instead of reporting 0 devices silently (#903).
- 8d6c985: Android holds Shift and Ctrl with the arrows, Home, End, Page Up and Page Down, so Shift+Arrow selects text instead of moving the caret, and Cmd with them is held as Ctrl. On Android below 13, which cannot hold a modifier from adb, those keys are answered as unsupported rather than pressed bare; every other key is still pressed as before (#416).
- 4cf9ecc: Removes code nothing used: the dashboard's old session list and its relay plumbing, and lint directives that disabled rules the config never enables. No behaviour changes.

  Backfills: #900, #926

  <!-- changelog: internal — dead code and unused lint directives, nothing a user can observe -->

- cd8f128: A failed app launch says why, without the command line. The reason used to be node's `Command failed: <argv>` message, which carries the simulator UDID on iOS and the host's SDK path and the emulator serial on Android, and on Android was followed by `monkey` repeating its own arguments. iOS now sends the first line of simctl's output that is not a header, such as "Simulator device failed to launch <bundle id>." Android sends `monkey`'s or adb's own error line; failing that, "No launchable activity found for <package>" when `monkey` ran, or "adb did not finish the launch" when nothing shows it did. Both agents log the full output.
- 751fc4b: An Android device whose network state tapflow has never managed to read is reported as unknown, not as online (#667). If airplane mode could not be read when the device booted, or when a network toggle failed before any read had succeeded, the agent answered `offline: false`, so a device someone had taken offline in the emulator's own UI was drawn as on the network. `network:state` now carries a third payload shape, `NetworkUnobserved` (`{ available: false, reason: 'state-unconfirmed' }` with no `offline`), sent on `device:ready` and in reply to `network:set`; the reply to a viewer's re-join stays silent as before. The dashboard draws it as unknown and says the state could not be read.

  **Type-level breaking change.** `NetworkStatePayload` gains the member, so `offline` is `boolean | undefined`: code that assigns it to a `boolean` no longer compiles, and a truthy test reads the new shape as online. Narrow on `payload.offline === undefined`, not on `'offline' in payload`. Android's in-process `networkState()` now returns this payload where it used to throw for a device never observed. A released dashboard (0.20–0.26) draws the new shape as online, which is what it drew for the `false` it replaces.

- 2c5b184: `input:rotate` carries an optional target, `payload.orientation` (`portrait` or `landscape`), and both agents go there instead of toggling (#910). A toggle has a memory on each side, and the agent's was reset on every re-register while the device stayed put, so after an agent restart the viewer's undo turned the device landscape and every later press stayed inverted. Rotations are now queued per device, so a held shortcut or a boot racing the first press lands in order, and both agents stand the device upright when a session boots: iOS always, Android only when it is already locked to a turn, so an auto-rotating emulator is never newly locked. An agent without the field toggles as before, and the dashboard still sends its undo only from landscape, so a newer dashboard against an older agent behaves as it does today.
- 57e91d3: A device shutdown that fails now says so (#455). iOS answered a failed `simctl shutdown` with nothing and Android answered a failed `adb emu kill` with `device:shutdown-done`; both now send `device:shutdown-error`, which moves from `RelayToBrowser` to `RelayOrAgentToBrowser`, and when `adb emu kill` fails (or adb has no console for the emulator) Android checks the process table before answering. Both agents also answer a correlated shutdown for a session they hold no state for. The relay now hands a correlated shutdown's answer to the socket that asked when that socket does not hold the session (#567), and tells it the outcome is unknown if the agent goes away for good first. Upgrade the relay before the agents: an older relay drops the agent's new error, so a failed shutdown on an upgraded Android agent goes unanswered instead of being reported as a success.
- Updated dependencies [751fc4b]
- Updated dependencies [6f9c923]
- Updated dependencies [751fc4b]
- Updated dependencies [2c5b184]
- Updated dependencies [57e91d3]
  - @tapflowio/agent-core@0.27.0
  - @tapflowio/protocol@0.27.0
  - @tapflowio/audiotap-helper@0.3.10

## 0.26.1

### Patch Changes

- @tapflowio/protocol@0.26.1
- @tapflowio/agent-core@0.26.1
- @tapflowio/audiotap-helper@0.3.9

## 0.26.0

### Patch Changes

- @tapflowio/protocol@0.26.0
- @tapflowio/agent-core@0.26.0
- @tapflowio/audiotap-helper@0.3.8

## 0.25.0

### Patch Changes

- @tapflowio/protocol@0.25.0
- @tapflowio/agent-core@0.25.0
- @tapflowio/audiotap-helper@0.3.7

## 0.24.0

### Minor Changes

- bcc7c8e: Lean mode on Android emulators. With `agent.lean` on, the agent keeps four bundled Google apps disabled — the Google app, YouTube, YouTube Music and Digital Wellbeing — which start on their own at boot. Measured on an API 34 emulator, the guest takes about 350 MB, just under a fifth, less of the Mac's memory. The emulator returns memory only when it exits, so the apps stay disabled while Lean mode is on, and the saving starts from an emulator's second boot through tapflow; turning Lean mode off brings them back at the next boot. Photos, Messages, Gmail and Maps stay on because apps open images, texts, mail and maps through them. An emulator that is already running when a session asks for it is left as it is. `tapflow init` now asks wherever adb is installed, and `tapflow doctor` shows the setting per platform.

### Patch Changes

- a5630d8: Android screenshots of photo-heavy screens no longer fail with "stdout maxBuffer length exceeded" ([#842](https://github.com/jo-duchan/tapflow/issues/842)). The agent ran `adb exec-out screencap -p` through Node's `execFile` with its default 1 MiB stdout limit, so a 1080×2424 PNG with photos in it was rejected before it left the Mac, while a flatter screen of the same size compressed under the limit and went through. `adb` output may now be 64 MiB, the room the iOS agent already gives `xcodebuild`, for the screenshot and for the `uiautomator dump` behind the accessibility tree.
- Updated dependencies [2700746]
  - @tapflowio/agent-core@0.24.0
  - @tapflowio/audiotap-helper@0.3.6
  - @tapflowio/protocol@0.24.0

## 0.23.0

### Minor Changes

- e63e410: Foldable devices. Taps now land where you press them on a device whose display is rotated — the emulator's gRPC input takes coordinates in the display's natural orientation, and the viewer normalises against the rotated picture it is showing, so the two axes were swapped on every unfolded foldable. Folded, they also land in the right place: the emulator scales injected touch pixels by its own display size, which stays at the unfolded panel's, so scaling by the panel the guest reports sent every tap 1.92x too far across. A toolbar control folds and unfolds the device, keeping the orientation you were in, and the device frame follows the screen when it changes. A session starts unfolded and upright rather than inheriting whatever the last one left. Screenshots and recordings save the picture on screen rather than the frame behind it — the emulator captures a foldable's panel in its own fixed orientation, so an unfolded device was portrait on screen and landscape in the file, with the cursor overlay a quarter turn from the finger. `PosturableAgent` (`agent-core`) and the `input:posture` / `device:postures` messages carry it, with posture ids and labels owned by the platform so a device that folds differently needs no change outside its own agent.

### Patch Changes

- Updated dependencies [e63e410]
  - @tapflowio/protocol@0.23.0
  - @tapflowio/agent-core@0.23.0
  - @tapflowio/audiotap-helper@0.3.5

## 0.22.0

### Patch Changes

- @tapflowio/protocol@0.22.0
- @tapflowio/agent-core@0.22.0
- @tapflowio/audiotap-helper@0.3.4

## 0.21.0

### Patch Changes

- 7f8ba98: Added scrcpy server process exit logging to record exits, distinguishing expected stop/teardown exits from unexpected crashes.
- 7d8eb4e: **Installing a build works when the relay is not on the same machine as the agent.** It never did. The relay sent the agent its own filesystem path and the agent opened it, which is only true when the two share a disk — so on the topology the guide recommends, a relay on a LAN box with agents on Macs, every install failed. A relay in a container failed the same way for the same reason.

  **And it failed by blaming the build.** `unzip` said `cannot find or open`, the agent threw that away, and what reached the browser was "check this is a simulator .app.zip". The archive was fine every time. The tool's own words are in the message now, and a download that fails is reported as a download failing — the three causes a person acts on differently (a bad archive, a relay that cannot be reached, a transfer cut short) had been collapsed into the one sentence that was wrong for all of them.

  The relay now mints a single-use credential where it has already checked who owns the session, and serves that one build against it. Nothing is added to any token's permissions: an agent still cannot ask for a build it was not told to install, and `tapflow start` — whose agent runs with no token at all — keeps working, which a permissions-based approach would have broken. The agent builds the address from the relay URL it is already connected to rather than from anything the relay claims about itself, because that is the one address known to be reachable.

  A truncated transfer is caught against a size that travels with the instruction rather than against `Content-Length`, which a proxy is free to drop — a check that reads an absent header passes while looking at nothing, and hands on a half a file to be reported as a damaged one. Downloads have a stall timeout, so a half-open socket fails instead of hanging forever and leaving a temp copy of the build behind; the Android install path gained the cleanup it never had. An agent too old to fetch builds is unaffected and installs exactly as before, and the relay says so once in its log rather than guessing whether that agent is somewhere else — it cannot tell, and a check that is wrong in both directions is worse than none.

  `@tapflowio/agent-core` gains `downloadBuild`, and `@tapflowio/protocol`'s `app:install` gains `buildTicket`, `buildName` and `buildBytes` — additive, so an agent that predates them keeps working on the field it already reads. Both are named here rather than left to ride the version bump because a third-party platform built on `AgentRegistry.register()` reads those changelogs, and this is the API it would use to support installs from a relay it does not share a disk with.

- Updated dependencies [7d8eb4e]
  - @tapflowio/agent-core@0.21.0
  - @tapflowio/protocol@0.21.0
  - @tapflowio/audiotap-helper@0.3.3

## 0.20.1

### Patch Changes

- @tapflowio/protocol@0.20.1
- @tapflowio/agent-core@0.20.1
- @tapflowio/audiotap-helper@0.3.2

## 0.20.0

### Minor Changes

- becbe77: Refuse an ambiguous device instead of picking one, and drop the audio capability interface

  `AndroidAgent`'s session-less entry points resolved their device with
  `deviceStates.values().next().value` — the entry the relay happened to register first. On a Mac
  running two emulators that meant answering about a device nobody asked about, and for
  `setNetworkOffline` it meant taking a device off the network while somebody else was testing on it.
  `IOSAgent` has refused this since the same feature shipped; Android never got the fix.

  Eleven entry points now go through one resolver that throws when it cannot choose. `sessionId` keeps
  answering, deliberately: a read's worst case is naming the wrong device, and it answers before any
  device is chosen.

  `AudioStreamCapability` and `hasAudioCapability` are removed. Nothing implemented them, nothing
  detected them, and audio has no `AgentCapability` string because it is not gated — the dashboard plays
  whatever frames arrive. The audio _data_ types move to `agent-core`'s shared types and keep their
  names.

- ca397f4: Take an Android emulator off the network and put it back (#607), via airplane mode.

  `adb shell cmd connectivity airplane-mode` takes the **OS** offline rather than lying to the app, so
  the app's own connectivity callbacks fire and the status bar follows with nothing faked. Measured on
  API 34: `dumpsys connectivity` reports no active network and a ping from the guest fails.

  Every write is confirmed by reading the state back. An image that does not know the subcommand exits
  non-zero and is reported as a device that cannot do this — an answer the viewer can render, not an
  error — but a command that succeeds and changes nothing would otherwise be reported as a device
  taken offline, and tapflow's output is a judgement about someone else's app.

  A device left offline by whoever had it last is cleared **on the way up**, not at teardown. Airplane
  mode lives in the AVD's userdata and outlives `emu kill`, and a session that ended in a crash or a
  closed terminal never reaches a teardown path at all.

- faeaae9: A viewer that reconnects now learns whether its device is on the network (#614).

  `network:state` is produced by the agent, and the relay replays only three things to a re-joining
  browser — so the network toggle had no value to render and would have shown a guessed position. The
  relay now asks the agent to re-read the device, from the same block that already asks for a
  keyframe, and the Android agent answers with an uncorrelated report.

  The relay asks only agents that announce `network-control`, so an agent without the feature — one
  predating this release, say — is never asked and a viewer never has to guess from a silence.

  Caching it in the relay would have been cheaper and wrong: the relay caches only what it can
  invalidate, and airplane mode changes when someone types `adb` in a terminal.

- df94718: Honour Full reset on Android: `handleDeviceBoot` reads `resetMode`, and the emulator is launched with
  `-wipe-data`.

  `-no-snapshot` was already there and is not this — it is a cold boot, which skips the snapshot and
  keeps `userdata`, so nothing wiped anything before. Because `-wipe-data` only applies at launch, an
  emulator that is already running is stopped and relaunched, the same answer iOS gives for `simctl
erase` refusing a booted device.

  Whether one is running is asked of the process rather than of adb, since adb reports an emulator that
  is still coming up as shut down, and a second emulator on the same AVD would race its lock file. With
  nothing running the launch is immediate; a running one is stopped first and launches once its process
  is confirmed gone.

  The probe holds both of those apart from a third state — the lookup could not run — which launches
  nothing at all. Neither does an emulator that will not exit. Proceeding in either case would report a
  Full reset that never happened: the relaunch loses the lock and exits unseen, and the survivor is what
  the agent finds and announces ready.

  The agent advertises the `full-reset` capability now, which is what puts the toggle on screen.

### Patch Changes

- 5e2fcc5: Split the network-control reason set so each member carries a remedy, and confirm that a simulator's rule is actually being enforced before reporting it offline.

  `unsupported-device` now means only what it says — the write was accepted, the read-back succeeded, and the device had not moved. Every other Android failure is `state-unconfirmed`, which a retry may fix. Two iOS members are new: `filter-unavailable` for a Mac that cannot take devices offline, and `enforcement-lost` for enforcement that stopped underneath a device that was already offline.

  On iOS the rule is now confirmed over XPC before the other layers are applied, and a request that cannot be confirmed is refused rather than half-applied — applying the app-facing layers alone tells an app it is offline while its requests keep succeeding. Enforcement is watched while any device is offline, so an outage that used to pass silently is reported instead of leaving a tester signing off on requests that succeeded.

  The dashboard says what to do per reason, stops offering a retry where a retry cannot help, and interrupts rather than re-colouring when a finished check has been invalidated.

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
  - @tapflowio/audiotap-helper@0.3.1

## 0.19.0

### Minor Changes

- e55371c: **Requires Node.js ≥ 22.** Node 20 reached end of life on 2026-04-30 and no longer receives security patches.

  Three declarations disagreed about what was supported, and none of them matched what was actually run. The manifests said `>=20.12.0`, the documentation said "≥ 20" — meaning 20.0.0 — and CI ran 20 while Docker ran 22 and the release job ran 24. There was also a band that was declared but unusable: every `undici` 7.x requires Node `>=20.18.1`, so 20.12 through 20.17 could not complete a development install regardless of what the manifests promised.

  The floor is now 22 everywhere, and 22 is a version that will be tested rather than merely claimed — CI runs the suite on both 22 and 24. That is the part that had been missing: `>=20.12.0` was declared for a year and never once exercised on 20.12, which is how it drifted below what the dependency tree already required.

  `tapflow`, `@tapflowio/flow-runner` and `@tapflowio/mcp-server` declared no `engines` at all and now do. `tapflow` is the package installed with `npm i -g`, so until now the CLI announced no Node requirement to the people most likely to need it.

  `tapflow doctor` moves with it and reports `Node ≥ 22 required` below the floor. Without that change it would have printed a green check on Node 20 while the package manifest called the same version unsupported.

  Node 22 is supported until 2027-04-30; Node 24 is the active LTS. Containers and the published image now run 24.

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

- c9bad6e: fix(android-agent): answer input acks from the dispatch, not from a proxy for it

  Every terminal input reported success for input that never reached the device, so `input:error` was
  unreachable. The acks were computed from proxies: a channel reference, a serial that resolved, or
  `state.touchHelper !== null` — which is effectively a constant, because that helper has no process to
  lose. Meanwhile the dispatch itself was fire-and-forget on all three paths, its promise discarded.

  This is the Android half of what #484 fixed on iOS, though not the same defect: iOS computed
  `dispatched` wrongly, Android threw the value away.

  - Acks now carry a reason. `input:done` means the input reached a live channel on a booted device;
    otherwise `input:error` says which of `channel-down`, `failed`, `unsupported`, `not-booted`,
    `no-session`, `malformed` or `no-gesture` it was. A single boolean could not express the new answers, and collapsing them would
    have reported `input channel not ready` for a perfectly healthy channel. `not-booted` and
    `channel-down` keep their previous wording, so the part that overlaps iOS stays symmetric.
  - `PointerControl` gains `isReady()`, because the two backends have nothing in common:
    `ScrcpyControl` writes to a socket and `write()` never throws for a dead peer, so local writability
    is the only signal it has; `EmulatorGrpcClient` rejects, and now also carries a deadline on input
    RPCs. Measured, an unreachable emulator rejects in 4ms on its own, so the deadline is there for a
    client that is connected but unresponsive — where it bounds our wait rather than undoing anything
    the emulator may already have applied.
  - The adb fallback stops swallowing its own failures, and says `unsupported` where it does nothing at
    all — pinch, which had three empty methods and answered success, and a button name it has no
    mapping for. It also answers `no-gesture` rather than a channel error for a terminal frame with no
    gesture behind it, which the viewer sends on any pointerup that did not start on the video. Buttons take this path on every backend, so it is the one that runs in production.
  - `input:key` reports whether it dispatched rather than whether it threw. Two branches deliberately
    send nothing — a Ctrl/Cmd chord outside copy/cut/paste, and any code with no character mapping —
    and both used to answer success.
  - A terminal input for a session this agent holds no state for now answers instead of returning
    silently. The relay only replies on an agent's behalf when the agent is _offline_, so nothing
    answered at all and the caller waited out its own timeout.
  - A key code or button name is looked up with `Object.hasOwn`, so a name arriving off the wire that
    happens to be a prototype member (`constructor`) answers `unsupported` instead of being dispatched
    as a keycode and answering `failed`.

  Callers that treat an `input:error` as fatal will see failures they did not see before, because those
  failures were previously reported as success: a `press_key` for a modifier chord, or for a key with no
  character mapping, now answers an error rather than silently doing nothing. Empty `type_text` is
  unchanged — it stays a successful no-op, matching iOS.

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

- c007606: Fix `ScrcpySession`'s spawned scrcpy server process crashing the whole agent (every device it manages, not just the one session) on an unhandled child-process `error` event — e.g. `spawn()` failing (`ENOENT`/`EACCES`) or `EPERM` from `kill()`. An `EventEmitter` throws an uncaught error when `'error'` fires with no listener attached, and no bootstrap-level `uncaughtException` handler exists to catch it. Adds an `.on('error', ...)` handler that logs instead, matching the pattern already used for every other spawned child process in the codebase (`EmulatorLauncher`, `EmulatorVideo`, ios-agent's `ScreenCaptureStreamer` and `KeyboardHelperDaemon`).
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
  - @tapflowio/audiotap-helper@0.3.0

## 0.18.0

### Patch Changes

- @tapflowio/agent-core@0.18.0
- @tapflowio/audiotap-helper@0.2.8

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

- eaa78ac: Fix the copy, paste and cut shortcuts on Android — they typed the letter instead.

  The key handler ignored the Ctrl/Meta modifier and typed the raw character, so pressing Cmd+C in the viewer entered a literal `c` into the app — copy, paste and cut all failed silently. A Ctrl/Cmd chord with C, V or X now maps to `KEYCODE_COPY` / `KEYCODE_PASTE` / `KEYCODE_CUT`.

  Any other chord with a letter — Cmd+A, for one — no longer types that letter either. A chord is a command, not text.

- eaa78ac: Fix missing Android audio in the dashboard, and the emulator's sound playing out of the agent Mac's speakers instead.

  On a fresh install the bundled `emulator-encoder` binary lost its executable bit, so spawning it failed and the agent fell back from the emulator's gRPC backend to scrcpy. Audio capture and the host-mute tap only exist on the gRPC path, so that fallback silently took both: the dashboard got no audio, and the Mac running the agent played the emulator's audio out loud.

  Only visible with the dashboard and the agent on separate Macs — on one Mac the local playback masked it. The agent now restores the bit just before spawning the encoder, so it self-heals however the bit was lost, and an install step sets it explicitly as well.

  - @tapflowio/agent-core@0.17.0
  - @tapflowio/audiotap-helper@0.2.7

## 0.16.0

### Patch Changes

- @tapflowio/agent-core@0.16.0
- @tapflowio/audiotap-helper@0.2.6

## 0.15.0

### Patch Changes

- @tapflowio/agent-core@0.15.0
- @tapflowio/audiotap-helper@0.2.5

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
  - @tapflowio/audiotap-helper@0.2.4

## 0.13.0

### Patch Changes

- @tapflowio/agent-core@0.13.0
- @tapflowio/audiotap-helper@0.2.3

## 0.12.0

### Patch Changes

- @tapflowio/agent-core@0.12.0
- @tapflowio/audiotap-helper@0.2.2

## 0.11.1

### Patch Changes

- @tapflowio/agent-core@0.11.1
- @tapflowio/audiotap-helper@0.2.1

## 0.11.0

### Minor Changes

- 2af1938: Add audio output (device → browser) for the Android emulator. Opt-in via `TAPFLOW_ANDROID_AUDIO=1` (default off keeps the video path unchanged). Emulator audio is captured over the gRPC `streamAudio` path and carried on a separate envelope codec that yields to video, so it never affects the existing stream; the browser plays it via Web Audio with a sound on/off indicator in the device info card.
- 6bd8ebe: Symmetric host-mute for Android (#341): the emulator's audio no longer leaks to the agent Mac's speakers.

  The macOS Core Audio process-tap helper is now a shared package, `@tapflowio/audiotap-helper` (moved out of `ios-agent`), used by both platforms — so android-agent depending on it is a clean direction (no cross-platform-agent dependency). On macOS 14.2+, android-agent holds a **mute-only** `.muted` tap on the emulator's qemu process, silencing its host output while gRPC keeps capturing for the browser — matching iOS's `muteBehavior=.muted`. The helper self-exits when qemu dies; below 14.2 / non-macOS it's a no-op (fall back to the Mac's volume). `tapflow agent start` / `start` now also prime the audio-capture permission when Android is selected.

  `ios-agent` keeps the same public API (`requestAudioPermission`/`isAudioSupported` are re-exported from the shared package); only the helper's internal location changed.

- 0c2b82c: Simulator audio output (device → browser) is now **on by default** for both iOS and Android. Opt out with `TAPFLOW_AUDIO=off` — one env for both platforms (`agent start --ios/--android` already selects the platform). The no-degradation contract (audio yields to video) keeps the video path safe whether audio is on or off.

  **iOS**: simulator processes are host processes, so tapflow taps the whole simulator's process tree with a Core Audio process tap (macOS 14.2+) — app audio + WebKit `WebContent` (web audio, e.g. YouTube in Safari) + system sounds, with no device routing, no dylib injection, no host-output hijack, on any signed build. The tap stays current as processes spawn and start/stop audio (process-tree polling + a Core Audio process-object listener); each simulator is isolated (no cross-bleed); the sim's own volume is reflected; and the host (agent Mac) stays muted so audio goes only to the browser. The audio-capture permission is primed at `tapflow agent start` — re-run it if browser audio is silent.

  **Android**: emulator audio is captured over gRPC `streamAudio`. Unlike iOS, the emulator also plays to the host Mac (it has no host-output-only mute) — use the Mac's own volume to silence it.

  Capture normalizes to 44100/Stereo/S16 and rides the existing `CODEC_AUDIO` transport. The capture runs in a small signed helper (`audiotap-helper`, iOS) launched via LaunchServices so it holds its own one-time audio-recording grant.

### Patch Changes

- 2af1938: Fix concurrent Android emulators sharing one video stream. Each emulator now launches on, and connects to, its own gRPC port (discovered from the running emulator's `.ini`) instead of a fixed `8554`, which collided when more than one emulator ran on the same Mac and made every session show the first emulator's screen.
- 3377bfe: Fix the package type entrypoint for npm consumers (#345). `exports.types` now points at the published `dist/*.d.ts` instead of `src/` — which isn't shipped in the tarball (`files` ships only `dist`/`bin`), so consumers couldn't resolve the package's types.

  The monorepo moves to **TypeScript project references** (each lib package gets `composite: true` + `references`, plus a root solution `tsconfig.json`). `typecheck`/`build` run via `tsc -b`, so workspace typecheck stays build-light (incremental, no manual dist build) while the published packages expose correct types from `dist`. No runtime or public API changes.

- Updated dependencies [6bd8ebe]
- Updated dependencies [3377bfe]
  - @tapflowio/audiotap-helper@0.2.0
  - @tapflowio/agent-core@0.11.0

## 0.10.0

### Patch Changes

- @tapflowio/agent-core@0.10.0

## 0.9.2

### Patch Changes

- Dedup agent re-register by machine id to remove duplicate "Stale" cards.
- Updated dependencies
  - @tapflowio/agent-core@0.9.2

## 0.9.1

### Patch Changes

- @tapflowio/agent-core@0.9.1

## 0.9.0

### Patch Changes

- @tapflowio/agent-core@0.9.0

## 0.8.2

### Patch Changes

- @tapflowio/agent-core@0.8.2

## 0.8.1

### Patch Changes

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

- Fix a crash when the scrcpy video stream is cancelled. The v0.6.0 socket-close cleanup could call `close()`/`error()` on an already-closed ReadableStream controller (after the consumer cancelled the reader), throwing `ERR_INVALID_STATE` inside the socket event handler. The stream is now marked settled on cancel and the close/error is guarded.
  - @tapflowio/agent-core@0.6.1

## 0.6.0

### Minor Changes

- Robust Android LAN streaming — keyframe-aware backpressure, on-demand IDR recovery, and idle-throttle prevention.

  - Android H.264 frames now carry the codec/keyframe flags in the stream envelope, so the relay's keyframe-aware backpressure preserves the reference chain under LAN congestion — it drops to the next keyframe instead of forwarding P-frames that tear. (`scrcpy send_frame_meta=true`; the public `stream()` contract is unchanged.)
  - On-demand IDR recovery for Android: the relay's `stream:request-idr` now resets the scrcpy encoder (RESET_VIDEO), resyncing fast instead of waiting for the periodic IDR — bringing Android congestion recovery to parity with iOS.
  - Agents hold a macOS power assertion (`caffeinate -i`) while connected so an unattended/idle Mac doesn't throttle the simulator/emulator. macOS-only; no-op elsewhere.
  - Fixed: the Android scrcpy stream now terminates on socket close, so the agent's pump and its timers no longer leak after a device shuts down.
  - Added: opt-in Android stream throughput metrics (`TAPFLOW_STREAM_METRICS=1`), matching the iOS agent.

### Patch Changes

- Updated dependencies
  - @tapflowio/agent-core@0.6.0

## 0.5.1

### Patch Changes

- c469362: Fix Android screen rotation on Android 15+ (API 35+). `AdbWrapper.setRotation` now uses `wm user-rotation lock` instead of the legacy `settings put system user_rotation`, which is silently ignored on newer Android (only a rotation suggestion appears). The bundled scrcpy server is upgraded 3.1 → 3.3, which fixes the locked capture-orientation direction (scrcpy #6010) that left the stream sideways after rotation on API 35+. Verified on API 34 and API 36 emulators.
  - @tapflowio/agent-core@0.5.1

## 0.5.0

### Patch Changes

- 7e4023a: fix(android): landscape rotation and recording via a locked stream + local intent.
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

- @tapflowio/agent-core@0.1.0

## 0.1.0-alpha.8

### Patch Changes

- @tapflowio/agent-core@0.1.0-alpha.8

## 0.1.0-alpha.7

### Patch Changes

- @tapflowio/agent-core@0.1.0-alpha.7

## 0.1.0-alpha.2

### Patch Changes

- @tapflowio/agent-core@0.1.0-alpha.2
