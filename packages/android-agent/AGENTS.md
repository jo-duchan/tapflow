---
type: rules
topics: [android, emulator, adb]
status: living
---

# android-agent — AGENTS.md

> Common rules: [AGENTS.md](../../AGENTS.md) | Full index: [INDEX.md](../../INDEX.md)

---

## WHAT

`AndroidAgent`: controls Android emulators/devices via ADB and streams H.264 video over two backends — **gRPC host-encode** (emulators, the default) and **scrcpy** (real devices, and the fallback when gRPC is unavailable). Runs alongside `ios-agent` on the same Mac.

It also toggles **airplane mode** per device (#607) — the Android half of the network control. Unlike iOS, the device has a radio, so `cmd connectivity airplane-mode` is the whole mechanism — but `AdbWrapper.setAirplaneMode` writes and then **reads back**, and the read-back is the load-bearing half: it is what produces `confirmed`, and an unconfirmed write is reported as unavailable rather than as success. An image that accepts the command and does nothing looks exactly like one that worked, until you ask. Once the setting is confirmed it **waits, at most 5 s, for the default network to follow** (`dumpsys connectivity`): measured, a network is back 2.1–2.3 s after airplane mode goes off, and an answer before that made the caller's next request fail (#1552). Every change and report on a device goes through one queue (`NetworkRequests`), each command on it is killed at 5 s so none resumes after a later change, and a boot clears a leftover airplane mode **before** `device:ready`, because the app is launched on that ready.

## HOW

- ADB commands are isolated in `AdbWrapper`, swappable with an `AdbRunner` mock in tests. **`inputText` fails without its text**: the text is in argv, a failed exec's message is the whole command line, and it would reach this agent's log and a flow's step failure — where the text can be a flow's secret.
- **UI tree** (`queryUITree` / `ui:tree:request`): `AdbWrapper.dumpUiHierarchy` runs **`bin/tapflow-uidump.jar`** through `app_process` — connected through the device's own `uiautomator.jar` (`UiAutomationShellWrapper`, by reflection) and writing `uiautomator dump`'s XML itself (`Dump.java`: the platform's dumper throws on a child that goes mid-walk while it works out `NAF`; that, `hint` and `drawing-order` are left out, as nothing here reads them), with the one difference that matters: the idle wait is 300 ms of quiet up to 1 s and **not fatal**. `uiautomator dump` asks for a second of quiet and fails after ten (`could not get idle state`), so on a screen that never settles — a running stopwatch, measured 2/2 — every selector step failed; the jar reads it in 2.0 s (4/4), and a still screen in 1.3 s instead of 2.05 s. 300 ms, not less: the framework spaces content-change events 100 ms apart, so a shorter window reads the gaps inside a transition as quiet (100 ms was 1.1 s on a still screen; 500 ms gave the gain back at ~2 s). The jar is pushed once per device per agent run, named by its content hash, and pushed again after a read that produced neither XML nor the marker (a wiped emulator comes back on the same serial without it); a failure inside the classes (another UiAutomation connected) is `ERROR`, falls back for that read only, and is not taken as unsupported. The jar runs under `timeout 4` so it and the fallback fit the relay's 15 s tree deadline; `exec-out` carries no exit status, so an image lacking those classes is recognised by the `TAPFLOW_UIDUMP_UNSUPPORTED` line and that device goes to `uiautomator dump` (still under the device-side `timeout 10`) from then on. A dump with no XML is an explicit `PlatformError`, never a silent empty tree. `uiTree.ts` parses the XML into the unified `UIElement[]` schema (agent-core); the screen size comes from the root node bounds, so landscape dumps normalize correctly without a `wm size` round-trip — **except when the root floats over the screen** (a dialog in front: its window is the dump's root, measured `[28,955][1052,1469]` on a 1080×2424 screen), when `parseTree` asks the screen's size (`dumpsys window displays` `cur=`) and `Reach.java` takes the windows' union as its basis. The two must agree: the reach answer is held against the tree's frames.
  - **Repeated reads share a connection, and only while the screen has not changed (#1531).** A new connection counts its 300 ms of quiet from its start, so polling a still screen cost ~330 ms a read; on the connection the last read left up (`dump-keep`, then `dump`) it is ~5 ms. That quiet is also the only thing keeping a read from answering mid-change, because Compose sends UiAutomation no events. So `AdbWrapper.dumpKept` connects anew within 600 ms of an action (`ActionClock`), and until two reads in a row have answered with the same screen, the second of them on a new connection. **Both rules are load-bearing, and loosening either still passes a flow suite, because the symptom is a pass**: `assertNotVisible` missed an error drawn 50–250 ms after a late result 98 times of 135 when a changed screen was answered from the kept read, and one drawn 350–650 ms after it 35 of 48 when a screen was trusted from its first answer (0 and 10 on `main`). Measure those delays again before changing them. Only `ui:tree:request` opts in (`keep`); any other caller connects for itself.
    - Everything but a dump lets go of a kept connection first, in the jar itself (`Focused.handle`), so no caller has to remember. A `reach` on it answered sooner and the tap after it was lost on a screen just coming up (4 of 60, against 0).
    - It is let go 2 s after the last read: nothing tells the agent a flow is over. `kept` is not `held` (a recording's hold, P4), whose windows are settled for a touch's hit; a recording starts its own. It is let go before `wm user-rotation` is written too: a UiAutomation connection puts back the rotation lock it found when it closes.
    - **A message the agent handles must be in `ACTION_KINDS`**, sorted into an action or not; `ActionClock.test.ts` compares the table with the `case` labels. An action ends when its reply goes out, so one that answers nothing and takes a while (`input:rotate`, `input:posture`) is handed to `track`.
  - **`rowLabel`, the title of an unnamed switch's row** (`rowTitle`), is what lets `turnOn: "Bold text"` reach a settings row, where the name is on a TextView and `android:id/switch_widget` has none. Only for a row that is for that one control: the nearest node that takes a touch (or the control itself, a Compose `toggleable`) with nothing else to press, check, scroll or type into inside. Never put into `label`: `tapOn` by the title would then match two. A row that fails the rule gets nothing, and the step refuses, so loosen it only with a dump that shows the row (measured shapes: settings, Compose `toggleable` / `selectable`; an alarm's card and a Compose `Switch` beside a text are left out on purpose).
  - **`secure` and `focused` (Flow Capture, #1125)** come from `password` and `focused`. `secure` is stated on every input (and on any node that says it is a password, whatever its class), so a missing one reads as unknown; a password node is kept even with nothing else to keep it. `focused` is set on an input (or a password node) only — a WebView or Compose host can report it beside the field inside it, and a button takes focus once a key event leaves touch mode. Measured (Pixel_6_tapflow, Android 14, Compose): the typed password field reads `text="••••••••" password="true" focused="true"`, and **the dump carries no `hint` attribute**, so `placeholder` stays absent on Android.
  - **Flow Capture's field, keyboard and typing (#1135)** go through the jar's `Focused` class, in the same queue. **Through a resident `FocusedServer` per device** (`FocusedServer.ts`): started on the first request over `adb shell` pipes (no socket or forward — nothing else can reach it, and the text to set stays out of argv), it answers in ~30 ms where a one-shot run takes ~1 s of app_process start; at 1 s a value read asked 600 ms after the last key arrived after the person's next input and was discarded, which lost typing at normal speed (Android E2E). It connects UiAutomation per request (`Connection.java`, not uiautomator's `UiAutomationShellWrapper`: from Android 16 the wrapper prepares the main Looper on every connect, which a process can do once, so the server answered its first request and failed every later one — field reads and sets, reach, hold), so a tree dump between requests connects as before and the app under test sees what it saw — except while a person is recorded, when it holds one connection (below). It ends when its stdin closes or after a minute idle. A request it took and did not answer within 2 s kills it before the queue moves on, and a set or IME action is then `failed`, never sent again (a set inserts at the caret); a read is asked again one-shot. A start that fails re-pushes the jar and leaves the device on one-shot runs for 30 s. `read` finds the focused node that is editable or a password by walking the tree (`findFocus(FOCUS_INPUT)` answers the Compose host view, measured), gives its value unless it is a password (`""` while a hint shows), and the input-method window's bounds and title from `getWindows()` — the title is the Gboard language (`한국어 (두벌식)`). `set` puts stdin's base64 text where typing would: at the caret, over the selection, so a select-all first replaces the whole value. It uses `ACTION_SET_TEXT`, which the keyboard's language and a Hangul composition in progress do not touch (measured on Compose, a password field and a WebView input); `adb input text` went through Gboard, which composed `dkssud` into `안녕`. The verdict compares the read-back: unchanged is `refused`, changed but not as asked is `transformed` (a mask, maxLength; it passes), and a password is judged by its bullet count. `input:type` falls back to `input text` only for ASCII where the jar cannot set anything (no field it can see has focus, or it cannot run), never for a password it declined to append to, which would put it in argv. `ime` presses the field's action (`ACTION_IME_ENTER`, Android 11+) for the `ImeAction` key code. Where the keyboard is (`ui:keyboard:request`) is `dumpsys window InputMethod` instead (~30 ms, outside the queue): `isVisible` and the touchable region, which equals the window's bounds. Ctrl+A (select-all) and Caps Lock (Shift+Space, which switches Gboard's language; the language-switch key code and Ctrl/Meta+Space are ignored) go through `input keycombination`, Android 13+. `device:keyboard-set` turns Shift+Space until the window title matches, so only while the keyboard is up (`keyboard-hidden` otherwise), and answers `unsupported` with no language named, since which one Gboard lists first cannot be read.
  - **Where a touch on an element lands (`ui:reach:request`, #1125)** is the jar's `reach` mode (`Reach.java`), through the same `FocusedServer`. Nothing on Android answers "which node takes a touch here", so it is read from the accessibility tree by rules each measured against a real tap on the sample apps (Compose and classic Views): windows by layer, each only where it takes touches (`getRegionInScreen`, Android 11+: the bounds are the box around that region, and Gboard's floating toolbar takes a strip at the side and one along the bottom, so the box held the app between them; `Hit` picks its window the same way), then the higher drawing order, a tie going to the later child (Compose reports 0 for every sibling and orders its children by z); the centre first, then a grid nearest the centre; clear when nothing but the element, its ancestors and descendants is above, and no descendant that takes touches is on top. A cover that is clickable or long-clickable is `occluded`; covers that take no touches in the tree are `unknown`, naming the cover, because a decoration lets the touch through and a scrim with only a touch listener takes it, and the tree tells them apart in neither. An element nothing listed at its point leads to (`no point of it could be read`) is asked about again, at most twice, within ~200 ms (`askUnreadAgain`): a screen just coming up is in the tree before its window is in the list, and a tap sent then was lost. One drawn outside its parent's bounds gets the same answer every time and pays for one more ask.
  - **What each recorded touch hit (Flow Capture record-time observation, P4)** is the jar's `hit` mode (`Hit.java`), through the same `FocusedServer`, and `TouchWatch.ts` turns it into the `capture:touched` iOS's app observer sends. Only for a boot the relay marked `observed` with `touchObservations`, as iOS, or a device an MCP holder armed with `capture:observe` (L6a; `AppObservation` starts and stops the watch for both, and arming again keeps it), and only for touches whose topmost window (by layer) is the app under test (`AppUnderTest`: the package last installed or launched here), so the launcher's, the status bar's and another app's dialog get no report; the IME over the app is `surface: 'keyboard'`. **A tap whose hit was not read is said, not only dropped**: `capture:missed`, to a relay that announced `touch-missed`, when the hit was late, unanswered or named no window; not for a touch that moved, was cancelled, was seen outside the app, or had no app under test, nor after a stop. A hit read late says nothing of where the down was, so one that reads as another app is still missed. **Every recorded touch does get a `capture:landed`** (#1214) for a relay that announced `touch-landings`, sent from the same hit as soon as it is in, never behind the previous touch's frame read: `landingOf` names the window — the app (its IME included), the home package, the permission controller as `alert`, a window that is not an application's as `system`, any other package as `other`, a keyboard over anything but the app as `other` with the keyboard's package (a launcher search must not read as the home screen, whose pictures the relay keeps). The hit's freshness rule is the report's, and nothing is sent while the app under test or the home package is unknown: either would turn a touch into another app's, and a leading `other` is how Capture finds the app. Accessibility events cannot carry it: Compose sends none to UiAutomation by design and never `TYPE_VIEW_CLICKED` for a finger tap (classic Views do, from `performClick`), and a bound AccessibilityService that would wake Compose costs it ~30 % (androidx a8752b71). So everything is read from outside the app:
    - **The element** is asked just after the down is sent, never on its path: `Hit` walks the branch under the point (drawing order, the later child on a tie, as `Reach`) and returns it raw; `touchObservation.ts` names it by `uiTree.ts`'s rules (role from the class, label = text else content description, id unless window decor, an input — its class, or an editable or password node — by id only), so the name is one the replay's tree has. Text of a field or a password never leaves the device. **`checked`** (was the switch on, before the touch changed it) is the deepest checkable node's state, unless a node inside it takes the touch itself; it belongs to the touch, not the element, since an unnamed switch is reported as no element. **`rowLabel`** is the title of an unnamed control's row: `Hit` sends the row's nodes (at most 64, whole or not at all) and `uiTree.ts`'s `rowTitle` picks the title, the same function as the tree's, since a replay looks the title up there; `uiTree.test.ts` puts every row through both. A row holding something editable gets none, its text having stayed on the device. No measurable cost to a hit (p50 26 ms with and without, Settings on Android 14). A disabled control, a radio button and a `CheckedTextView` get no `checked`: the touch does not flip them. Compose's `selectable` cannot be told from a switch, so `true` there can be an item a press leaves on. A touch on a Settings row's text has none, though it flips the switch. **A hit read after the up reached the app, or past a long press (400 ms), is dropped with its report**: it may have read the screen the tap made. **A machine's tap waits for its hit instead** (L6a): MCP and the flow runner send a tap's down and up back to back, so its up always beat the hit and no agent tap was ever observed (measured 2026-11-27: 0 of every instant tap; with the up held, 5 of 5, the tap answered in ~45 ms instead of ~8). The relay marks such an end (`RelayedTouchEnd.machine`, from the holder's `clientKind`, after the parse, so a browser cannot set it); on the gRPC channel the up is a step in the client's touch queue behind a gate (`TouchWatch.heldUp`, `EmulatorGrpcClient.holdUntil`) that opens when the hit answers or 250 ms after the down, whichever is first — a bound, not an ordering, kept under the long-press timeout so a tap on a slow device stays a tap — and the report and the landing judge the hit by when the up was let go, not when the end arrived (judged by the arrival, every held tap was still dropped). Only a tap: holding a flick's up reads as the finger stopping and loses the glide. Never a person's: a held up put a fast double tap's second down 1–2 ms after it, under the 40 ms an app counts as a double tap. A held up that failed on a channel a restart replaced is let go on the one that serves now, since the pointer outlives the client. scrcpy (no queue) and an older relay (no mark) do not hold. Replays on an observed session take each tap that much longer. That is why **the server holds its UiAutomation connection while a person is recorded** (`hold`/`release`): connecting per request left the window list empty or partial for 25–250 ms (p50 140 ms on Pixel_9_tapflow Android 14, 2026-11-18 — the list fills as empty, then the status bar alone, then the app), longer than a tap is held (80–150 ms); held, p50 14 ms. **A held connection keeps its node cache, and Compose sends UiAutomation no events to clear it**: measured, after switching tabs and back the hit still named the other tab's row. So every answer through it clears the cache first (`UiAutomation.clearCache`, API 34; before it the interaction client's, per connection on Android 13 by the connection's id, for the process on older), 30–45 ms a hit; the field reads benefit too. **A connection whose cache cannot be cleared is not held** (`hold` answers an error, and that server is not asked again): requests connect each time, and a touch whose hit comes late gets no report rather than a name from the screen before. From Android 13 the process-wide clear does not count, the cache being per connection. A hold whose setup fails after connecting lets the connection go. `hold` answers once the window list has held a readable app window unchanged for 120 ms (at most 400 ms, on up to three connections: on Android 9 some never list one), so the settling is not paid by a touch. **A tree dump goes through the server first** (`dump`, `TreeDump.answer`: one-shot p50 1306 ms; served ~340 ms per request, ~15 ms on a held connection between dumps, ~300 ms when a reach in between turned the windows back on; Pixel_9_tapflow Android 14), on its connection, held or not, so it lets nothing go. The windows flag is off for the dump — with it the dumper leaves out what another window covers (a tab bar under the keyboard), and the XML would not be the one-shot's — and stays off until a request that reads windows turns it on, since setting it back made the next dump wait out its quiet window. Only when the server cannot answer does `dumpUiHierarchy` take the one-shot way, release the hold for it, and hold again once dumps have stopped for 3 s — not after each, which a replay runs before every step, and not left to the 30 s ping, which made the first tap after a Match or a tree read pay the settling and go unreported (measured on the Compose sample); `hitTest` holds again a server that restarted. While held, nothing outside the agent can connect UiAutomation to that device (a developer's `uiautomator dump`, Appium), and Views apps see accessibility on (measured with one connection kept, m1: no frame cost on Compose, Views or React Native). A `ping` every 30 s keeps the server from its idle exit, so a touch after a pause does not wait ~1 s for app_process.
    - **`moving` and `acted`** come from one `dumpsys gfxinfo <pkg> framestats` read 0.85 s after the lift (a binder thread of the app, not its UI thread; ~40 ms on the host), on the device's CLOCK_MONOTONIC, which the agent maps its own clock onto from the hit's receive time (the least `rx − sent` seen). `moving` needs every sign — a fling (a release faster than Android's own minimum fling velocity, 50 dp/s, taken as 0.12 of the screen a second; a person's swipe slows before the lift, and a stricter bar missed every glide on the Compose sample) ended ≤ 3 s before, ≥ 6 frames in [down−150, down−10] ms, at most 3 from 50 ms after the down to the end of the verdict window (a list the touch stops stops drawing — measured, no frame after the down on a Compose LazyColumn — where a spinner or a shimmer draws on), and a scrollable node on the branch — since `true` drops the tap from the replay. Not observed on the adb fallback, which plays a gesture only once its end arrives. `acted` is `true` for ≥ 2 frames from the down to 0.8 s after the lift (m3: 6–53 for Compose and React Native controls), `false` for none where nothing on the branch takes touches, and unknown otherwise: the app already drawing before the touch, a tap inside the previous one's 0.8 s, a drag, a surface (web view, Flutter, a SurfaceView/TextureView), a full ring (120 frames) that no longer reaches back, or a View row's single redraw. A window that closes in answer takes its frames with it (an RN Modal): where something on the branch takes touches that reads unknown, where nothing does it can read `false`. Android's `true` means something drew — a dead button's ripple counts, the safe way: it is offered to be kept, never dropped.
    - **`tapCount`** counts a tap down within 300 ms of the last tap's lift and within 0.1 of the screen of where it went down (ViewConfiguration's double-tap timeout); **`seq`** counts touches per app process (the pid in the framestats header), so `openedTheApp` reads as on iOS; iOS counts every touch-down, so once a touch in the app may have gone uncounted (a late hit, unread frames, a cancelled gesture) `seq` is left out until a new process. A touch whose frames come from a process that drew nothing before its down (the app restarted in between) gets neither a count nor a verdict; where a full ring cannot say, the count is lost. A gesture cancelled outside the app loses nothing. The app under test is the one when the finger went down, and it changes only with an install or a launch that succeeded. The clock offset is the least of the last 16 samples, so a device clock drifting from the host's is followed. One report per gesture, once the verdict is in, where iOS sends the verdict as a second.
  - **The jar is committed prebuilt**, like `scrcpy-server.jar`: source in `uidump/src`, rebuilt with `scripts/build-uidump.sh` (javac + the SDK's `d8`). `bin/tapflow-uidump.source-sha256` records what it was built from, and `uidumpJar.test.ts` fails when the source changed without a rebuild.
- On emulator boot: `EmulatorLauncher.waitForBoot(serial)` — polls `sys.boot_completed=1`, bounded by
  `EmulatorLauncher.BOOT_READY_TIMEOUT_MS` (120s). Named and exported because a relay client that gives up
  first turns this agent's own answer into a bare timeout (#549); the relationship is held across packages
  by `scripts/__tests__/bootDeadlineOutlivesAgent.test.mjs`.
- **A boot this agent stops running is answered** (#526), with the same three rules as iOS — the reason is
  kept in `SessionBoots` by the boot that lost, the answer goes only to a request that carries a correlator, and a boot
  abandoned with no open control channel stays silent because the answer has nowhere to go. The shared
  vocabulary and prose live in `agent-core` (`bootAbandonMessage`) precisely so the two platforms cannot
  drift apart on what a tester is told.
  **Losing the relay mid-boot invalidates the boot here too, which it did not before.** Both agents clear
  `deviceStates` on reconnect, but a running `handleDeviceBoot` holds its own reference to one — so this
  agent used to finish, stand up a video stream and announce `device:ready` for a session that no longer
  exists. iOS has invalidated since its helper-leak fix; the reconnect path calls `SessionBoots.retire` itself rather than
  leaving it to `DeviceTeardown.endSession`, because this agent calls that cleanup from inside `handleDeviceBoot` and a
  boot that retired there would supersede itself.
- **Backend selection** (`pickAndroidBackend`): emulators (serial `emulator-*`) → **gRPC**; real devices → **scrcpy**. `TAPFLOW_ANDROID_BACKEND=grpc|scrcpy` overrides. On any gRPC failure (e.g. an emulator booted externally without `-grpc`), `SessionStream.start` falls back to scrcpy so streaming still works.
- **Which backend a new feature is designed for: gRPC.** It is the primary path — emulators stream through it by
  default since the 2026-06 host-encode work (scrcpy's guest software encoder topped out at 22–29 fps; gRPC + Mac
  VideoToolbox reaches ~59 fps). scrcpy stays for three things only: the **fallback** when gRPC is unavailable (an
  emulator booted outside tapflow without `-grpc`), **real devices** (the backend exists, but there is no user-facing setup guide and no supported setup), and
  the `TAPFLOW_ANDROID_BACKEND=scrcpy` override. Its standing is iOS JPEG's: it must not break, but a new feature
  owes it nothing beyond degrading with a reason. What exists today works on both: the viewer decodes and records
  (`MediaRecorder` on the decoded surface) the same way whichever backend streams. No
  input or automation feature depends on it — `PointerControl` is backend-agnostic, buttons and keys go through adb on
  every backend, and `mcp-server` / `flow-runner` never see the backend. Removing it is a separate decision (real-
  device support, and what the fallback becomes), not settled.
- **gRPC backend (emulator default)**: `EmulatorGrpcClient` connects to the emulator's gRPC endpoint (`-grpc <port>`, default 8554, unsecured localhost) and reads `streamScreenshot` RGBA8888 frames → `EmulatorVideo` pipes them (or, on emulator ≥ 37.2.12, only their size: the MMAP transport below) to the `emulator-encoder` Swift helper (Mac VideoToolbox: baseline, B-frames off, BT.709, force-IDR on demand), **bypassing the emulator's slow guest software H.264 encoder**. Mirrors the ios-agent VideoToolbox path so both platforms share one encode pipeline. The screenshot stream is frame-driven (no frames while static), so no static-skip is needed. `bin/emulator-encoder` is a committed prebuilt whose flags live in `build-emulator-encoder.sh`: after changing either that script or `src/emulator-encoder.swift`, run `pnpm --filter @tapflowio/android-agent build:emulator-encoder`, which rebuilds and records `emulator-encoder-shipped.json`. `scripts/__tests__/emulatorEncoderArtifactFresh.test.mjs` fails when the source or the script moved without the binary, or the binary without a record.
- **MMAP transport (gRPC, emulator ≥ 37.2.12)**: the frames skip Node. `EmulatorVideo` asks `streamScreenshot` for
  `ImageTransport{MMAP, file://…}`; the emulator writes each frame into a file the agent created (`os.tmpdir()`, `wx+`,
  0600, sparse at the box) and the reply carries only its size, which Node forwards as `[0x02][w][h]`. The encoder maps
  the same file (`--mmap <path>`), keeps only the newest of the size messages waiting, and copies each frame out with a
  memcmp check against tears. Measured with 3 emulators at native on 37.3.10: the event loop 86% → 5% busy, the two slower devices 15 → 19 fps; 2
  emulators, or the 1280 tier, kept up inline too. The worst event-loop stall in a 20 s block rose once (5.4 → 13.4 ms); a follow-up traced MMAP's stalls to the host waking processes late under CPU saturation, not to this path (streaming-latency-log, 2026-12-17).
  Four rules hold it up, each from a measured failure:
  - **Never 0×0, and never below 37.2.12.** Older emulators write the frame through an uninitialised pointer whenever
    the handle fails to open or map; a 0×0 request always does, and crashed the emulator within a second (upstream
    issue 537802959, fixed in 37.2.12). Native asks a 4096² box (`mmapBox`), which the emulator fits down to the panel.
  - **A silent failure is checked for, not assumed away.** 37.3.10 answers a bad handle (missing, too small, a
    symlink) with empty-pixel replies and no error. A sentinel at the file's head that survives the first frame means
    nothing was written; that, and any other failure before the first frame, retries inline once before scrcpy.
  - **An empty `image` is the normal MMAP reply,** so the stream skips inactive-display frames by their 0×0 size, not
    by their bytes.
  - **An emulator whose MMAP attempt fails before its first frame, or whose stream dies within 10 s of starting, is
    kept inline** for the agent's life, keyed by AVD — for the version the gate gets wrong. A transient failure costs
    that AVD the transport until the agent restarts, which is the price of never retrying a heap-corrupting one. `TAPFLOW_ANDROID_MMAP=0` turns the whole path off.
- **scrcpy backend (real devices + fallback)**: `ScrcpySession` → `ScrcpyVideo` pushes the scrcpy server to the device, runs it, and receives an H.264 Annex B stream over TCP. Two connections in order — video socket (1st) + control socket (2nd) — before the server begins streaming. `ScrcpyControl` keeps the control socket open. Pin `OMX.google.h264.encoder` (pure software) on a `google_apis/arm64-v8a` (android-34) image — the config it was verified on, not re-verified on the android-35 image `tapflow setup android` installs; the default `c2.android.avc.encoder` (Codec 2.0) shows silent stalls under GPU load that the pump can't detect, and `google_apis_playstore` is untested (see `contributing/android-video-streaming-diagnosis.md`). This guest-encoder constraint applies to scrcpy only — the gRPC path never touches it.
- **Touch** (`PointerControl`): a backend-agnostic pointer interface satisfied structurally by both `EmulatorGrpcClient` (gRPC) and `ScrcpyControl` (scrcpy) — identical method shapes (sync for scrcpy, async for gRPC), so input handlers stay backend-agnostic. Falls back to `AndroidTouchHelper` (`adb input tap/swipe`) when neither video backend is active — and for **buttons on every backend**, which makes it the adb path that actually runs in production. `adb input tap` has no duration, so a touch held past `HELD_TOUCH_MS` without moving is replayed as a same-point `input swipe` lasting as long as it was held — adb's long press. Sending it as a tap answered a flow's `longPressOn` with `delivered` while the app saw a tap. The hold is replayed after the end arrives, so its ack comes that much later; both clients wait the hold on top of their ack window.
- **Cancel** (`input:touch:cancel`, #1115) goes through `SessionInput.closeGesture` like an end, so the record is gone before anything awaits and the client's end that follows finds nothing. Per backend: **gRPC** has no cancel in its touch API, so `EmulatorGrpcClient.touchCancel` marks the slot a palm with a raw evdev event (`streamInputEvent`, `ABS_MT_TOOL_TYPE=MT_TOOL_PALM`), which Android's input reader turns into `ACTION_CANCEL` (Android 11+), then releases it and puts it back to a finger — one unit on the touch queue, the release sent even when the palm is refused, and a failed put-back redone before the next press (a slot left a palm cancels every later touch while each is acked delivered). Measured on a Pixel 6 (Android 14). **scrcpy** sends `ACTION_CANCEL` then `ACTION_UP` (its server forgets a pointer only on an up; not measured on a device). **adb** drops the accumulated gesture, so nothing is replayed.

### Input acks answer with a reason, and the three paths fail differently

Terminal inputs used to ack on a proxy — a channel reference, a serial that resolved, or `state.touchHelper !== null`, which is a constant because that helper has no process. Every one of them reported success for input that never reached the device. The acks now answer on what the dispatch reported, in the vocabulary of `inputOutcome.ts`.

One interface, three unrelated failure signals — this is the part that is easy to get wrong:

| path | dispatch | how failure shows | client-side cancellation |
|---|---|---|---|
| `EmulatorGrpcClient` | promise, **one touch call at a time** | rejects; input RPCs carry a deadline | yes, of *our wait* — see the caveat below |
| `ScrcpyControl` | `socket.write()`, returns `void` | **nothing**. `write()` does not throw for a dead peer, so `isReady()` (`socket.writable`) is the only signal | n/a |
| `AndroidTouchHelper` | `adb shell input …` | promise rejects | no — the child is not killed |

Measured against a killed emulator: the gRPC RPC rejects in **4ms** with `14 UNAVAILABLE … ECONNREFUSED`, so an unreachable emulator answers on its own and the deadline never comes into it. `isReady()` stays `true` through that, because for this backend it only reports "we closed it"; the rejection carries the rest.

**What the deadline does and does not buy.** It cancels *our* call, not a request the emulator already applied. Since an unreachable emulator rejects immediately, the only case the deadline actually fires in is a client still connected but not responding — and there we cannot know whether the input landed, so a caller that retries on the error can double it. That is the same hazard that argued against bounding the adb path; it is accepted here only because the window is much narrower (1500ms of silence from a connected emulator, versus every stuck `adb` call). If it turns out to matter, the answer is a distinct outcome meaning "unknown, do not retry", not a shorter deadline.

**Touch calls are serialised, so the deadline adds up.** Each touch event is its own unary call, and the emulator does
not take concurrent calls in the order they were sent — measured: right after an app install a tap's up overtook its
down, the kernel dropped the up, and the touch stayed pressed. `EmulatorGrpcClient` therefore sends each touch call once
the one before it has settled. Two consequences. On a connected emulator that does not answer, the worst wait is the
queue depth × 1500ms, not 1500ms: a tap's ack comes after about 3s, past MCP's 2s window, and a swipe's after its moves
too, so those callers see an unanswered input rather than `failed`. And "settled" includes a call our deadline gave up
on, which the emulator may still apply later — the order holds for answered calls, not for abandoned ones. A dashboard
drag sends a move every 16ms, so an emulator slower than that per call builds a backlog behind the drag; coalescing
queued moves would bound it, and is unmeasured and undecided.

- **`isReady()` is not a liveness probe.** `socket.writable` is a local-end flag: it goes false after our own destroy, after a FIN (`allowHalfOpen` defaults false, so node ends our writable side), or after an error was already observed. Edge-triggered and one turn late, so the first input after a silent death still reads ready. It cannot see a live socket whose guest stopped consuming. The ack promises delivery, not landing, so that is consistent — do not read more into it.
- **The adb path is deliberately unbounded.** Racing a timer would not help: the child cannot be killed (`bounded()` records why — killing `input` mid-write can leave the guest worse off), so a timeout would answer failure while the input was still on its way, invite a retry, and land it twice. Unbounded means a wedged guest produces no ack and the caller falls back to its own timeout, which is what happened before this change. One child per input the user actually made is the honest ceiling.
  Measured on a booted emulator (Pixel_6_tapflow): **86ms for the first tap** — it pays the `wm size` lookup, cached after — and **26–29ms steady state**. That is 23× under the MCP client's 2s window on the worst measured call and ~70× on a warm one, so a bound could only ever fire on a guest that is genuinely stuck, which is the one case where firing does harm.
- **The vocabulary is not identical to iOS's, and only part of that is a decision.** A *decision*: `unsupported` for an unmapped button, because iOS's unmapped case means the device genuinely has no such button (#484) while ours means we do not know the name. **Not** a decision, and no longer a difference: `no-session`. iOS's four terminal handlers used to `break` silently on a missing state — that was an asymmetry, closed in #490, and both sides now answer it as `channel-unavailable`. `channel-down` is still narrower on this side than on iOS's, because the situations iOS folds into it get their own reasons here. `not-booted` and `channel-down` keep their exact wording for the meanings that do overlap. Android also answers `failed`, `malformed` and `no-gesture`, none of which iOS distinguishes.
- `stream:request-idr` (`SessionBackend.requestKeyframe`) writes to the same control socket with no check. It is not an ack surface, so it was left alone — but it shares `isReady()`'s limits.
- **Downscale**: the gRPC encode size is capped by `TAPFLOW_ANDROID_MAX_SIZE` (or the cross-platform `TAPFLOW_MAX_SIZE`); the per-session tier (native / 1280 / 1000) comes from the viewer context. 16-aligned so H.264 macroblock cropping doesn't show padding on the WASM decoder.
- **Metrics**: `TAPFLOW_STREAM_METRICS=1` logs the throughput baseline (`stream metrics … fps/KB·s/drop`, every 5 s); gRPC capture fps is set by `TAPFLOW_ANDROID_FPS` (default 30). Full instrumentation surface and the user-facing tuning knobs are in [`contributing/measurement.md`](../../contributing/measurement.md).
- AVD name is the stable key for `Device.id` (`"avd:<name>"`). ADB serial is kept only in the internal `serialMap`.
- SDK binaries resolve through `sdk.ts`: `ADB_PATH` (adb only), then `ANDROID_HOME`, `ANDROID_SDK_ROOT`, the standard macOS/Linux SDK directories, then `PATH` — the SDK candidates `tapflow doctor` uses, so an SDK doctor finds is one the agent finds (#903). Not the same order: doctor's `resolveAdb` tries `PATH` first, so with two adbs installed the two can name different ones. Nothing found → a `ValidationError` naming `ANDROID_HOME`, and `listAvds` says so once instead of reporting an empty list silently.
- Apple Silicon Mac: `system-images;android-35;google_apis;arm64-v8a` image required — the level `tapflow setup android` installs (`AVD_IMAGE_API` in the CLI's `setup.ts`).

### Rotation turns the emulator's body (gRPC), and a touch names the picture it is in

An emulator streaming over gRPC is drawn **as its body is held**, the iOS model: `AndroidChrome.bodyRotation`
says how far the body is turned clockwise, and Rotate turns the body. scrcpy (real devices, the fallback) keeps
the portrait/landscape toggle and never sends `bodyRotation` — its frames are the natural panel.

- **Measured, and what the design rests on** (Pixel_9_API_36, Pixel_9_Pro_Fold_API_36, `-read-only`):
  `adb emu rotate` turns the body a quarter **clockwise**, relative; the gRPC frame follows within 53 ms, even
  on a portrait-locked screen; that frame is the device *as held* (body a quarter clockwise: frame (0,0) is the
  screen's (0,1)); `SkinRotation` `REVERSE_LANDSCAPE` is that quarter, so `bodyRotation = 360 − SKIN_DEGREES`;
  folding does not move the body; the Fold AVD boots with its body already a quarter round.
- **Read before every turn, confirm every step** (`DeviceRotation.turnBodyTo`): the console accelerometer
  (`readBodyRotation`, no gRPC needed) says where the body is, `emu rotate` runs the needed number of times,
  and each step is read back. A remembered start is #910's shape; a lost step is put right by the next read.
  `SessionScreen.body` is whichever came last of that read and a frame's skin.
- **Touches stay in the display's space unless they say otherwise.** MCP's `tap` divides by `adb screencap`
  (the display), flows tap uiautomator bounds (the display), and older dashboards send the display, so a point
  with no `space` goes through `toDevicePx`'s `toNaturalPoint(rotation)` as before. A first design inverted
  every point by the skin and would have moved every one of those taps.
- **The dashboard's body mode sends the frame's own point, marked `space: 'frame'`** (`fromFrame`). The agent
  turns it by the newest frame's skin (`SessionScreen`'s `latestFrame`), which follows a turn within a frame, rather than
  by the chrome's correction, which follows 0.6–3.6 s later. Turned in the dashboard by that correction instead,
  a touch in that window landed a quarter off, so the dashboard dropped them, and the tester felt input stall
  after every turn. `fromFrame` turns by `skin − rotation` and `toDevicePx` by `rotation`, so the two compose
  to the skin and the lag of `rotation` cancels on the channel path too.
- **No `wm user-rotation lock` on this path** — not on Rotate, not on a foldable's boot, not carried across
  a fold (`DevicePostures`). The lock is what kept apps from following the body. Earlier versions wrote one
  and a lock tapflow wrote cannot be told from one a person chose, so `DeviceRotation` frees it **once per AVD**
  (`RotationLockMemory`, a marker beside the AVD; never the real AVD directories under vitest). The toggle on an
  emulator streaming without gRPC still writes a lock, so writing one **forgets** the AVD (`DeviceRotation.lockWritten`) and the
  next gRPC session frees it again: that lock is tapflow's, not a person's.
- **A `direction` never takes the toggle.** Only a viewer drawing the body sends one, and it can arrive with no
  gRPC client — a stream restarting, a step queued behind a turn that outlived its session. The body is turned
  through the console then (no gRPC needed), and a device with no body ignores it; answering with the toggle
  wrote `wm user-rotation lock 3`.
- **Who stands the body up**: a boot that started the emulator (`launched`) and a run (`runReset`), console
  only and ahead of the backend split, so an emulator that falls back to scrcpy starts upright for its
  toggle too. Any other session joins the body where it is held. Real devices keep `DeviceRotation.uprightOnBoot`.

### An entry point with no session refuses rather than choosing

The members that take no session id — `screenshot`, `installApp`, `launchApp`, `queryUITree`,
`stream`, the three touch methods, `openUrl`, and `NetworkControlCapability`'s two — go through
`soleLiveOrNone()`. It **throws when more than one device is live**, naming the count.

`IOSAgent.soleOf` has done this since #607 and its comment carries the reason: *"Refusing beats
guessing: this interface has no way to say which device is meant, and picking one silently is the whole
defect being fixed here."* This class did not, and eleven members each took
`deviceStates.values().next().value` — the entry the relay happened to register first — because each was
written from the one above it. For a read that answers about a device nobody asked about; for
`setNetworkOffline` it takes a device off the network while somebody else is testing on it (#617).

**Liveness is `adb` reporting the emulator attached, and ownership is what narrows it.** `deviceStates`
holds one entry per *registered* AVD and a Mac reports every AVD it has, so registration is not
liveness — but neither is having a serial, quite: `AdbWrapper.listDevices` syncs that map from
`adb devices` on every call, so a developer's own emulator is in it too. (`IOSAgent.soleDeviceState`
says this map is "only populated on launch"; that is wrong, and it is the claim this change was first
written on.) `ownedDevices` records the AVDs tapflow launched and is preferred when more than one is
live, so the common desk — your emulator plus a tester's — resolves instead of refusing.
`IOSAgent.soleLiveDeviceState` narrows the same way, after a version that did not made every caller
refuse on a two-simulator desk.

Two things stay as they were, deliberately:

- **`sessionId`** still takes the first entry. A read's worst case is naming the wrong device, and it
  answers *before* a device is chosen — refusing would make "which session am I on" an error on a
  healthy two-emulator Mac. `IOSAgent.sessionId` is identical.
- **Absence stays a no-op for the touch methods.** They have always been silent without a device, and
  `touchStart` returns `void` so a throw is the only signal it could give. `soleLive()` is the variant
  that demands a device; `soleLiveOrNone()` is the one they use.

**Ambiguity is an error even for input, and there this class diverges from iOS on purpose.**
`IOSAgent.liveDeviceState` returns `undefined` when it cannot choose, so a tap on a two-simulator desk
silently does nothing. Silence is the failure mode this repo keeps removing — a tester taps, nothing
moves, and no channel says why. `touchMove` was made `async` for the same reason: it declared
`Promise<void>` and could not throw before, so a caller that wrote `.catch()` on that signature would
have been broken by the one path this change added.

**None of this touches the wire path.** Anything carrying a session resolves through
`deviceStates.get(sessionId)` and always has — the browser names its session on every message.

`scripts/__tests__/agentEntryPointsRefuse.test.mjs` holds it for the twelfth member, and names the one
exemption rather than pattern-matching it, so the next exemption has to be a decision.

### A screenshot reply names what was produced, never what was asked for

`screencap -p` produces PNG and takes no format argument. A JPEG request is converted here with macOS's own
`sips` (`screenshotJpeg.ts`, quality 85; a run asks for JPEG since a large screen's PNG went past the relay's 5 MB
cap), in a temp directory of its own, under a 3 s timeout; anything that fails — no `sips` off macOS, a timeout,
output that is not a JPEG — answers the PNG, as `png`. A warning `screencap` writes ahead of the image on a
multi-display device (#1118) is cut first. The request's `format` stays a **preference**; only the reply
describes an outcome (see `ScreenshotRequest` in protocol).

Echoing the request is #508: the relay writes that field into the HTTP `Content-Type`, so PNG bytes went
out as `image/jpeg`, and `mcp-server` picked a JPEG parser for the dimensions it hands the LLM as
`tap`'s divisors. The type system cannot see it — `'png' | 'jpeg'` is correct on both sides — so the
test that pins a jpeg request to a `png` answer is the whole enforcement.

### Mapping internal reasons onto the wire

`inputOutcome.ts` keeps this agent's seven internal reasons; `wireReason()` maps them onto the closed
set in `@tapflowio/protocol`. One collapses, and it is recorded rather than assumed:

- `no-session` → `channel-unavailable`. The consumer's move is the same, and promoting it to its own
  wire reason would add a surface whose reachability is disputed — `sessionRebind.test.ts` records
  that a restarted agent is re-seeded from `agent:registered`, though that message carries one entry
  per *device* while one device can now sit behind two sessions. iOS answers the same way, so the two
  agents no longer differ here.

`no-gesture` passes through rather than collapsing into `malformed`, which was the first attempt: its
advice differs. `malformed` tells a caller to fix the call and never retry; a terminal frame with no
gesture behind it is well-formed on a channel that may be healthy, and the caller's move is to open a
new gesture. iOS reaches the same reason by a different route (its gesture-ownership guard).

**This agent produces no `channel-starting`.** iOS has a measured window where its helper is up but
not yet injecting; here a path either has a channel or does not. Written down so the gap is a fact
about the platform rather than an oversight.

### The device list is re-read every 30 s (#1085)

Same mechanism as iOS (`DeviceListWatcher`, `OfferedDevices`), with one Android rule: **the re-read uses
`AdbWrapper.peekDevices`, never `listDevices`.** `listDevices` syncs `serialMap` from `adb devices`, which is how a
boot learns the serial of the emulator it launched; a re-read every 30 s must not move it under a boot. Every adb call of a
re-read is bounded (`execBounded`, 10 s), unlike the boot path's: the watcher runs one read at a time, so a call
stuck on a wedged emulator would otherwise stop every later re-read. Each AVD's
config is read once per connection (`OfferedDevices`): its form factor, and its version from the system image
(`osVersionFromConfig`), so an emulator that is not running is grouped by version too. A running emulator's
`getprop` answer wins.

**An AVD adb did not place is `shutdown` only when no emulator process holds it** (#1410). The relay takes a re-read's
status, and a `shutdown` for a running emulator would let a lease take it and reset it. adb alone cannot rule that
out: it can keep a crashed emulator's `offline` line until its server restarts, and it does not list an emulator
started outside tapflow until that one is up. So each re-read runs one `pgrep -lf qemu-system` (`runningAvds`,
bounded, asynchronous) and reads each line's whole AVD argument, `-avd Name` or `@Name` (`emulator @Name` reaches qemu
in that form, measured): an AVD no process holds is `shutdown`, one a process holds is `unknown`. Only exit 1 means
none is running, and a qemu line naming no AVD makes the whole answer "cannot tell". **The process read comes after
the adb read**: an emulator adb listed was running when adb read, so a later process read finds it. **All of this holds
only while the processes can be read.** When they cannot, the adb-only rule from before applies: `unknown` for the off
AVDs while adb is unsure, otherwise `shutdown`, including for an emulator started outside tapflow that adb does not
list yet. `probeEmulator`, which Full reset
and the audio tap ask, takes the `@Name` form too: without it an emulator started that way read as gone. When the processes cannot be read, a read that could not
place every emulator says `unknown` for the AVDs it found off, as before. Measured on a MacBook (2026-12-11): the
`pgrep` takes 10–20 ms with 789 processes, and with a crashed emulator's `offline` line left behind the relay listed
the AVD `shutdown` at the next read.

App logs use `adb logcat --uid=... -v raw` after a successful app launch, so a process that reuses the launched PID
cannot leak another app's logs. Capture is skipped when another installed package shares that UID. The launch reply is
sent before UID and process discovery; those lookups use bounded ADB calls and stop after five seconds. Once capture
starts, the stream checks that the UID remains unique to the package and has a live process once a second, then stops
if either condition fails. `SessionAppLogs`, one per `DeviceState`, owns the stream; install, shutdown and disconnect stop it, while a
generation check prevents stale discovery from reviving a retired stream. Each chunk carries its launch request ID so
the viewer drops delayed output from an older launch. The agent starts capture only when the relay advertises
`'app-logs'`.

## HOW NOT

- Do not hardcode the ADB or emulator path, or read `ANDROID_HOME` directly — call `getAdbPath()` / `getEmulatorPath()` from `sdk.ts`.
- Do not run ADB commands before confirming emulator boot is complete.
- Don't switch to `google_apis_playstore` AVD images without testing — untested, with historical H.264 encoder crashes (odd-width capture). `google_apis` is the verified image. (scrcpy path.)
- Do not revert the scrcpy `video_encoder` to `c2.android.avc.encoder` — it has shown silent stalls / encoder errors under GPU load; the pinned `OMX.google` software encoder is the tested one.
- Do not open only the video socket in `ScrcpySession.start()` and skip the control socket — violates the scrcpy protocol and the server will not start streaming.
- Do not break the `PointerControl` / `AndroidTouchHelper` interfaces to add low-latency touch — replace only the internal implementation. (Both did gain members for input-ack truthfulness — `isReady()`, and outcomes instead of `void` — which is a different reason and is documented above.)
- Do not pollute the `agent-core` `DeviceAgent` interface with Android-specific methods.
- Do not add a timer, a poll or a recursive `setTimeout` loop, or another process to one that exists, without its entry in [periodic-work.json](../../contributing/periodic-work.json): a marker, what one run starts, and for an always-on one the budget line. A test holds the file to the code: [periodic-work.md](../../contributing/periodic-work.md).
- Do not run a child process synchronously on a timer or a poll (`spawnSync`, `execFileSync`); the resource report did, every 5 s. `EmulatorLauncher.probeEmulator` still does while a wipe settles: [agent-event-loop-blocking.md](../../contributing/agent-event-loop-blocking.md).
- Do not "correct" stream colors toward the Android emulator window (e.g. patching SPS VUI `transfer_characteristics` / colour metadata). Verified 2026-06-02 (scrcpy stream; the gRPC path also encodes BT.709 / limited-range): the stream is correctly signaled and the browser renders it faithfully — tapflow stays **closer to the design source** while the emulator window **over-saturates**. Measured flat `#FF8000`: source G=128 → tapflow G=119 → emulator G=108 (black/white/pure-RGB identical across all three). This fidelity is intended; see `docs/troubleshooting/android-emulator.md` (#colors-look-different-from-the-emulator-less-saturated).
