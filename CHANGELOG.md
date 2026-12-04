# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- **Maestro flows can be converted into tapflow flows.** `tapflow flow import --from maestro .maestro/` writes each Maestro flow to `.tapflow/flows`, with `runFlow` subflows and fixed-count `repeat`s inlined and `${NAME}` values filled in. Typed text that is a whole `${NAME}` becomes a secret, so a password typed that way is never written down; text written out in the flow is converted as it is. Every flow gets a report in `.tapflow/import/` that lists what converted, what was left out because tapflow already does it, and every gap, such as `takeScreenshot`, a conditional `runFlow` or an `optional` tap, with its file and line. A flow with a gap is not written at all, so a converted flow never passes without an assertion it lost. Selectors are converted to match no more than Maestro's did: text matches the whole label exactly, and `index` and negative assertions that could pass falsely are gaps. Nothing runs during the import and no relay is needed.
- **An AI agent can save what it did on a device as a flow (MCP Flow Capture).** Connect with `connect_device` and `capture: true`, use the app with the usual tools, then call `list_captured_steps` to see the numbered steps and `capture_flow` to choose the range, the steps to leave out, what to check after a step, and names for typed passwords. tapflow names each step by the element the agent tapped or what the touch hit, resets the device as `tapflow flow run` does, and replays the flow. It returns the YAML only if that replay passes, with a comment at the top that lists what was left out and which steps are fragile. Text typed while capturing is treated as a password unless the field was read as plain text, and `type_text` no longer echoes it back. The capture stays in the MCP server's memory and is dropped an hour after the device is released. Observing what a coordinate tap hit needs the relay and agents from 0.34. With an older relay or agent, such a tap is named from the screen read before it.
- **App logs are visible in the QA session.** The agent streams the app's native output into the viewer below the FPS and status indicators, however the app was opened: with **Launch**, from its icon on the home screen, or again after a crash. The session keeps one log, as Android Studio's Logcat does: a line such as `── App started (pid 4521) ──` or `── App exited (pid 4521) ──` separates each run, so a crash's last lines stay above the relaunch. Only an install and a clear state empty it; reconnecting keeps it, and a device that came up from off is marked `── Device restarted ──`. Logs go only to a person holding the device, never to an MCP client or a flow run, and yield to browser backpressure; the viewer batches updates per animation frame. Seeing a log for an app opened without **Launch** needs the relay and the iOS or Android agent from this release; with an older agent the log follows **Launch** as before. A dashboard tab opened before upgrading the relay shows no logs until it is reloaded. The viewer keeps about the newest 50,000 lines (fewer when lines are very long) and draws only the ones in view, so a chatty app does not slow the device's video. While you are scrolled up, the line you are reading stays put as new lines arrive and the oldest are dropped, and **Copy** takes every line the viewer holds.
- **`tapflow setup android` works on Windows without Android Studio.** It reuses a JDK 17+ or installs Temurin 21 (through winget, or a checksummed zip from Adoptium when winget is missing), downloads Google's command-line tools checked against Google's own manifest, installs only the SDK packages that are missing (retrying a dropped download up to three times), and creates the same `tapflow-*` emulators as on a Mac. An SDK that Android Studio left behind is extended, not replaced. It ends by saying whether the emulator has hardware acceleration and, if not, what to turn on in Windows. It needs no administrator rights and turns on no Windows features. When it installs SDK packages, it adds `ANDROID_HOME` and the SDK's tool folders to your user environment, and leaves any `%VARIABLE%` entries already in your user PATH as they are. The Android Emulator does not run on Windows on Arm, so on such a PC setup says so and downloads nothing. Windows is community-supported and not tested by the maintainers.

### Changed

- **The dashboard names an AI tool driving a device an "AI agent".** A device in use reads **AI agent is driving it** instead of **Coding agent is driving it**, and the watch page names it the same way, matching the docs.
- **An AI agent makes new flows by capturing them.** The MCP testing guide now tells an agent to capture a verified path with `connect_device` `capture: true` and `capture_flow`, and to keep the flow `capture_flow` returns: its replay on a reset device is its check, as Verify is for a capture you make in the dashboard. Writing YAML by hand is for repairing a flow or adding a step a capture cannot record, and such a flow is kept only after it replays twice. While capturing, `list_captured_steps` offers only what a step brought on screen (or everything, marked as already shown, when it brought nothing new), and `type_text` says which field it typed into without the text. `connect_device` with `capture: false` ends a capture, so an edited flow can be replayed. An iOS tree read while the app is still starting now says to read again.
- **`tapflow flow run` keeps its screenshots as JPEG, and the Flow Runs page says when one was not kept.** A run asks the device for JPEG: a large screen's PNG (an iPhone Air on a map, 5.4 MB) went past the relay's 5 MB limit, and the flow's card showed nothing where its screenshot should be. The same screen is about 1.3 MB as JPEG. The Android agent now makes JPEG with macOS's own `sips` when asked, and a run's failure screenshot in the artifacts directory is named `-failure.jpg` when it is one; adjust a CI step that collects only `*.png` from there. When a screenshot is still not kept, the card says why: over the limit, not an image, the relay's disk full, or the device did not return one. Showing the reason needs the relay from this release, and "did not return one" also this release's `tapflow`.
- **The session watch page no longer shows Back to App Center when the watch ends or is refused.** A watch is opened from an agent's link or from a running flow run, not from App Center, so the button took nobody back to where they came from. The browser's back and the side menu do.
- **Touches look the same everywhere the dashboard draws them.** Your own pointer in a QA Session, an AI agent's taps and swipes on the session watch page, and Flow Capture's Match and Verify replays and step pictures now share one look: white in a QA Session, blue in Flow Capture and on the watch page. A disc sits where the pointer is, a press tightens it, and a drag splits into a faint disc where it started and a smaller dot under the finger, joined by a line, held for a moment after the lift. Each mark has a light border and a thin shadow, so it stays visible on a white screen as well as a dark one, and the dot under the finger slightly blurs the screen beneath it. A drag is drawn only once it is sent as one, so a tap that moved slightly still shows as a tap. Holding Option shows a pinch's two fingers before you press. The watch page's blue cursor no longer stays at the last tap or glides to the next; each touch is drawn as it arrives. A QA Session recording shows the same marks as the page.
- **A pinch is drawn with its two fingers on the session watch page and in Flow Capture**, where it drew nothing: each finger from where it went down to where it lifted, over the pinch's own length. On the watch page a swipe also moves over its own length, and a long press stays pressed for as long as it was held. Taps and swipes from someone using an emulator turned in the hand are drawn where they landed rather than a quarter turn away. Drawing a pinch needs the relay from this release.
- **A flow's video on the Flow Runs page draws the touches the runner sent**: taps, swipes, pinches and long presses, in blue, where the runner sent them and at the moment it sent them. Seeking back shows a touch again, and pausing holds it. Only videos recorded by a runner from this release have touches.
- **The mouse pointer stays visible over the device on the session watch page and in a flow's video.** It was hidden there as it is in a QA Session, where a touch disc stands in for it, but those pages take no input and show no disc.
- **Flow Capture shows in Edit which steps were not compared.** When Match stops on a screen that is mostly different and you choose Continue anyway, that step is not compared again in later Matches of the same capture. Edit now marks it **fragile** and says its screen was not compared, so a flow that was waved through no longer looks as checked as one that matched. A step already fragile for another reason shows both reasons.
- **A tap Flow Capture left out before Match can be put back.** Flow Capture does not replay a tap made while a list was still moving, nor the first of two taps on the same element when the screen did not change between them. When that judgement is wrong, press **Put back** under its tile in Range, or **Put back and match again** where Match stopped and named it, and the tap is replayed. **Leave out** takes it out again.
- **Flow Capture's Range strip can be used from the keyboard.** The steps were reached only by hovering, so the name cut short on a tile and why it has no picture were out of reach without a mouse. Tab past the two handles into the steps, move between them with the left and right arrow keys, and use **Home** and **End** for the first and last; a focused step shows what hovering over it shows. The **Put back** and **Leave out** buttons come after the strip, in step order.

### Fixed

- **Orphaned network extension messages no longer tell you to reinstall a matching tapflow version.** When `/Applications/TapflowNetFilter.app` is gone while the extension is still running, `tapflow migrate net-filter`, `tapflow setup ios` and `tapflow doctor ios` now only give the steps to clear the extension before reinstalling, since every tapflow version refuses while the extension runs (#1315).
- **An AI agent's first coordinate tap in an iOS app is named by what it hit when it captures a flow.** With MCP Flow Capture, the first tap after an app started was named from the screen read before it or kept as a point, while later taps were named by what they touched: the app reports its first touch late, and on a loaded iOS 27.0 simulator past the half second the iOS agent waited for it. The agent now waits up to 1.5 s, and pairs a report with a tap by when the touch happened rather than when the app received it, so a quick second tap at the same spot keeps its own name. The tap itself is not slowed. Needs the iOS agent from this release.
- **An Android deep link keeps its whole URL.** The URL reached the device shell unquoted, so a `&` in it ran the command in the background and cut the link to what came before it (`myapp://search?a=1`), and `;`, `|`, `$` and quotes were read by the shell too. The URL is now quoted for the device shell, as the launch arguments already were. Needs the Android agent from this release.
- **A comment can be just an image.** The QA Session's comment box let you post an image with no text, and the relay refused it with only **Could not post the comment. Try again.** to show for it. An image alone is now saved, and the comment shows the image with no empty line above it. For the API, `POST /api/v1/comments` takes `body`, an `attachment`, or both, and returns `body` as an empty string for an image alone; a request with neither is still refused with `400`, as is one whose only file is not a whole PNG, JPEG or WebP image, read from its structure rather than the type it claims, so a signature followed by anything else or an image cut short is refused (such a file is not kept beside text either), and a request with two images keeps the first. When the relay refuses a comment for a reason a second try will not change, or is out of disk space, the dashboard now says the reason. Needs the relay from this release (#1306).
- **The relay no longer holds the event loop still to serve an asset.** The static and upload paths asked the filesystem with `fs.existsSync` — once for the file, and twice more when the precompressed siblings were probed — so every request blocked the event loop for the length of those calls while other requests waited behind them. The same answers now come from an asynchronous stat, and the two sibling probes are asked at once.
- **A screenshot the device could not produce is refused, instead of being written out as a broken image.** On a device with several displays `screencap` writes a warning ahead of the PNG (#1118); the warning is cut, and when there is no picture behind it the bytes are not an image at all — a flow run's failure artifact was a `.png` that opens broken. The Android agent now refuses those bytes with an explicit error naming the device and what it said, so a capture that did not come is no capture rather than a broken file. Needs the Android agent from this release.
- **An AI agent's coordinate taps on Android are named by what they hit when it captures a flow.** Tapping by coordinates with MCP Flow Capture on an Android emulator, the tap was always named from the screen read before it, or kept as a point, because the agent's tap ended before the emulator could say what it touched. The Android agent now waits for that answer before lifting an agent's tap, for at most a quarter of a second. Taps made by a person, drags and flings are not changed. Needs the relay and the Android agent from this release.
- Closing Open Deeplink returns focus to the toolbar button or the control focused before Cmd+K.
- **The Android agent's log explains a UI tree read that failed.** A read the relay answered with a 502, as when a Flow Capture Match slowed to about 15 seconds a step, left no reason in either log. The agent now logs the error of a read that failed, why a read through its field server fell back, and which request the field server did not answer before it was restarted.
- Team member role selectors now have accessible names that identify the member, including when display names are blank or duplicated.
- Shutdown requests with a valid envelope and malformed payload now receive an error reply, preserving a supplied request ID and allowing lifecycle requests without one.
- MCP screenshot connection failures now report the network error and session recovery advice instead of only `fetch failed`.
- **`tapflow doctor` finds an Android SDK on Windows, and the Android agent can start there** (#1100). Doctor reported the SDK, adb, build-tools and AVD as missing on a Windows PC with a working SDK, because it looked for `adb` instead of `adb.exe` and asked `which`, which Windows does not have. Doctor, `tapflow devices`, `reset` and `boot`, the Android agent and the relay's `.apk` reader now look for the Windows file names, check `%LOCALAPPDATA%\Android\Sdk`, and search PATH without `which`. The Android agent's one-per-machine check uses a named pipe on Windows. Nothing changes on macOS or Linux. Windows is community-supported and not tested by the maintainers.
- **Flow Capture no longer leaves out a permission prompt you answered before going home and back.** The Android and iOS agents now say where each recorded touch went down: the app, the home screen, a system surface such as the notification shade, a prompt the app raised, or another app. The range used to infer that from the order of the steps and left out the prompt's tap; it also kept a sign-in or purchase sheet another app showed as the app opened only by chance. Both now stay, and the Google feed beside the home screen is still left out. On iOS the agent reads it from the simulator's system log, where UIKit notes each touch it delivers, with nothing added to the device, so a device that was already running when the session began is read too. Needs the relay and the Android or iOS agent from this release.
- **Flow Capture's Range shows pictures of the steps it used to leave blank, and says why when there is none.** On iOS, the steps you took on the home screen or in another app had no picture, because tapflow cannot tell there whether the on-screen keyboard is up; they now keep one, as a screen recording keeps that screen. The first tap in the app while it was still starting kept none either, and the next tap often lost its picture with it. A tile that still has no picture now shows an icon, and hovering over it says why, such as the keyboard possibly being up or a password just typed. An install's tile shows a download icon instead of a picture of the moment you pressed Install. Seeing the reason needs the relay from this release.
- **Flow Capture no longer writes a password into a step's name.** When something you typed as a password, or made a secret in Edit, also appeared on an element you then tapped (a **Copy** button showing a token, say), the flow named that tap by the element's text and the value went into the file. Such a tap, long press or pinch is now written by its position and marked fragile, a scroll to such an element is written as the swipe you made, and a step with neither is left out; Edit says why on each. Other steps are written as before.
- **Flow Capture leaves out the tap on the app's icon when you open it quickly.** After an install, turning home-screen pages and tapping the app's icon faster than tapflow reads the screen left that tap in the flow. Match then pressed the icon's point inside the app, which on Food Truck opened Orders instead of the screen you went to, and every step after it went elsewhere. The icon's tap is now left out when the step before it stayed on the home screen and the app reports the next touch as its first.
- **Flow Capture leaves out the swipes on the Google feed beside an Android home screen, as it does the home screen's.** A swipe right from the home screen opens the feed, which is a different app from the home screen, so the range stopped skipping there and kept the drawer swipe and the icon tap that followed in the flow. Now the steps before the app's first reported touch are left out as long as the home screen comes back after them. A tap on a dialog the app opened, such as a permission prompt, comes after the icon tap and stays.
- **Flow Capture shows the touches on an Android emulator's Match, Edit and Verify.** An emulator drawn with its body sends touches in the video frame's own points, and the dialog drew no tap, swipe or pinch for those at all. They are now drawn over the replay as they are, and on a step's picture turned into the screen.
- **A tap on an element whose only label is an icon font's glyph is no longer written as that glyph.** A tab bar drawn with an icon font gave steps like `tapOn("")`, which select the tab but read as a box in the flow. Such a tap is named by its id or position instead, or kept as a point.
- **Flow Capture reads which way a list scrolls correctly in landscape and on an iPad.** When a list's items could not tell its direction, Flow Capture judged it by the list's shape as if every screen were a phone held upright, so in landscape a swipe along the list could stay a swipe and one across it could become a `scroll`. The UI tree now carries the shape of the screen it was read on (`aspect` on `GET /api/v1/sessions/:id/ui-tree`), and Flow Capture uses it. An agent from before this release does not send it, and Flow Capture then judges as before.
- **Flow Capture writes each rotation in a flow as the way the device ended up.** Match read the device's orientation as soon as it replayed a rotation, before an Android emulator reported the turn, so each `setOrientation` got the orientation from before it: four turns that ended upright were written as portrait, landscape, nothing, landscape, and the steps after them ran sideways in Verify. Match now waits, up to 8 seconds, for the device to report the turn it should have made, and leaves the step out rather than guess when it does not; Match and Verify also wait for the device to report the upright position their reset leaves it in before the first step. A turn that left the device upside down, which a flow cannot express, is now left out with that reason instead of "The device did not report which way it ended up".
- **The MCP server reconnects to the relay after the connection drops.** When the relay restarted, crashed, or its Mac slept, or the network dropped for a moment, every tool answered "Not connected to relay (relay closed 1006)" until you reconnected the server in your MCP client or restarted the client. Now the next tool call reconnects. The relay ends a connection's device sessions when it closes, so a tool on a device you connected before the drop says to call `connect_device` again. While the relay cannot be reached, the tool's error says why the reconnect failed, and the next call tries again.
- **A relay running in Docker or on Linux reads an iOS build whose `Info.plist` is binary** (#1257). The relay converted a binary `Info.plist` with `plutil`, which exists only on macOS, so elsewhere such a build was stored with no bundle ID, version or name: it was named after its file, did not join its app, and Launch refused it with "Bundle ID not available for this build". The relay now reads a binary `Info.plist` itself where `plutil` is missing or cannot read it. An app name with `&`, `<` or `>` in it is also read as written, where it used to be stored as `&amp;`, `&lt;` or `&gt;`; an app already stored that way keeps its name until you rename it.

### Security

- **An Admin who is demoted or removed can no longer invite someone or change a role by holding the request body back.** The Admin check ran before the body was read and was not repeated, so a request that was already waiting for its body still committed the invitation or role change. The check now runs again once the body has arrived, the same way a token request already checks the session again. Reported privately by Liam-G; thank you.
- **A WebSocket peer can no longer exhaust the relay's memory by flooding it with pings.** The `ws` library answered every Ping with a Pong and kept those replies in memory without limit while the peer stopped reading, until the process ran out of memory. tapflow now depends on `ws` 8.23.0, which fixes it. From another machine this took a valid credential, a member's or an agent's, since the relay closes a remote connection it refuses. A connection from the relay's own machine needs none, so any process running there could send the same flood. A fresh install of an earlier release from npm already gets 8.23.0; an existing install and the Docker image get it by upgrading to this release.
- **`node-forge` 1.4.4 in the Docker image** ([GHSA-w73w-hhm4-q25p](https://github.com/advisories/GHSA-w73w-hhm4-q25p)). It comes in through `acme-client`, which the relay uses only to issue LAN HTTPS certificates, and the advisory sits in a path that issuance does not reach: forge reading a multi-prime RSA private key. The relay makes its keys with `acme-client`'s Node crypto API, not its forge one. An npm install already resolved the patched version; the image is built from the lockfile, which pinned the old one until this release.

## [0.33.0] - 2026-11-19

Flow Capture: save the steps you took in a QA session as a flow, replayed on the device to check it before you export it, with Android brought level with iOS along the way.

### Breaking Changes

- **A flow file can carry `expect` beside a touch step, a top-level `viewport`, and `exact: true` in a `label` selector, and a `tapflow` from before this release refuses such a file.** Flow Capture writes both into the flows it exports. Migrate: update the `tapflow` your CI runs flows with before committing a flow exported from this release.

### Added

- **MCP taps an element where the device reaches it.** `tap` takes `element` (an identifier or label from `query_ui_tree`) and taps it as `run_flow`'s `tapOn` does: where the device says the element can be touched, failing with what covers it, instead of the frame centre an agent used to compute, which a tab bar or a sheet could cover so the tap landed on the cover and was reported as the row's. A coordinate tap stays for a place the tree names nothing at.
- **Flows check what a touch brings.** `tapOn` and `longPressOn` take an `expect: { appear, gone }` beside them, naming elements by `id` or `text` (with `role`, `checked`, `selected`); after the touch the run waits for every `appear` element to show and every `gone` one to leave, and fails as the product's when they do not, or when the screen already looked that way before the touch. Flow Capture's Match and Verify both watch each touch, and Export writes only what both saw (Verify's alone for a touch Match did not watch), leaving out input fields, password fields, keyboard keys, secrets, and text that changes by itself: a time, a date, a long number, a bare number, a count the touch moved, or text whose number changed while the screen was watched. Verify says when a touch changed nothing on the screen. A flow without `expect` is checked for nothing more. See [Expected effects](https://www.tapflow.dev/automation/flows#expected-effects).
- **A flow's points are pinned to the screen they were made on.** A top-level `viewport: { width, height }` (iOS points, Android pixels) makes a run on a device of another size refuse the flow before its first step, as an environment failure. Flow Capture writes it for a flow with point steps. A point step is recorded as `delivered`, since nothing can check what is under it.
- `POST /api/v1/sessions/:sessionId/reach` answers where a touch meant for each of up to 64 UI-tree elements lands: a point that reaches it, covered, off the screen, not where it was read, or that the device cannot judge. `ui-tree` adds `checked` to a switch or checkbox that is on and `selected` to a selected tab, segment or row.

- **The relay can remember your QA steps, the first part of Flow Capture.** While you test in the dashboard, the relay keeps your taps, swipes, typing and app commands in memory for that session, with a small picture of the screen as each step began (never of a key pressed on the on-screen keyboard, whose screen shows what was just typed, nor of a step begun within 2 seconds of typing into a password field, which can still show the last character), so Flow Capture can save them as a flow. Nothing is written to disk or to the log, only you can read your own steps, and they are discarded when someone else takes the device (your own `flow run` or MCP client included), when it shuts down or boots cold, or when the session ends. Turn it off with **Capture my steps** in the **Flow Capture** card in **Settings → Default**; it is on by default, for every role. The device's info card, redesigned into a grid, shows **Steps · On** or **Steps · Off**. `GET /api/v1/sessions/:sessionId/ui-tree` adds `secure` to every text field (`true` for a password field) and `focused` to the field taking typing, on iOS and Android.
- **Flow Capture saves your QA steps as a flow.** **Capture flow** in a QA Session's toolbar turns the steps you took into a flow YAML in five steps: pick the part of the session (**Range**, each step shown with the screen it began on), replay it on the device from a clean start so each step is named by what it touched (**Match**; this resets the device the way `tapflow flow run` does: on iOS the app is reinstalled and the keychain, privacy permissions, clipboard and location are reset for every app on the device, and the device turned upright, on Android the app's data is cleared and an emulator's clipboard emptied and its body turned upright, and on both a device taken offline goes back online), remove steps and rename secrets (**Edit**, where badges mark a step that is **fragile**, turned into a scroll (**auto**) or **not in the flow**), run it with selectors only on the engine `tapflow flow run` uses, after the same reset (**Verify**), and download or copy the file (**Export**). Text typed into a password field is exported as a named secret, never its value. Match compares the screen each step is about to act on with the one it was recorded on, leaving out the status bar and the on-screen keyboard, and stops at a step that still looks different after up to 3 seconds of looking again (a screen still on its way, such as a login's answer or a splash, goes on once it matches, and a tap read while it was late is then found on the screen that came), with both pictures side by side and the places they differ boxed (a screen that is mostly different is said as one): **Continue anyway**, which keeps those areas out of later stops on the same screen, in this Match and every later one of this capture (for a mostly different screen, that step is not compared again; a Match from another start forgets both), **Edit what matched**, or, while nothing past the launch has matched or the start can still move, **Back to Range** (which moves an untouched start back over steps you took in the app before it). In Edit, **Make secret** turns text typed into a field the app did not mark as a password (a card number, an API key) into a named secret, its value typed by Match and Verify and kept out of the file, and a secret renamed to another's name joins it when the two values are the same. Edit also shows the screen right after each tap, where a click on an element adds it as what the tap should bring: an `assertVisible` after the tap that matches the whole label, so a total or a count is checked as a value. See [Flow Capture](https://www.tapflow.dev/testing/flow-capture).
- **Flows can tap a point and type a secret.** `tapOn: [x, y]` and `longPressOn: [x, y]` (or `{ on: [x, y], durationMs }`) reach a place the UI tree has no name for, such as a game or a map; a point waits for nothing, so use it only where no selector reaches. `inputText: { secret: PASSWORD }` types a value given to the run instead of one written in the flow: `tapflow flow run --secret PASSWORD` reads it from the environment variable of that name, and only the names given with `--secret` are read. The value appears in no run record, JUnit report or step name, an empty variable or a flow naming a secret the run was not given stops the run before a device is chosen, and MCP `run_flow` is given none. On Android, a failed `inputText` no longer puts the typed text in the agent's log or the step's failure.
- **Flows can press hardware buttons, hold an element and pinch.** Three steps join the flow vocabulary: `pressButton: home` (also `lock`, `power`, `volume_up`, `volume_down` where the device has them, and on Android `back` and `recent_apps`), `longPressOn: <selector>` (held 1000 ms, or `{ on, durationMs }`), and `pinch: { on, scale }` about an element or a point. A flow that presses a button the device lacks now fails before its first step, as an environment failure, instead of passing the press and failing later at an assertion. A button the platform never has, such as `back` on iOS, fails without a device being booted for it when `--build` or `--parallel --platform` names the platform, and the rest still run. One that depends on the device, such as `lock` on iOS, is checked against the device before the first step. In MCP, `tap` takes `holdMs` for a long press, and `run_flow` accepts the new steps.
- **Flows can turn and fold the device.** `setOrientation: portrait|landscape` and `setPosture: folded|unfolded` wait until the device reports the new state, and send nothing when it is already there. On a device that cannot do the step, such as `setPosture` on one that does not fold, the step ends as an environment failure, and a `--parallel` worker keeps the device for the next flow. Folding an Android emulator no longer leaves its "Swipe up to continue" lock screen in front of the app, in a flow or in the dashboard: the agent takes it down unless the device was locked before or has a PIN, pattern or password. MCP `run_flow` accepts both steps. `GET /api/v1/sessions/:sessionId/ui-tree` adds `interfaceTurn` on iOS: how far the app's interface is turned from the device's portrait screen.
- **Flows can scroll to an element and press key combinations.** `scroll: { until: <selector> }` scrolls until that element is on screen, instead of a fixed number of swipes whose distance differs from run to run. It does not scroll when the element is already in view, scrolls by drags held still before the lift so the list stops where the finger left it instead of gliding past the element (a fling's glide carried an iOS list past it), waits for the list to stop before the next step (a tap read off a moving list landed a row further on), keeps going while the element is cut by the edge the list scrolls in from, waits 60 seconds (or the run's `--timeout` if longer) unless the selector sets a `timeout`, and fails at the end of the list. `direction` is optional, down by default. `pressKey: { code: ArrowLeft, modifiers: [shift] }` holds `shift`, `ctrl`, `alt` or `meta` while the key is pressed; until now a flow's key presses carried no modifiers. On Android, `ctrl` and `meta` combine only with A, C, V and X among letter keys, A from Android 13. The existing `scroll: <direction>` and `pressKey: <code>` forms are unchanged, and MCP `run_flow` accepts both new forms.
- **Flows can replace what a field holds.** `inputText: { text: "a@b.com", replace: true }` selects the field's contents and types over them, instead of adding to them. On Android it needs Android 13 or later, and an older device fails the step as an environment failure. Flow Capture writes typing this way when it could read the field, on iOS and Android, so text typed in Korean, with Caps Lock, on the on-screen keyboard, or corrected with Backspace is exported as the field held it. On iOS the field is read from inside the app under test, with no test runner attached to it, so capturing does not slow the app; a field inside a web view, or one read while something such as an alert covers the app, is treated as a password field and its typing exported as a secret. Turning off **Capture my steps** turns this off too. The value read is the field's whole contents, including text the app or AutoFill put there; on iOS it passes through a file in the Mac's temporary folder that only the agent's user can read, removed as soon as the agent has read it, or within a few seconds when it arrives too late to be read. While a person's steps are recorded on iOS, the simulator's app accessibility setting is on, so the app can say what each tap touched: the name and identifier of the element, never a field's text, kept beside the step in the capture for Match and Export to use, with whether the app acted on the tap (a button or row it responds to, or a gesture of its own) and iOS's count of a quick repeat, which Match uses to tell a stray or doubled tap from a step. The setting is put back as it was at the next boot that is not recorded or before a shutdown, and a simulator that had it on already is left alone. Needs the relay and iOS agent from this release.
- **Flow Capture's Match replays an iOS tap on what you tapped.** A tap the app named when you recorded it is replayed on that element through the same `tapOn` Verify uses, scrolling the way your swipe before it went, then back the other way, when the screen does not show it, so a fling that stops elsewhere on the replay no longer sends the tap to another row; such a tap and the swipe before it are not compared by picture. A tap made while a list was still moving only stopped the list, so it is not replayed: Range shows it dimmed, Edit lists it as not in the flow, and Match names it when the step after it differs. Taps with no name, taps while the app is drawn turned, and a tap whose element is off the screen with no swipe before it replay at the recorded point as before. Needs the relay and iOS agent from this release.
- **Flow Capture asks before leaving out taps the app ignored.** When the app did not respond to some taps while you recorded on iOS, such as a stray tap on a title or a second tap on the same spot, Match ends with one line saying how many will be left out. **Continue to Edit** leaves them out, and opening the line lists them, each showing the screen it was tapped on, so you can check the ones to keep; one left out can also be put back from its row in Edit. A tap the replay saw change the screen, or one right before typing, is never offered. Left-out taps appear in Edit as not in the flow and are not in the exported file. A tap made while the screen the tap before it brought was still coming (a doubled tap's second touch) no longer stops Match on a picture of the screen before the first acted: Match does what it did when you recorded it — it is not sent if the app ignored it, and offered in the same review; it is sent if the app acted on it; and where nothing says (React Native, or no report) or it comes right before typing, it is sent and marked **fragile** in Edit. A tap that did nothing and was made again right away on the same element, with the screen not changed at all in between (a menu item that took two taps; a double tap, a tap into a field or one less than a second later is never taken for one), is left out before the replay, since replayed it would act and the second tap would land on the screen it made; it, like a tap made while a list was still moving, says **Not replayed** inside its Range tile. Needs the iOS agent from this release.
- **Flow Capture treats Android taps as it treats iOS ones.** While your steps are recorded on an Android emulator, the agent notes what each tap touched, read from the screen's accessibility tree at the moment you pressed: the element's name or ID, never a field's text. So Match replays a tap on what you tapped rather than at the recorded point (a list row by its text where the rows share an ID), leaves out a tap that only stopped a moving list, and asks before leaving out taps the app ignored. Whether the app answered a tap is judged from whether it drew on the screen after it, which it cannot always tell: a tap on a screen that was already moving, a web view, or a button that drew nothing counts as unknown and is kept. One difference from iOS: Android cannot tell whether the app answered the second touch of a double tap, so it is replayed, and marked **fragile** in Edit when its screen differs, where iOS offers to leave it out. From a boot whose steps are recorded, the agent keeps the emulator's accessibility connection open, so another tool on the Mac (`uiautomator dump`, Appium) cannot connect to that emulator until it shuts down or boots again without recording. Needs the Android agent from this release.
- **Flow Capture's Match presses a tap once more when it did nothing on the replay.** When the step after a tap looks different from your recording, and that tap left the replay's screen exactly as it was although it changed the screen when you recorded it (a menu item that did not take), Match taps it once more and compares again before stopping. The replay of your steps only; a flow run and Verify are unchanged.
- **Disclosures in the dashboard open and close with motion**: App Center releases, trace steps in Verify and in an AI session, Edit's step details, and the upload's **Override version**.
- **Flows can press a field's own action key.** `imeAction` presses Done, Next, Search or Go, as the key at the corner of the on-screen keyboard does. On Android an app that checks which action it received ignores `pressKey: Enter`; this step reaches it. Android 11 or later. Flow Capture writes it for a tap on that key that closed the keyboard.
- **Flow Capture tells a tap on the on-screen keyboard from a tap on the app.** While a person is recorded, the relay reads where the keyboard is after each input, and a tap on a key is folded into the field's value instead of becoming a `tapOn`. A tap it cannot place is kept as the person made it and marked for review. The dialog suggests typing with the computer's keyboard when the on-screen one was used. A password typed on the on-screen keyboard, which no read can see, becomes one `inputText: { secret }` step, and the dialog asks for its value before it replays the range. Typing into a field that was focused before the range began gets a `tapOn` on that field first, so the replay from a fresh launch has somewhere to type. A replay starts in the keyboard language the recording did: set before the app launches on iOS, and once the keyboard is up on Android, which can only switch a keyboard that is showing. A `flow run` boot puts an iOS device's keyboard in its first language with the rest of its reset.
- **Caps Lock switches the keyboard language on Android, as it does on iOS.** In the dashboard, Caps Lock on an Android 13 or later emulator now presses Shift+Space, which switches Gboard's language; before, Android refused it.
- **Docker relay URLs:** `/api/v1/relay/host` distinguishes a missing teammate-reachable URL from a missing agent `relay.url`. The invite and agent-token dialogs show guidance for the address each link uses; a working tunnel clears only the teammate warning.

### Changed

- **A point step waits for the screen to stop moving.** A `swipe`, a plain `scroll`, and a tap, long press or pinch on a point now wait (at most 3 seconds) until the elements in the UI tree hold their positions, so a flow does not grab at something still animating. Motion drawn inside one element, such as a game's, is not seen. A flow with many such steps takes a little longer.

- **Android reads the screen about four times faster.** A UI tree read on an Android emulator takes about 0.3 s instead of 1.3 s, so flows, Flow Capture's Match and Verify, and MCP's `query_ui_tree` wait less on Android.

- **Android `inputText` and MCP `type_text` set the text into the focused field instead of typing it key by key.** The text arrives as written whatever the keyboard's language: before, `input text` went through the on-screen keyboard, which turned `dkssud` into `안녕` on a Korean keyboard, and text other than ASCII could not be typed at all. It now takes any text, and lands at the cursor, over a selection, as typing would. A field that reacts to each character, such as a one-time-code field that moves focus per digit, sees the text arrive at once. A field that changes the text as it takes it (a mask, a length limit) passes; one that keeps what it had fails the step. With no field focused, ASCII is still typed key by key.
- **`@tapflowio/flow-runner`: `FlowResult.failureScreenshot` and `lastScreenshot` are typed `Uint8Array`, and so is `FlowDriver.screenshot`'s result.** A `Buffer` is still what a Node driver returns and what a run carries at runtime, so code that only writes or forwards the bytes is unchanged; code that calls a `Buffer` method on them, such as `.toString('base64')`, needs `Buffer.from(…)` first. `RelayClient.screenshot` still returns a `Buffer`. The change lets a flow run in a browser, for Flow Capture.
- **The warning for a token with no expiry is a notice box.** Choosing **No expiration** under Settings → Tokens used to add one line of amber text; it now shows a boxed notice with a title, in a warning colour that follows light and dark mode.

### Fixed

- **iOS: Safari and web views load while Flow Capture records you.** With **Capture my steps** on, Safari stayed white and an app's WebView kept loading until the simulator was erased. The library tapflow injects into the simulator to observe the app under test also ran in two system daemons, which crashed on it in a loop, and web pages wait on those daemons. It now stops in every process that is not an app before doing anything, and the app under test is observed and taken offline as before.

- **Flow Capture keeps a drag that changed the screen as a drag.** A swipe is turned into "scroll until the next tapped element" only when it actually scrolled. A drag-and-drop that finished a puzzle and opened a new screen was turned into a scroll, and Verify failed on it. A sideways swipe that reveals a list row's Delete also stays a swipe.
- **Flow Capture leaves out home-screen pages turned quickly before you opened the app.** A swipe made less than half a second after the one before it could not be placed on the home screen, and the flow's range started there instead of at your first step in the app (iOS).
- **A captured flow no longer checks for, or shows, text no one can read.** An icon drawn by an icon font (a box in any other font) or a zero-width space is not written as an expected effect; an element with only that is named by its identifier if it has one. Where such a character still appears in the file, as in a selector for an icon-only button, it is written as its escape (`"\U000F01F0"`) rather than as a box; a zero-width joiner or non-joiner inside text, part of an emoji or a word, stays as it is.

- **Android 16: typing, field reads and touch checks work after the first one.** On Android 16 the agent's field server answered only its first request and failed every later one, so typing that replaces a field's text, Flow Capture's field reads, the check of where a tap lands, and the recording of what each tap touched all stopped working after one use. Typing into an empty password field showing its hint is no longer refused as adding to a password (any Android version).
- **A swipe ends where it was asked to.** A flow's `swipe` and `scroll`, and MCP's `swipe`, stopped an eighth of the way short of their end point, so Flow Capture's Verify dropped drag-and-drop pieces short of their slots. A plain `scroll` or `swipe` now goes further in the same time, and a fling is released a little faster.

- **An Android app launch no longer hangs for 30 seconds.** The device-side bound on the launch did not always end the call, so a launch could take 30 s to answer, and Flow Capture's Match failed with "app launch timed out" with the app already on screen. Each launch command now answers within 12 s on the host, and counts as launched when the intent went out; the launcher lookup and any fallback run in sequence, so a whole launch can take longer. Needs the Android agent from this release.
- **On Android, a flow taps a dialog's buttons where they are.** With a dialog in front, the UI tree placed its elements by the dialog's own window, so `tapOn "OK"` pressed below the dialog and Flow Capture exported the tap as a point. The tree and the reach check now place them on the screen. Needs the Android agent from this release.
- Upload build's file chooser now works with the keyboard, and its File and Status labels name their controls.
- **The relay package now carries the notice for the video decoder it bundles.** The dashboard inside `@tapflowio/relay` includes tinyh264 (Apache-2.0), which decodes the stream when WebCodecs is not available, and the package shipped neither its license nor a notice. It now ships `NOTICE` and `LICENSE-APACHE-2.0`, as the Android and iOS agents do.
- **Flow Capture no longer starts a flow on the home screen.** When you open the app from its icon instead of **Launch**, the part Capture flow picks by default now starts at the first step you took in the app; before, it began with the swipe and tap that found the icon, which Match then replayed on top of the launched app. Needs the relay and the iOS or Android agent from this release.
- **A tap on an element something covered passed while landing on what covered it.** `tapOn`, `longPressOn` and `pinch` on a selector pressed the center of the element's frame, so a row under an iOS tab bar tapped the tab and the step passed. They now ask the device where on the element a touch reaches it and press there, wait for the point to hold still, and fail naming the cover when the element is wholly covered or off the screen. An element reached at its center, where the screen was just read, is pressed on the first answer, so a slow app no longer runs the step past its timeout confirming a point that never moved, and a step that does run out says the device answered too slowly, with how long a reach and a read of the screen took, instead of that the element kept moving, which it now says only when two answers disagreed. `scroll { until }` keeps scrolling while the device cannot reach the element at its center, and Flow Capture turns a swipe into `scroll { until }` when the tapped element was on the screen but not wholly in view, and keeps a point when the device says the element's center was covered. Where the device cannot judge (an older agent or relay, or an Android element covered only by elements not marked as taking touches) the center is pressed as before and the step is marked unchecked: `tapflow flow run` says so under the flow, passed or failed, and so do Flow Runs and Verify. An overlay with no accessibility information is invisible to this check; an `expect` catches the tap it takes. iOS and Android agents, the relay and flow-runner from this release are needed.
- **An iOS device kept the keyboard language the previous tester left it in.** Switching to Korean with Caps Lock on a simulator with two keyboards stayed after the session, so the next person's keys typed Hangul. The keyboard is now reset to the device's first language when another person takes it, from the next app launch. A reconnect by the same person changes nothing. The agent's keyboard daemon restart also failed in silence on iOS 26 and now uses the daemon's current name.
- **Text a flow typed on an iOS simulator stayed on its clipboard.** `inputText` types by pasting, and left the text on the simulator's pasteboard for whoever opened the device next to paste, a password included. The pasteboard now gets back what it held before the step.
- **Stopping `flow run` during a long press or a swipe performed a tap.** A run leaving a session mid-gesture could only end the touch, and an end completes it: a press shorter than the long-press threshold was a tap, and on Android's adb fallback the whole hold was replayed after the run had left. It now cancels the touch, so the app sees it cancelled, on iOS simulators and on Android 11 and later emulators streaming over gRPC; scrcpy sends a cancel too, not yet measured on a device, and the adb fallback drops the gesture. An older Android image, an iPhone Duo and iOS input without its digitizer path still lift the touch with an up, as before. Against an older agent or relay the touch is ended as before, and an older relay drops the new message, logging it only at debug level. A pinch is still ended.
- **A flow whose first step was an input failed on iOS.** Every boot starts a fresh touch helper, and the device was announced ready before the helper could inject, so a `swipe` or `pressButton` sent right away was refused as the input channel still starting. The device is now announced once its input is ready, about 0.2 s later, or after 5 s at most. The same applied to an MCP agent tapping as soon as `boot_device` returned.
- **A long press on an Android device streaming over adb arrived as a tap.** The adb fallback, used when a device has no gRPC or scrcpy pointer channel, sent every touch that did not move as `input tap` and answered success. A touch held past a quarter of a second is now replayed as a long press of the same length. The fix is in android-agent, so an older agent still delivers a hold as a tap.
- **Flow steps on an iOS app drawn in landscape landed in the wrong place.** The UI tree measures an element on the screen as the app draws it, and a touch was sent on the device's portrait screen as if the two were the same, so `tapOn`, `longPressOn`, `swipe` and `pinch` missed once the app turned. The runner now reads which way the app is drawn and turns each point to match, in `flow run` and in MCP `run_flow`. The fix needs ios-agent and the relay from this release; with an older one, nothing changes.
- **Cancelling `flow run` during a swipe left the touch pressed on the device.** A run that is stopped mid-gesture now ends the gesture before it leaves the session.
- **An avatar over 2 MB chosen when accepting an invitation was saved cut off.** The relay kept its first 2 MB as the new member's picture instead of refusing it; it now answers that the limit is 2 MB, as changing it in the profile already did.

### Security

- **An unauthenticated request can no longer exhaust the relay's memory.** Sign-in, password reset and accepting an invitation read the whole request body before checking anything, with no limit, so anyone who could reach the relay port could send a body large enough to get the process killed for running out of memory ([GHSA-3rhv-q43w-vpjg](https://github.com/jo-duchan/tapflow/security/advisories/GHSA-3rhv-q43w-vpjg)). A JSON request body is now limited to 1 MiB and an invitation form to its own fields, and a request over the limit is refused (`413` on those three). A WebSocket the relay refuses for having no valid credential could do the same by never answering the close: it is now read no further than one socket buffer after the refusal, and closed at once. Until you upgrade, a body-size limit on a proxy in front of the relay stops the HTTP requests the same way. Thanks to @ttyang57 for the report.
- **A signed-in member can no longer fill the relay's disk with uploads** ([GHSA-jj96-5xwq-j8mx](https://github.com/jo-duchan/tapflow/security/advisories/GHSA-jj96-5xwq-j8mx)). A session recording had no size limit, any role could upload one, and no upload checked the free space left on the disk the database shares, so repeated uploads made app creation and other writes fail until the files were removed. Every upload now stops 1 GB short of a full disk with `507` and removes what it wrote (`TAPFLOW_MIN_FREE_DISK_BYTES`), and a recording is limited to 2 GB (`TAPFLOW_MAX_RECORDING_BYTES`). A recording upload with more than one file also kept the extra files on disk with nothing to remove them; only the first is written now. Thanks to @ttyang57 for the report.
- **`node-forge` 1.4.3 and `follow-redirects` 1.16.2 in the Docker image.** Both come in through `acme-client`, which the relay uses only to issue LAN HTTPS certificates, and the advisories (GHSA-7wch-p9px-956x, GHSA-mrwp-f3q8-3g9p and ten more) sit in code paths that issuance does not reach: forge's TLS, PKCS#12 and certificate-chain checks, and redirects carrying custom sensitive headers. An npm install already resolved the patched versions; the image is built from the lockfile, which pinned the old ones until this release.
- **`hono` 4.13.18 and `@hono/node-server` 2.1.8** (GHSA-qv5m-9pm6-hqp3, GHSA-jpvv-r467-5p4w, GHSA-4m76-xfj5-7975 and four more), with `node-forge` 1.4.3 closing four more (GHSA-6cv4-p8m7-4r25 among them). `hono` reaches `@tapflowio/mcp-server` through `@modelcontextprotocol/sdk` and no hono code runs there — the MCP server speaks over stdio — so this is hygiene. Lockfile only; every range already allowed the patch.

## [0.32.0] - 2026-10-31

Picking up where you left off: resumable sessions, one app across platforms, and devices and builds you can organize.

**Back up the relay's data directory before upgrading.** Migration 020 moves each app's bundle ID into a table of its own and drops the old `apps.bundle_id_key` column, so a relay rolled back to 0.31.0 or earlier cannot read the upgraded database. The API still returns `bundle_id_key`, so clients are unaffected.

### Added

- **Come back to a QA session after a dropped connection or a closed tab.** The QA page's URL now names the session, so reloading or reopening it takes you back to the same device with the app as you left it, as long as the device is still waiting for you (5 minutes by default, `IDLE_TIMEOUT_MS`). App Center and the device list show **Your session on … was interrupted** with **Resume** and **End**, from any browser signed in to your account. A teammate who picks a device someone is coming back to is told whose it is and asked first, and the owner, if they come back within that time, is told who took it. A link to a device that has since shut down asks before starting it again.
- **An app can have a different bundle ID on iOS and Android.** A product whose IDs differ, such as `org.wdiodemoapp` and `com.wdiodemoapp`, used to split into two apps: uploading the Android build with the iOS app's `app_id` started a new app. Now that build's ID is added to the app when the app has none on that platform yet. Two apps that already split can be merged in **Settings → Apps**: choose **Arrange apps** and drag a bundle ID row onto the app to keep, with the mouse or the keyboard. That platform's bundle ID and builds move, with their comments, recordings and run records, and the emptied app is removed. The same is `POST /api/v1/apps/:id/merge`. A merge can be undone: dropping a row into **New app**, right below its own app, splits that platform off into an app of its own (`POST /api/v1/apps/:id/split`). Renaming and deleting an app moved into each app's **⋯** menu there. `GET /api/v1/apps` lists `bundle_ids` per platform and keeps `bundle_id_key`. MCP `list_builds` gives each build its own bundle ID, so an agent writing a flow for an Android build reads the Android one.
- **Edit a build's label, version and build number.** A build's label now shows on its row in App Center, and **Edit build** in the row's **⋯** menu changes the label, the version and the build number. Changing the version moves the build into that release, so a build that landed under **Unversioned**, or several QA builds of one version, can be told apart. The values read from the build file are kept: a changed build carries an **Edited** badge that shows them, and clearing a field goes back to them. The upload dialog takes a label and, under **Override version**, a version and build number; CI can send `version_name` and `build_number` with `label`. This changes only how tapflow shows and groups the build, not the app installed on the device. Search now matches labels too, and scheduling or cancelling a build's deletion moved into the same **⋯** menu.
- **The QA session device list keeps up with the Mac and can be organized.** A simulator or emulator added to or deleted from the Mac shows up in the list within about 35 seconds, without restarting the agent; one somebody is using leaves after their session ends. The list is split under a heading per OS version, with your favourites (the star on each card) in a group at the top. An Admin can rename a device or hide it from everyone's list from its **⋯** menu, and bring hidden devices back with **Show hidden**. Both live on the relay, change nothing on the Mac, and apply only to the dashboard: MCP clients and flow runs still see every device under its own name. Android emulators that are not running now show their version too, read from their system image. The refresh needs both the relay and the agents on this release.

### Changed

- **Dialogs come in three widths.** Every dashboard dialog except the deeplink bar is now 384, 448 or 512 pixels wide, chosen by what it holds, so similar dialogs line up; at desktop width the Streaming notice moves from 440 to 448.
- **Build text fields are bounded.** An upload's `label` is trimmed and cut to 100 characters; `PATCH /api/v1/builds/:id` refuses a `version_label` that is not text or is longer than 100 characters with `400`, where it used to store it as sent.
- **An upload's `label` no longer names the app.** When a build file carries no app name, the new app is named after the file instead of the label, so a label like `staging` does not become an app's name.
- **A build's platform comes from its file.** The upload's `platform` field is ignored, so an `.apk` sent with `platform=ios` is recorded as Android. Builds already on record are corrected the same way when the relay upgrades.
- **An upload naming an app that no longer exists is routed by its bundle ID** instead of failing with `404`, so CI that pinned the `app_id` of an app removed by a merge keeps uploading. A build whose bundle ID cannot be read still gets `404`.

### Fixed

- **The build list's `platform` filter and the `build.status_changed` webhook use the build's platform.** Both read the app's, so builds of an app on both platforms never matched `platform=ios` or `platform=android`, and the webhook sent `"both"`, which its documentation does not allow.
- **Reconnecting to a device no longer wipes the app under test.** When the dashboard lost its connection to the relay, even for a second, it reinstalled the build on reconnect, and an install clears the app's data first, so the tester came back to a logged-out, reset app. The relay now remembers the build it installed on each device, and the dashboard asks it to keep that build when it reconnects. Picking a device from the list still installs the build cleanly, and a restart still reinstalls it. A device that was shut down outside tapflow, for example by quitting Simulator.app, is reinstalled when the session comes back. Upgrade the relay: an older relay ignores the request and reinstalls as before.

## [0.31.0] - 2026-10-29

### Added

- **The iOS agent drives the iPhone Duo simulator.** On a Mac with Xcode 27.1 and Apple silicon, the agent streams the iPhone Duo's lit panel in that panel's frame, delivers taps, gestures, typing and hardware buttons to it, folds and unfolds it through the same posture capability as a foldable Android emulator, and follows a fold or turn made in Xcode's DeviceHub. An install without the helper or `devicectl` leaves the iPhone Duo out of the device list, and a runtime that refuses the helper fails the boot with the reason. The iPad mini's volume buttons on its top edge sit 5 pt further along it, the one change to a single-panel frame.
- **The dashboard shows and folds the iPhone Duo.** The fold control appears for it, with **Folding...** or **Unfolding...** on the screen while it folds. Both panels are drawn at one scale, the device is turned the way it is held, and **Rotate** turns it a quarter clockwise. A fold or turn made in Xcode's DeviceHub shows within about 10 seconds. Every iOS device now turns on screen in 0.3 s, during which a tap on the device is not sent.

### Changed

- **Every iOS simulator turns the way it is held, a quarter clockwise per press.** **Rotate** used to switch an iPhone or iPad between portrait and one landscape; four presses now take it all the way round, so both landscapes, and their different safe areas, can be tested. The frame turns with the device, and an app that does not support the orientation shows sideways, as in a hand. The orientation is the device's: tapflow no longer stands it upright when a session starts or turns it back when you leave, so a reload or a second viewer finds it where it was. tapflow reads where the device is held when a session starts and on each press, so a turn made in Xcode's DeviceHub or Simulator.app is picked up then. A flow run still starts the device upright, so it replays from the same orientation. Upgrade the relay with the agent: a dashboard from 0.30.0 or earlier draws every session upright and shows a device left turned on its side. A viewer whose agent is older still toggles.

- **Android emulators turn the way they are held too.** On an emulator streaming over gRPC, **Rotate** spins the device and turns its body a quarter clockwise, as on iOS, and a tap right after the turn lands where it is aimed; an app that does not support the orientation shows on its side, a turn made in an emulator window you started yourself shows in tapflow, and tapflow no longer stands the device upright when a session starts or turns it back when you leave — except when it starts the emulator itself and for a flow run. tapflow frees each AVD's rotation lock once, the first time it sees it, to clear the lock earlier versions set; a lock you set after that stays. Dashboard screenshots and recordings keep the body's orientation, while the MCP server's screenshots still follow the screen Android draws. Real devices and emulators without gRPC still toggle portrait/landscape. Upgrade the relay with the agent: an older dashboard draws Android emulators the old way.

- **Watching an iOS device costs the browser less.** The dashboard kept a full-resolution copy of the picture for recording and screenshots, redrawn on every display refresh, up to 120 times a second for a 30 fps stream. It is now redrawn only when a new frame arrives.

- **Streaming an iOS simulator costs the agent Mac less CPU.** The screen-capture helper no longer looks up the simulator's screen on every frame the simulator draws, copies each frame on the GPU instead of the CPU, and is built with optimisation: about a third of the CPU it used while the screen moves.

### Fixed

- **A recording of an iOS device in landscape is no longer saved sideways.** It is saved the way the device is shown on screen, as Android recordings already were.
- **Device audio plays without ticking.** The dashboard played the audio at the speakers' rate, which put a tick between audio chunks several times a second wherever the speakers run at 48 kHz, as most do; it now plays it at its own 44.1 kHz. The iOS audio helper also dropped part of a sample every 10 ms, which ticked too and delivered slightly less audio than the dashboard played, so playback ran dry about once a minute; it now resamples without a break. Because the helper changed, macOS asks the agent Mac once more for permission to record audio, which the Android host-mute needs too: until it is allowed, iOS audio is silent in the browser and an Android emulator's sound plays on the agent Mac. Allow it, or run `tapflow agent start` to show the prompt again.
- **An iOS recording is no longer small.** It was recorded at the size the device was shown on the page, under a third of the simulator's resolution; it is now recorded at up to the stream's resolution, frame included, held to 1920 pixels on its longest side.

## [0.30.0] - 2026-10-27

### Added

- **An app can be launched with launch arguments and environment variables.** A flow writes `launchApp: { arguments: { FIRDebugEnabled: true, apiHost: staging.example.com } }`, and MCP's `launch_app` takes `arguments` and `env`, so a debug switch such as Firebase DebugView or a staging host no longer needs its own build. iOS passes arguments as `-key value`, which the app reads with `UserDefaults`; Android passes them as intent extras typed by value, which the app reads from its intent. `env` sets the app's environment on iOS and fails the step on Android. A launch with either restarts a running app so it reads them. Values the two platforms cannot both carry are refused when the flow loads: fractions, and keys written with iOS's leading `-`. Run records show argument values and mask env values. Upgrade the relay and the agents together with the CLI or MCP server: with an older one the launch fails rather than running without its arguments.
- **Launch defaults per app in `tapflow.config.json`.** `launch.<bundle id>` gives an app `arguments` and `env` that every launch of it gets, from the dashboard's Launch button, MCP and flows alike, with `envFrom` reading a secret from `.env` by name. A launch's own values win key by key. Because defaults are launch arguments, the dashboard's Launch restarts a running app that has them. A device that cannot take a default launches without it and the relay logs a warning; run records name the defaults a launch applied. The relay refuses to start on an invalid entry or an `envFrom` variable that is not set.

### Fixed

- **Dragging on a device no longer stutters every second or two.** The agents paused the stream at a steady interval to read the Mac's memory and, on iOS with audio on, the simulator's processes; the pause was about 45 ms every 1.5 s on iOS. Those reads no longer hold up the stream.

## [0.29.0] - 2026-10-26

### Added

- **A coding agent using the MCP server is told how to test with tapflow.** Ask it to "test the login screen" and it can look up which cases to cover, what tapflow cannot test, how to check a finding before calling it a bug, and how to report, through the new `get_testing_guide` tool. Short server instructions also tell it to read the screen from the UI tree rather than screenshots and to release the device when done. The instructions cost about 400 tokens per session; the guide costs about 1,200, and only when the agent asks for it.
- **A flow run can boot its iOS simulator with almost every background service off.** `tapflow flow run --service-tier slim` makes the boot much lighter on the other sessions of the same Mac (measured on an 8 GB Mac: the CPU stayed saturated for 7–14 s instead of 20–49 s). It also turns off push, StoreKit, Wallet, photos, contacts, widgets, Spotlight and on-device models, so keep what your app needs with `--keep`, such as `--keep push,photos`. A device already running on another tier is restarted onto the one asked for, and a device a run left slim is put back on the usual services the next time a person starts it. Without the option nothing changes. iOS 18.5 and later.
- **A run's record says which services it asked its device to boot with.** A run started with `--service-tier` shows the request on the run page (`slim, keeping push`), so a flow that failed for want of a service can be told from the app's regression.
- **A device a run left with most services off is marked in the device list.** It reads **Most services off**, and the info card says a restart turns them back on. `tapflow doctor` counts devices by service tier.
- **`tapflow flow run` can pick flows by tag.** A flow can list `tags`, and `--include-tags smoke,login` runs only flows carrying one of them while `--exclude-tags flaky` leaves out flows carrying it, winning over an include. A flow left out is skipped, not failed: it is listed with why, counted on the last line and in the run record, and written to JUnit as `<skipped>`. When no flow runs at all, the run exits 2 before choosing a device rather than passing having tested nothing.
- **A flow can find an iOS text field by its placeholder.** A field with no label and no identifier could not be found by any selector; `tapOn: "Nickname"` now finds it by the hint text it shows. The placeholder is tried last, after a partial label, so a step that found an element before finds the same one, and it never matches in part. An `assertNotVisible` on such a field's placeholder text, which could not see the field and always passed, now fails while the field is on screen. MCP's `query_ui_tree` lists it as `placeholder`. Android follows in a later release.
- **A client can ask the relay for a device instead of naming one.** The new `device:lease` message has the relay choose a free device of a platform, or of a build's platform, make the client its holder and boot it in one step, so two clients asking at once never get the same device. It takes a device automation left running first, and otherwise boots one on the Mac with the most memory left that would let the boot through, so a burst of requests spreads over Macs. It never takes a device a person is using, started, or may come back to. `@tapflowio/flow-runner`'s `RelayClient` gains `lease()`; `agents:listed` lists `features: ['device-lease']` so a client can tell a relay that does not lease. `tapflow flow run --parallel` uses it.
- **`tapflow flow run --parallel N` runs flows on several devices at once.** The relay picks up to N devices, reusing ones an earlier run left up before booting more, and never takes a device a person is using. Each device is reset (unless `--no-reset`) and has the build installed, then takes the next flow until none are left, so a slow flow holds up only its own device. Without `--build`, name the platform with `--platform ios` or `--platform android`. A device that fails drops out and the others carry on; the JUnit report has a suite per device, and flows no device ran are reported as errors.
- **The run page shows which device each running flow is on.** `tapflow flow run` now says when it starts a flow, so the page marks that flow **Running on** its device instead of guessing the first one not yet reported. The record also keeps each device a run booted, ready for runs across several devices: the page lists them with their reset and a watch link each, and the runs list says how many a run shared.

### Changed

- **`tapflow flow run` resets the device before its flows.** A device that stays up between runs, or is shut down and booted again, kept what the last run left: app data, keychain items, permissions. Each run now clears the data of the build and the other apps its flows name (on iOS the build is uninstalled instead when the relay can say which app it is), and on iOS also resets the keychain, the privacy permissions `simctl privacy` manages, the pasteboard and the simulated location. Those iOS resets cover every app on the device, so a run pointed at a device someone is using clears their sign-ins too; root certificates added with `simctl keychain add-root-cert` stay trusted. On an Android emulator streaming over gRPC it also clears the clipboard. The run prints what it reset, and the run page shows it. Pass `--no-reset` to keep the device as it is. This needs the agent and relay from this release; with an older one the run says the device was not reset and goes on.
- **Automation keeps a bounded number of devices running on each Mac.** A flow run or AI agent leaves its device running when it finishes, so devices used to pile up until the Mac ran short. Each Mac now allows automation half its memory in GB in devices (4 on an 8 GB Mac, at most 8), with an Android emulator counting as two; set `TAPFLOW_MAX_AUTOMATED_DEVICES` to change it. When a run needs one more, the relay shuts down the longest-running device automation started that nobody is using. If all of them are in use, the run is refused with `host-at-capacity` and waits like any other busy Mac. While the Mac's memory is critically short, each run turned away for it also shuts down one such idle device, so the memory they hold is freed. Devices a person started are never counted or shut down. A device a person had stopped using, which a run then borrowed, now shuts down after the idle timeout once the run leaves, as it would have without the run.
- **A Mac boots one device at a time, and a person goes first.** A booting simulator or emulator slows every other session on its Mac for 30 to 90 seconds; a device that has finished booting does not. The relay now lets one boot through per Mac and holds the next until the first has settled. A flow run or AI agent asking to boot in that time is refused with `host-booting`, and `tapflow flow run` waits and tries again, letting go of the device while it waits, for up to `--admission-timeout` seconds (600 by default) before exiting with code 2. A person's boot is never refused: it waits at most 60 seconds, ahead of any waiting run. While the Mac's own memory pressure is critical, no new device is started there: a run or AI agent is refused with `host-memory-critical` and waits the same way, and a person's boot waits within the same 60 seconds. This needs agents from this release, which report the pressure; an older agent leaves it out of the decision. Joining a device that is already up is no longer refused for high CPU while a boot is settling on that Mac. Upgrade the CLI and MCP server with the relay: an older `tapflow flow run` or MCP server reads the refusal as a failed boot.
- **The dashboard says when your device is waiting its turn.** While another device starts on the same Mac, the viewer shows that yours starts next instead of a plain "Starting device…", or that the Mac is low on memory when that is what it waits for. The Mac picker follows the relay's own judgement: a Mac at high CPU because a device is starting there can still be picked, and its card says a device is starting. A Mac short of memory can still be picked while one of its devices is on, and the devices it would have to start are marked **Not enough memory to start** instead of failing after you pick them.
- **A flow whose `appId` is not the build's is skipped instead of run.** With `--build` (or `run_flow`'s `buildId`), each flow's `appId` is compared with the build's bundle id; until now it was read only by `clearState`, so a flow for another app ran and failed on its first selector, which read as a regression. The skip line names both ids. If you run flows against a build whose id differs from their `appId`, such as a debug build with `applicationIdSuffix ".debug"`, set `appId` to that build's id or remove it; a run where every flow is skipped exits 2. The check needs a token with `builds:write` (an API-type token); with a `view` token or none, the runner says so in one line and runs every flow as before. Upgrade the relay with the CLI to keep skipped flows in run records: an older relay does not record them, and the CLI warns once and records the rest.

### Fixed

- **Wallet's background service no longer crashes at start-up on a Lean mode simulator.** Lean mode turned off a service it depends on, and it crashed as it started in 3 of 7 lean boots measured, which could fail a Wallet or StoreKit test for no visible reason. That service now stays on, and `--service-tier slim --keep wallet` keeps it too; a simulator picks this up the next time it starts from off.
- **An iOS simulator whose service override record is damaged gets its services back.** Before, the next boot recorded the services that were off at that moment as the device's own settings, and they stayed off for good.
- **A tester reconnecting to a running device is no longer refused when the Mac is short of memory.** The dashboard rejoins its session after every connection drop, and the relay judged that rejoin like a new session: once other devices had pushed memory past `TAPFLOW_RESOURCE_THRESHOLD_PERCENT`, a tester whose Wi-Fi blinked lost the device they were using. A device tapflow has already brought up is no longer refused for memory when a person joins it, since booting is what uses it. A join is still refused while CPU is over the threshold, because starting a stream is what loads the CPU; a flow run or AI agent is still refused for memory too, because it starts a UI-tree runner on the device; and a reconnect during the boot itself is still refused.
- **A tap on an Android emulator no longer sticks.** A tap's release could reach the emulator before its press while the emulator was busy, most often right after an app was installed; the touch then stayed pressed and the app ignored that tap and the next. Touch events now go to the emulator one at a time, each after the emulator has answered the one before; a call that times out is not waited on, so a slow emulator may still apply it late. This affected taps from the dashboard, flows and AI agents alike.
- **An Android slider or selected tab can be found by its id.** The UI tree dropped a node that was neither clickable nor labelled even when the app had given it an id, so a Compose `Slider` and the selected item of a navigation bar were missing. They are kept now, as on iOS. Two results can change for an existing flow: a `role` + `index` selector may count a newly kept node, and an `assertNotVisible` by id on such a node, which always passed because the node was never in the tree, now waits for it to go.
- **An Android tree is no longer refused because of one element at the screen's edge.** A node flush with the right or bottom edge could round to just past it (`y + height = 1.0001`), and the flow runner and the MCP server refuse the whole tree for one element outside the screen.
- **A flow or an AI agent can switch an iOS toggle.** Their taps had no duration, and a `UISwitch` ignored most of them (3 in 20 on iOS 26.5); a tap now lasts at least 50ms, and 20 in 20 toggle.
- **An iOS text field with placeholder text can be found by its identifier.** The UI tree reported its identifier with the placeholder glued on, so a flow step or an MCP selector naming the field by `id` never matched it. The same parse dropped the label of a selected element, so a selected tab could not be found by its text.

## [0.28.1] - 2026-10-21

### Added

- **A dashboard link shows a preview image.** Pasting a dashboard link into a chat app now shows the tapflow banner, with a title and description, when the app's crawler can reach your relay. The image is served by the relay itself, so nothing is fetched from outside.

### Changed

- **Dashboard notifications are set in the dashboard's font (Inter)** on every system, instead of each operating system's own interface font.
- **Dashboard notifications use the dashboard's own toast styling** (shadcn's current Toaster). Their icons match the rest of the dashboard, and the "uploading" toast takes the dashboard's popover colors. Success, error, warning and info keep their colored backgrounds.

### Fixed

- **The account button in the collapsed dashboard sidebar is named after you.** Collapsed to icons it shows only your avatar, and without a picture a screen reader announced just your initial, and voice control could not reach it by your name. Your name and email stay hidden on screen but are now part of the button's name.
- **A nickname or team name of only spaces is no longer saved.** Settings refuses it, and the relay trims both names: a blank nickname falls back to your email's local part in the sidebar and on comments, a blank team name keeps the current one. It used to show as a blank name and an empty avatar circle. A name already saved as spaces stays blank until it is saved again.
- **Leaving a QA session now shuts its device down.** Going to another page with a device running left it running, unused, until the relay's idle timeout (5 minutes by default).
- **The comment box in a QA session recovers from a failed post.** If the relay could not be reached, Post stayed greyed out; if it refused the comment, nothing was said. Either way it now says the comment was not posted and keeps your text. A rejected image no longer leaves the earlier one attached, and the same image can be picked again after posting.
- **Flow Runs no longer jumps when its runs finish loading.** The placeholder rows shown while waiting were 6px taller than a run, so the table shrank as the runs arrived.
- **The App Center's version search matches `%` and `_` as typed.** They were read as wildcards, so searching for `%` listed every build and `1_0` also found `1.0.5`.
- **The dashboard sidebar closes on a phone once you pick a page or go back.** Below 768px the sidebar opens as a sheet, and following a link in it used to leave the sheet covering the page it had just opened.

### Security

- **Update Node.js to 22.23.4 or 24.22.1, or later.** Node.js's [October 2026 security release](https://nodejs.org/en/blog/vulnerability/october-2026-security-releases) fixes ten vulnerabilities in Node.js itself, four rated High, among them an out-of-bounds write in its Brotli decoder and ways around TLS certificate hostname checks. tapflow runs on the Node.js you installed, so upgrading tapflow does not update it; `node -v` shows which one you have. The Docker image for this release is built on Node.js 24.22.1.

## [0.28.0] - 2026-10-20

### Added

- **See what the coding agent does while you watch it.** The watch page of an AI session lists, beside the device, each tap, swipe, key, button, typing, app launch and install, cleared app data and opened link as it happens, and shows a blue cursor on the device that stays at the last tap and glides to the next. A flow run through `run_flow` or `tapflow flow run` adds each step's name as it starts. Typing shows only how many characters, and an opened link, a character key and the text a step types are never shown: everyone signed in can watch. Nothing is stored, so the list starts when the page opens. See [Watch the device a coding agent drives](https://www.tapflow.dev/automation/mcp-server#watch-the-device).

- **A failed `tapOn` suggests the line to use instead.** When a `tapOn` matches nothing or more than one element, `tapflow flow run` prints up to three `try:` lines taken from the screen at the moment it failed, for example `try: tapOn: "Sign in"`. Each is checked to tap exactly that element on that screen. They are kept in the run record, shown on the run's page under **Try instead** with a **Copy** button, and returned by the MCP server's `get_run`. No AI is involved. An input field is suggested by its `id`, never its label, so what was typed into it stays out of logs. An image is suggested only when its name matches the one you wrote, ignoring case, spacing and punctuation, since its name is usually an asset name rather than text on the screen. A failed `assertVisible` gets no suggestions, because similar text there can hide a regression. See [Selectors](https://www.tapflow.dev/automation/flows#selectors).

- **Watch the device your coding agent is driving.** `connect_device` returns a dashboard link (`watchUrl`) and a coding agent hands it to you as it starts testing; open it to watch the device live, read-only: nothing you click reaches the device. `tapflow flow run` prints the same kind of link on a `watch this run:` line, except in CI, where the link would show the relay's address in the log. In the QA session's device list, a device an AI client holds now says which one is driving it. Up to 4 people can watch a session. An unauthenticated connection from the relay's own Mac cannot watch.

- **`tapflow flow run` records each run on the relay.** With a token, the run's flows, steps, the screen each flow failed on or ended on, device and build are sent to the relay as it goes, and in CI the provider, branch, commit and a link to the CI run too. Recording never changes the result or the exit code: a relay that does not answer or refuses gets one warning line, and the end of a run waits at most 10 seconds for it. `--no-record` turns it off. A cancelled run (`SIGINT`/`SIGTERM`) now leaves its session and exits `130`/`143`. The token needs `builds:write`, which the API-type token already has.

- **A Flow Runs page.** The dashboard's new **Flow Runs** page lists what `tapflow flow run` recorded and appears in the sidebar once the first run is recorded. It opens on CI runs, filterable by source, status, flow name and build. A run that failed only on the environment (the device, the agent or the relay) is marked **Environment problem** in gray, so an app failure in red stands out in the list. A run's page shows each flow's steps, failure message and screenshot, a passed flow's last screen as the evidence that it passed, tells an app failure from an environment problem or a runner that disconnected, and offers **Watch the device** while the run is in progress, so CI runs can now be watched by anyone on the team. Outside CI, `tapflow flow run` prints the run's page link when it ends.

- **Each flow a run records keeps its video.** A recorded `tapflow flow run` sends each flow's video to the relay as the flow runs, cut from the device stream it already receives, and asks iOS agents for H.264 to do it; a run's page on the dashboard plays it inside the device frame, with each step and any missing stretch marked on the timeline, and anyone who can view runs can read it through `/api/v1/runs/:id/flows/:idx/video`. Video never changes a run's result: a relay that refuses it gets one warning line, the record carries on, and at the end of a run the record is sent first. Videos are stored in `run-videos/` in the data directory. Passed flows' videos are kept 3 days, all videos together are capped at 20 GB, and the relay stops storing a video rather than let a chunk bring the disk below 1 GB or 10% free, whichever is larger; that video ends early. When the cap is reached, passed flows' videos go first. Both limits are team settings, set with what is in use in **Settings → Default → Flow run videos**. Backing up `run-videos/` is optional; see [relay operations](https://www.tapflow.dev/operate/relay-operations).

- **Replace a token without re-registering the MCP server.** The MCP server and `tapflow flow run` now read their token from `--token`, then `TAPFLOW_TOKEN`, then a credentials file in your home directory (`~/.config/tapflow/credentials.json`), with one token per relay. When the relay refuses a token, they read the file again and retry, and the MCP server reconnects with the new token on its next tool call; call `connect_device` again afterwards, since the relay releases the old connection's sessions. The MCP server no longer needs a token to start on the relay's own Mac, where only `screenshot`, `query_ui_tree`, `list_builds`, `list_runs` and `get_run` need one. A refused token now names the relay, where the token came from, and how to fix it, instead of `Unauthorized`. `tapflow token set` stores a token in that file after checking it with the relay, and `tapflow token status` says which relays have one and whether it still works. See [Keep the token in a file](https://www.tapflow.dev/automation/mcp-server#token-file).

- **A coding agent can read run records and repair a failed flow.** The MCP server's new `list_runs` and `get_run` tools read the runs `tapflow flow run` recorded on the relay: each failed flow's steps (a passed flow's step count), failure message, whether the failure was the app or the environment, the flow file's path, and screenshots of up to four failed flows (one that is missing, unreadable or over the 4 MB total is left out, and the answer says so). The agent edits the flow and replays it with `run_flow`; nothing is written to the relay. See [Fix a failed run](https://www.tapflow.dev/automation/mcp-server#fix-a-failed-run).

### Changed

- **Dashboard overlays open and close with a short fade and scale.** Dialogs, menus, selects and tooltips fade and scale; the mobile sidebar slides. They used to appear and vanish instantly: their motion classes need the `tailwindcss-animate` plugin, which was never installed. It is now. If your OS is set to reduce motion, they still open instantly.

- **The MCP server, and `tapflow flow run` when it is not recording video, no longer download the device's stream.** Neither reads it, and an iOS session sends about 34 Mbit/s of JPEG, which a remote MCP server or CI runner used to download only to discard. They now ask the relay for no frames when they join a session (`stream: false` on `session:start`); a teammate watching the session still gets the stream. An older relay ignores the request and keeps sending, as before.

- **Read-only copy fields in the dashboard use the same text size as other fields.** The invite and reset links, the API token, the agent command, and `tapflow admin init` were 12px on a phone while every other field was 16px; they now match. A desktop browser already showed them at 14px and is unchanged.

- **Dashboard pages show the shape of what is loading.** App Center's build list, Mac Resources' charts, and the Team and Tokens tables draw a skeleton of their content while it loads, instead of a "Loading…" line. A load that answers within a quarter second shows nothing, so a fast relay does not flicker.

### Fixed

- **A build upload whose file part has no file name is refused with 400, not answered 500.** A multipart upload that sent its file as `application/octet-stream` without a `filename` failed with a server error; it now gets the same "Only .app.zip / .tar.gz (iOS) or .apk (Android) files allowed" answer as any other unsupported file.
- **Adding an app whose bundle ID is taken is refused.** In App Center, **+ Add App** with a bundle ID that an existing app already has now shows "App with this bundle ID already exists" and adds nothing, whatever platform you pick. It used to create a second app, and builds uploaded without choosing an app, as CI does, never reach it: they go to the first app, which becomes **Both** when a build for the other platform arrives. For an app on iOS and Android, add it once with **Both**. Apps already duplicated are left as they are. To remove the extra one, delete it in **Settings → Default → Apps**, which deletes the builds uploaded to it too.

- **Platform badges say iOS, not Ios.** App Center's build rows, Settings → Apps and the QA session's "No agents available" line now name the platform `iOS`, `Android` or `Both`.

- **Long dashboard pages no longer scroll the whole window.** On Settings → Default and other long forms the window grew a second scrollbar and the header could scroll out of view, because a screen-reader-only status line near the bottom of a form was stretching the page. Only the page area scrolls now.

- **The dashboard no longer flashes light before switching to dark mode.** With dark mode set, or the system theme dark, each page load first painted light while the app loaded. The theme is now applied before the first paint.

- **Re-booting a running iOS simulator no longer leaves an audio helper behind.** `tapflow flow run` and the MCP server boot the device on every run or connect, and the dashboard does the same when a tester re-selects a running simulator. Each boot started audio capture without stopping the previous one, leaving an `audiotap-helper` process and a 1.5-second poll running each time. A boot now stops the previous capture first.

- **The first step of an iOS flow no longer times out right after the device boots.** The iOS agent started the runner that reads the UI tree only when the first step asked for it, which takes 8 to 9 seconds right after a simulator boots, so a first `assertVisible` or `tapOn` with the default 10-second timeout could fail. The agent now starts it as soon as a device that `tapflow flow run` or the MCP server booted is ready. A device booted from the dashboard is not affected, since a manual session never reads the UI tree and the runner takes about 650 MB of memory per device. Every tree query also used to fail for up to a minute after the simulator was shut down outside tapflow, or after the runner process was killed; the agent now starts a new runner instead.

- **iOS flows and the MCP server can read the UI tree of two simulators at once.** The iOS agent ran one UI-tree runner for all devices, so reading a second device stopped the first one's runner and each switch cost a cold start of 3 to 9 seconds inside the step's timeout: two flows in parallel on two simulators, or the MCP server on one device while a flow used another, failed steps for no visible reason. Each simulator now has its own runner. A runner also could not tell its port was taken: with a second agent on the same Mac (a development checkout beside an installed one), one simulator's UI tree could be read from the other. Each runner now picks a free port itself and is checked to be the one the agent started. Stopping `tapflow agent start` or `tapflow start` with `SIGTERM` (`kill`, a process manager) now stops these runners too, as Ctrl+C already did; each used to outlive the agent at about 650 MB.

- **Android flows and the MCP server can read a screen that never stops changing.** The Android agent read the UI tree with `uiautomator dump`, which waits for the screen to be still for a second and gives up after ten, so on a screen that redraws a label continuously, such as a running stopwatch, every `tapOn`, `assertVisible` and `query_ui_tree` failed with `could not get idle state`. The agent now reads the tree with a small helper that waits at most a second and then reads the screen as it is, so such screens work. Reading a screen that is still is also faster, 1.3 s instead of 2.05 s on an emulator. A device whose system image lacks what the helper needs uses `uiautomator dump` as before.

- **Launching an Android app waits until the app has drawn its first frame.** The Android agent launched with `monkey`, which returns before the app even has focus, so a step sent right after the launch could reach the launcher. It now launches the way the launcher does and waits for the first frame (`am start -W`), at most 10 seconds, for `tapflow flow run`, the MCP server's `launch_app` and the dashboard alike. An app that is already running still comes forward on the screen it was on. An app with two launcher activities, or a device without `cmd package`, is launched with `monkey` as before.

- **A `scroll`, `swipe`, `inputText` or `pressKey` right after `launchApp` is no longer lost.** `launchApp` ended as soon as the app's process started, so a step that does not look for an element could reach the app before its screen was up; the app ignored it, the step passed anyway, and the flow failed on a later step. `launchApp` now waits until the app's screen holds still: the role, label and id of every element in the UI tree unchanged for a second, so an app that draws its own splash (Flutter, for one) is not taken as ready on the splash. It never fails on that wait: a screen with nothing in the UI tree, such as a game or a canvas, moves on after that second, and a screen whose labels keep changing moves on 3 seconds after it was first read. A splash that holds still for longer than a second can still be taken for the first screen. A failed step's message also no longer ends in `last query error: … aborted due to timeout` when the screen was read and the element simply never appeared: that was the run cutting off its own last query at the deadline, not an error.

- **iOS flows no longer fail on any screen with content scrolled or animated off it.** The iOS agent reported such elements with positions outside the screen, and `tapflow flow run` and the MCP server refused the whole UI tree for one of them, so every selector step failed with `ui-tree query returned an invalid response shape` on a list, a carousel or a long page. The agent now clips each element to the screen and leaves out one wholly off it, as the Android agent already did.

- **The npm packages carry the license texts they need.** `tapflow` listed `LICENSE` in its `package.json`, but the file was missing from the package directory, so the published package shipped without it. The Android and iOS agents ship Apache-2.0 code (scrcpy-server and the Android Emulator's `emulator_controller.proto` in the Android agent, logic derived from baguette in the iOS agent) and now include the Apache License text and a `NOTICE` naming it; the repository's `NOTICE` also credits `emulator_controller.proto`, which it used to leave out.

- **Xcode installed under another name is found.** `tapflow doctor` and `tapflow setup ios` reported Xcode as missing unless it was at `/Applications/Xcode.app`, so an Xcode installed by `xcodes` (`/Applications/Xcode-27.0.0.app`) failed both. They now use the Xcode `xcode-select` points to, then `/Applications/Xcode.app`, then any other `/Applications/Xcode*.app`, and `setup ios` selects that bundle rather than `/Applications/Xcode.app`.

- **Deleting an app works when one of its builds has a session recording, and removes the files.** It used to fail with an error in that case, and otherwise left every build file of the app on disk. Deleting an app now removes its builds' recordings and files the same way the expiry purge does.

- **`tapflow setup ios` and the docs no longer say Xcode comes only from the App Store.** Setup still opens the App Store, and now also names Apple's developer site, where Xcode is published too.

## [0.27.1] - 2026-10-09

### Added

- **An agent that drops off the relay can be diagnosed afterwards.** `tapflow logs` now records agents connecting, an agent's connection closing or being replaced, and the relay ending a connection that stopped answering, with the agent's name and how long since it last answered, and notes when the relay's own check ran late because the relay was held up or the machine slept. The agent's "relay disconnected" line gives the close code, any network error, and how long since the relay last checked on it. In the terminal output, a process held up for about three seconds or more prints a `[stall]` line saying for at least how long and whether it was busy or waiting; under `tapflow start` the relay and agents share that line.

### Changed

- **Relay and agent output lines start with the local time** (`HH:MM:SS.mmm`), so a disconnect can be put in order against what happened around it. `tapflow logs` keeps its UTC timestamps. If your log collector adds its own time, lines now carry two.

### Fixed

- **A failed upload leaves nothing behind.** A build, comment attachment or recording upload that fails no longer leaves a partial file on disk or a file held open. An avatar or team logo upload that fails or is over the 2 MB limit keeps the current image; it used to be overwritten with a broken or truncated one.

- **An iOS device whose frame could not be built is shown anyway.** When the agent cannot build the device frame (a model Xcode has no frame for, a failed render, or a slow first build that ran out of time), the viewer used to sit on its loading placeholder for the whole session while the device ran behind it. It now shows the screen without a frame and says the side buttons (lock, volume) are unavailable for that session. Upgrading the relay is enough; the agent is unchanged.

- **The "waiting for a frame" notice is readable over the device screen.** After a restart or a stalled stream the text sat directly on the last picture; the screen is now dimmed behind it, and it says "Waiting for next frame" there instead of "first frame". It also no longer flickers on for a moment every half minute over a still screen.

- **Booting an iOS device no longer freezes the agent while it prepares the device frame.** The frame was built with blocking calls, a `simctl` query on every boot and image renders the first time a model was used, so every session on that Mac stopped responding for seconds. It is now built in the background with time limits and kept per model while the agent runs.

- **The agents recover more gracefully from a misbehaving device.** An iOS screen stream that keeps ending before its first frame is retried with a growing delay instead of in a tight loop, and a stream that failed can no longer end the agent when its session closes. A reconnect no longer hangs on a stuck `simctl list`; it gives up after 10 seconds and tries again. On Android, stopping the host-speaker mute no longer blocks the agent.

- **Installing an iOS build no longer freezes the agent.** Unpacking the `.app.zip` or `.tar.gz` and removing the temporary files held the agent's event loop, so on a large build or a busy Mac its other sessions stopped responding and the relay could drop its connection.

### Security

- **An error on one WebSocket connection or upload no longer affects the relay.** It ends that connection or request only. Upgrading is recommended.

- **A reverse proxy that forgets `X-Forwarded-For` is now flagged.** With `TAPFLOW_TRUSTED_PROXIES` set, a request from a listed proxy without that header is treated as coming from the proxy itself. For a proxy on the relay host that means local, with no sign-in. This is by design, because the host's own agent and CLI connect the same way, but `SECURITY.md` said the opposite. The documentation is corrected. The relay now states the rule at start and warns once when a listed proxy sends `X-Real-IP`, `X-Forwarded-Proto` or similar without `X-Forwarded-For`. Behind a same-host proxy, check that it sends the header, or point it at the tunnel port. Thanks to @jourasharsy, who reported this alongside [GHSA-pq37-jfvf-hhhc](https://github.com/jo-duchan/tapflow/security/advisories/GHSA-pq37-jfvf-hhhc).

- **The MCP server is on `@modelcontextprotocol/sdk` 1.31.0.** The SDK's OAuth client could send credentials to an authorization server the MCP server chose ([GHSA-6qxp-vccf-f47h](https://github.com/advisories/GHSA-6qxp-vccf-f47h)). tapflow's MCP server never uses that client, so it was not affected, but the update clears the warning for anyone auditing their install.

## [0.27.0] - 2026-10-07

**Upgrade now.** This release fixes an unauthenticated file read in the relay that exposes its database and JWT secret ([GHSA-pq37-jfvf-hhhc](https://github.com/jo-duchan/tapflow/security/advisories/GHSA-pq37-jfvf-hhhc)), and a webhook check that let a destination reach the relay's own machine ([GHSA-32j8-75h9-978f](https://github.com/jo-duchan/tapflow/security/advisories/GHSA-32j8-75h9-978f)). If your relay was reachable by anyone you do not trust, follow the steps under Security after upgrading.

### Breaking Changes

- **`@tapflowio/protocol`: `network:state` can carry no `offline`.** `NetworkStatePayload` gains `NetworkUnobserved`, sent when an Android device has never been read, so `payload.offline` is `boolean | undefined`. Migrate: treat `payload.offline === undefined` as unknown position; do not read it with a truthy test, which draws it as online. Code built against the old types keeps compiling unless it assigns `offline` to a `boolean`, and agents still send a boolean whenever they know; the dashboard shipped in the relay already handles it (see Fixed). Android's in-process `networkState()` returns this payload instead of throwing for a device it has never read.

### Added

- **`@tapflowio/agent-core` exports the capability vocabulary.** `KNOWN_AGENT_CAPABILITIES` lists every capability an agent can announce, and `AgentCapability` is derived from it. `isAgentCapability()` tells whether a string is in that vocabulary, and `hasCapability()` checks an announced list, which stays `string[]`. A third-party agent still declares only the capabilities it implements.

### Changed

- **An Android emulator that runs out of space makes room and installs anyway.** When a build fails to install because the emulator's storage is full, tapflow now rolls back the Play Store updates of the Google apps Lean mode turns off (the Google app, YouTube, YouTube Music and Digital Wellbeing), whether or not Lean mode is on, and tries again for about 9 seconds while the space comes back. Those apps return to the version the emulator shipped with and lose their data; Play services, WebView and the Play Store are never touched, and an app that was turned off stays off. This happens only on an emulator tapflow started. If there is nothing left to roll back, or it is still not enough, you see the storage-full message as before, which says to use Full reset.

- **Pressing the device frame's body on iOS no longer presses a side button.** The press area of volume, Action and power reached all the way to the screen, so a click on the black frame between a button and the screen pressed the button. It now stops where the frame begins, on iPhone and iPad alike, including iPad buttons on the top edge. Along the edge the press area is now the button's own length, where it used to run about 40 px past each end of it, and outside the device it still ends where the frame's image does.

- **Every form that sets a password says how long it must be before you submit.** The first-admin setup, invitation, password reset and the password change in **Settings** show "Use at least 8 characters" under the new password field. Before, the rule appeared only as an error after a submit had been refused. Screen readers hear it as the field's description. A refused submit replaces it in the same place with the error, which states the rule itself.

### Fixed

- **The dashboard says why Launch app failed.** A failed launch stopped the spinner and showed nothing, so the button looked like it did nothing. It now shows "The app did not launch" and why.

- **Launch app opens the app on Android emulators.** Pressing it stopped the spinner and nothing opened. tapflow launches apps with Android's `monkey` command, which stops before sending any event on a device with no physical system keys, and emulator profiles such as Pixel have none. A flow's `launchApp` step failed on the same emulators for the same reason. tapflow now tells `monkey` to send no system-key events, so the launch goes through.

- **Android shows the network state as unknown when it has never been read, instead of on the network.** If tapflow could not read airplane mode when an emulator booted, or when the network toggle failed before any read had worked, the toggle showed the device as online, even if someone had taken it offline in the emulator itself. It now shows the state as unknown and says tapflow could not read it. A dashboard from before this release still shows such a device as online, as it did before.

- **The MCP server can drive a relay on another machine.** It sent its token on REST calls but not on the WebSocket that carries every device command, so a connection to the relay from outside localhost was refused. The API-type token the MCP docs ask for (`view`, `builds:write`) now reaches the socket, where `view` is the scope the relay checks. When the relay refuses the socket anyway, the error names its close code and reason.

- **The iOS network toggle keeps working when you launch the same app again while it is running.** Launching it again from the dashboard started no new process, but tapflow threw away the app's report that its network hooks were in place, so the toggle said to launch the app for the rest of the session. That report is now kept. If you launched a different app in between, the toggle says tapflow cannot tell the first app it is off the network until you close that app and launch it again.

- **The iOS status bar comes back after you turn the network back on.** If the simulator refused to clear the status bar, it went on showing No Service while the app's requests succeeded, until you turned the network off and on again. tapflow now tries again, and if that fails too, resets the bar the next time you use the toggle on that device, even when the toggle itself cannot go through.

- **The iOS screen has rounded corners in Firefox on macOS.** While the stream was running, Firefox showed the simulator screen with square corners that stuck out over the device frame, because of a Firefox bug in how it draws large, constantly updating canvases. The dashboard now works around it in Firefox on macOS; other browsers were not affected and are unchanged.

- **An Android install that fails for lack of space says so.** On an emulator whose storage had filled up, installing a build showed `Install failed: Exception occurred while executing 'install': android.os.ParcelableException: java.io.IOException: Requested internal only, but not enough space`. It now says the device's storage is full and to turn on **Full reset** and pick the device again, which erases everything on it, raising `disk.dataPartition.size` in the AVD's `config.ini` first if you want a larger partition. Emulators with the Play Store fill up on their own as Google apps update in the background, so this can happen with a build that installed fine a month earlier.

- **Rotation stays in step with the device after the agent restarts or the page is reloaded.** Rotate used to tell the device to turn rather than where to turn. After an agent restart the agent forgot the device was in landscape, so leaving the session turned it landscape instead of back, and from then on every press showed the opposite of what the device did: the frame upright around a sideways picture, with taps landing in the wrong place. Rotate now says which way to face, and a session always starts in portrait: an iOS simulator is turned upright when it boots, and an Android emulator is too if it was locked in landscape. An emulator set to auto-rotate is left as it is. Holding <kbd>⌘</kbd> <kbd>⇧</kbd> <kbd>O</kbd> turns the device once.

- **An iOS frame button shows as pressed for as long as you hold it.** Pressing a button on the device frame within a tenth of a second of releasing one, the same button or another, made it look released while it was still held, because the earlier release's timer cleared the image. The press itself always reached the device; only the picture was wrong.

- **The placeholder shown while a device boots has the device's shape.** It used to be phone-shaped for every device, so an iPad or an Android tablet changed shape the moment it came up. An iPad or a foldable now boots behind an upright tablet shape, and an Android tablet behind a sideways one, the way each comes up. To know this before the device is running, the Android agent now reads each emulator's settings and reports whether it is a phone, a tablet or a foldable. A flip phone counts as a phone, and TV, Wear, desktop and car emulators report nothing and keep the phone shape.

- **An iPad's volume buttons are named by what they do in landscape.** iPadOS raises the volume with whichever button is on the right or on top as the iPad is held, so after rotating an iPad Pro the button whose tooltip said "Volume Up" lowered the volume. The tooltip now follows the effect. Pressing a button still sends the same physical button as before, as on a real iPad. To tell the two apart, the iOS agent now reports whether each device is an iPhone or an iPad when it registers. With an older relay or agent that information is missing, and the tooltips keep the physical names.

- **Shift+Arrow selects text on Android.** Holding Shift with an arrow key, Home, End, Page Up or Page Down used to move the caret on Android devices, so you could not select text from the keyboard. The modifier now reaches the device: Shift selects, and <kbd>⌘</kbd> (or Ctrl) with an arrow moves or selects a word at a time. Android 12 and older cannot receive a held modifier, so there those combinations show "That input is not supported on this device" instead of moving the caret. Other keys, such as Shift+Space, type as before.

- **The Android agent finds your emulators without `ANDROID_HOME`.** With the SDK installed by Android Studio and `adb` on your `PATH` but no `ANDROID_HOME`, `tapflow doctor` passed and the agent connected, yet it reported 0 devices, even with an emulator running. The agent now also looks in the places doctor checks: `ANDROID_HOME`, `ANDROID_SDK_ROOT`, the standard SDK folder, and finally `PATH`. If it still cannot list your AVDs, it logs why once instead of staying silent.

- **The viewer says in words whether your keystrokes go to the device.** The Focus row in the card beside the device now reads `Focus · On` after you click the screen and `Focus · Off` once you click elsewhere. Before, only its colour changed, from grey to green, which is hard to tell apart for some people, and a screen reader heard only "Focus", with no state.

- **An Android tap made while the stream restarts no longer lands somewhere else.** A gesture could begin on the adb input path and end on the video channel, which had just come back: the device got a release with no press, reported as delivered, and a stray release that later fell to the adb path could tap where the abandoned gesture had been. A gesture now ends on the path it began on, and one whose path was replaced in between is released and answered as no longer in progress.

- **Two Android boots of the same device no longer leave a stream running that nobody stops.** A boot that a newer one replaced while its video was still starting used to finish setting it up anyway: a scrcpy server or an emulator capture then ran for as long as the agent did, or took the place of the newer boot's own stream. It now stops what it started and leaves the newer boot alone. A boot whose emulator was stopped by a Full reset in the meantime used to report the device ready with no picture ever arriving; it now fails with a message that says to boot again, and a stream that dies because its emulator is gone is reported instead of dropped.

- **A screen reader reads a form's field errors once, not twice.** After a refused submit the field that receives focus had its error read as its description and again as a live announcement. Each field's error is now its description only, and focus moves to the first invalid field once that field describes its error, so the error is read once as focus arrives. A hidden announcement per form says how many fields need attention, which covers the fields focus never reaches, and leads with the error of a field that already had focus when Enter was pressed in it. Nothing changes on screen.

- **A device shutdown that fails now says so.** iOS used to answer a failed `simctl shutdown` with nothing, so the caller waited out its deadline; Android answered a failed `adb emu kill` with success while the emulator kept running. Both now send `device:shutdown-error`, and when `adb emu kill` fails Android checks the process table before answering, so an emulator that was already exiting still reports done. The stream has already been stopped by then, and the message says so. **Upgrade the relay before the agents**: a relay older than this release drops the new error, so a failed shutdown on an upgraded Android agent goes unanswered instead of being reported as a success.

- **A shutdown requested without joining the session gets its answer.** An MCP client could shut down a device nobody held, but the result went only to the session's holder, so the client waited 30 seconds and reported a timeout for a shutdown that had happened. If the agent goes away for good before answering, the caller is told the outcome is unknown.

- **A `device:boot` stranded by an agent restart is settled by the relay, which answers it fast with the rebound cause.** The relay tracks in-flight boots by the agent socket they reached and answers only those tied to the replaced agent with a correlated `device:boot-error`, after `session:rebound` — so a boot the new agent is already handling completes instead of failing with "never saw this request". The failure reads as environmental; pending screenshot and UI-tree requests for rebound sessions are rejected with `Agent restarted`, while shutdown requests follow the session. A boot issued after the rebound restores the binding as before. **Mixed versions:** a new client against an older relay waits out the boot deadline again, as before #865; slower but correct, and intentional, since the relay and the clients upgrade separately.

### Security

- **An unauthenticated request can no longer read files outside the dashboard's directory — upgrade now.** The relay served its dashboard by joining the request path onto the dashboard's directory without checking where the result pointed, so a request such as `GET /../../etc/passwd` from anyone who could reach the relay port — the LAN by default, or the internet through a raw-TCP tunnel — returned the file. That includes the relay's database and its JWT secret (the `jwt-secret` file in the data directory, `.env`, or on Linux the process environment), which together are enough to sign in as any member, Admins included ([GHSA-pq37-jfvf-hhhc](https://github.com/jo-duchan/tapflow/security/advisories/GHSA-pq37-jfvf-hhhc)). If your relay was reachable by anyone you do not trust, after upgrading:
  - **Replace the JWT secret**: delete `jwt-secret` in the data directory and restart, or set a new `JWT_SECRET`. This signs everyone out.
  - **Revoke every access token**, then issue new ones for CI and agents. A new secret does not revoke them, and each member sees only their own tokens: `sqlite3 <data directory>/tapflow.db 'DELETE FROM personal_access_tokens'` removes them all, and a password-reset link removes one member's.
  - **Have members change their passwords**, since the database holds their hashes.
  - **Check Settings → Team** for members, roles and pending invitations you do not recognise, and `GET /api/v1/webhooks` for endpoints you did not add.
  - **Rotate the other credentials in `.env`** — SMTP password, DNS or ACME API tokens — and your TLS private key if the relay holds one.

- **A webhook can no longer reach the relay's own machine or a cloud metadata address.** Registration refused `127.0.0.1` and `localhost` by name but not a hostname that resolves to loopback, such as `foo.localhost`, and delivery followed redirects. Anyone who can manage webhooks (Admin, Developer, QA, or a `builds:write` PAT) could therefore make the relay POST its build-status event to a service listening only on the relay's machine ([GHSA-32j8-75h9-978f](https://github.com/jo-duchan/tapflow/security/advisories/GHSA-32j8-75h9-978f)). Each delivery now checks the addresses the hostname resolves to and connects only to one that is allowed. Private LAN addresses are still allowed. A webhook URL containing a username or password is refused; it never delivered before either. Redirects are no longer followed, so a receiver that answers with one stops getting webhooks until you register the URL it redirects to; the relay log names the redirect. After upgrading, check `GET /api/v1/webhooks` for endpoints you did not add.

- **The relay's ACME client runs on Axios 1.20.0.** It fixes twelve advisories in Axios 1.x, high-severity ones included, in the Node HTTP adapter `acme-client` uses: a prototype-pollution gadget that could hijack a request's socket ([GHSA-m8m8-qj5v-23w3](https://github.com/advisories/GHSA-m8m8-qj5v-23w3)) and a ReDoS reachable through a redirect's `Location` header ([GHSA-mghh-pgcx-3jjj](https://github.com/advisories/GHSA-mghh-pgcx-3jjj)). The relay uses Axios only through `acme-client`, to issue LAN HTTPS certificates, so a relay without LAN HTTPS never sends a request through it.

- **The relay's mail now uses Nodemailer 10.0.11.** It fixes two high-severity denials of service, where parsing a crafted address took quadratic time ([GHSA-prgh-xp8r-p3m5](https://github.com/advisories/GHSA-prgh-xp8r-p3m5), [GHSA-v53p-9fqp-m79j](https://github.com/advisories/GHSA-v53p-9fqp-m79j)), and a quoted local-part being parsed into a malformed envelope recipient ([GHSA-g57g-f23g-4646](https://github.com/advisories/GHSA-g57g-f23g-4646)). The relay parses addresses when it sends invitation and password reset mail, and an invitation's address is typed by an admin.

- **SMTP credentials can no longer leak between mail transports.** Nodemailer 10.0.2, which the 10.0.11 update above includes, fixed a process-global DNS cache that reused one transport's TLS server name for another ([GHSA-6vj9-mwq6-2f5v](https://github.com/advisories/GHSA-6vj9-mwq6-2f5v)). The relay sends invitation and password reset mail through one SMTP configuration, so the cross-tenant case the advisory describes is unlikely here — but upgrade the relay regardless.

## [0.26.1] - 2026-09-27

### Security

- **A member whose access was just reduced is disconnected even while the database is failing.** After a role change, removal, token revocation or password reset or change, the relay re-checks open connections; if it could not read the database at that moment, it used to leave every connection open until a later check succeeded, the affected member's included. It now closes the connections resting on what changed (only that token's for a revoked token, only signed-in sessions for a password change) and still leaves everyone else's alone.

## [0.26.0] - 2026-09-27

**Everyone signs in once after upgrading.** Sessions are now tied to the password they were issued under, and sessions from earlier versions carry no such link.

### Breaking Changes

- **`POST /api/v1/team/invite` and `POST /api/v1/invitations/accept` return 409 for an address that already belongs to a member**, whatever its letter case. Accepting such an invitation used to overwrite that account's password, role and name (see **Security**). Migrate: change an existing member's role in **Settings → Team** (or `PATCH /api/v1/team/members/:id`) instead of inviting them again, and send a password reset link when they are locked out.

### Added

- **An Admin can hand a teammate a password reset link.** **Reset pwd** in **Settings → Team** now opens a dialog with the link, copied to the clipboard when the browser allows it, the same way an invitation works; the link is also emailed when SMTP is configured. Installs without SMTP could not reset a password at all before. `POST /api/v1/team/members/:id/send-reset` returns the `token` and a `resetUrl`, and only the newest link for a member works.

### Changed

- **Developers and QA can create their own tokens in Settings → Tokens.** The page used to be shown to Admins only, so a CI token for an uploader had to be an Admin's. Each member sees and revokes only their own tokens, the **Agent** type is still offered to Admins only, and Viewers still do not see the page.

- **Email addresses are compared without regard to letter case or surrounding spaces.** Sign-in, invitations and the first admin account all store and match the normalized address, and addresses already stored are normalized on upgrade. Two accounts whose addresses differ only in case are left as they are, each signing in by its exact address, and the relay names them at start so an Admin can remove one. The boot path and `POST /api/v1/auth/init` now store the same value for the same address (#715).

- **The docs are reorganized** into Get started, Test apps, Operate, Automation, Troubleshooting and Reference, with new pages for HTTPS and keyboard shortcuts. Old URLs redirect to their new place.

- **Documentation links in the dashboard and the iOS agent point at the reorganized docs.** The Standard-mode notice opens the new HTTPS page, the sidebar's **Docs** opens the page for teammates, and the CoreSimulator error names the iOS Simulator troubleshooting page.

### Security

- **Changing a password ends every session issued before it.** A password reset, or a change in **Settings**, signs the user out of every other browser and closes their open connections; the browser that made a self-service change stays signed in. Sessions used to survive for their full seven days, so resetting a compromised account did not sign the attacker out. **Everyone signs in once after upgrading**, because sessions issued by earlier versions cannot be tied to a password.

- **A password reset revokes the member's personal access tokens**, CI and agent tokens included, and disconnects agents using them. Whoever held a compromised account could otherwise keep the tokens they made after the password was reset. The member issues new tokens after signing in. A self-service password change in **Settings** keeps the tokens.

- **Accepting an invitation no longer overwrites an existing account.** An invitation for an address that already had an account replaced that account's password, role and name when accepted, so an invite link worked as an unapproved password reset. It is now refused with 409, and the invite page says the address already has an account.

### Fixed

- **The QA Session's restart dialog no longer promises that app data survives.** Restarting a device reinstalls the build under test, which clears that app's data; other apps keep theirs. The dialog used to say "Installed apps and their data stay".

## [0.25.0] - 2026-09-27

### Breaking Changes

- **Viewer is read-only.** A Viewer can view builds, test them in a QA Session and comment, and nothing else it does changes builds, apps or webhooks: uploading a build, changing its status, scheduling or cancelling its deletion and every `/api/v1/webhooks` route (listing included) now answer `403 { "error": "Viewers have read-only access" }`, with the dashboard cookie or with a personal access token, since a token is held to its owner's role. In the App Center a Viewer's **Add App** and **Upload build** show a notice instead of a dialog, and build rows drop the status menu and the deletion button. Migrate: give the members who upload builds or change their status the QA or Developer role. A CI token owned by a Viewer starts getting 403 on upload and works again as soon as its owner is promoted, with no new token needed.

- **`tapflow logs` works only on the relay host**, and targets `http://localhost:<local.port>` by default instead of `relay.url`. The relay answers `GET /api/v1/logs` only for its own machine now; from anywhere else, including a CLI outside the relay's Docker container, it returns 403 and the CLI says what to run instead. Migrate: run it on the relay machine (`tapflow logs --relay http://localhost:<port>` if the relay uses another port), or read the relay's own output there (terminal, `journalctl`, `docker compose logs`).

- **A remote WebSocket that authenticates with a personal access token needs the `view` scope.** A token without it is closed with 1008 and a reason naming the scope, and an `agent`-only token can no longer be used as a browser. Migrate: tokens created in the dashboard as the API type (`view, builds:write`) are unaffected; replace a token created through the API with only `builds:write` by an API-type token wherever `tapflow flow run` or another WebSocket client uses it.

- **An `agent`-scope token stops working when its owner is no longer an Admin**, and agents connected with it are disconnected at that moment, including when the owner is removed. A `view,agent` token of a non-Admin may still open device sessions but cannot register an agent. Migrate: have a current Admin issue a new agent token (Settings → Tokens, Type **Agent**) for each affected agent; the relay logs at start how many agent tokens are affected.

### Added

- **A personal access token can be created with no expiration from the dashboard.** The **New token** dialog offers 7, 30, 60 or 90 days, a custom number of days (1–365) or **No expiration**, with 30 days still the default, and warns beside the field that a token with no expiry stays valid until revoked, recommending 90 days or less for CI. The token list marks such tokens **No expiration** so they can be found and cleaned up. The API already allowed this by omitting `expires_in_days`.

### Changed

- **QA manages apps like Developer.** `POST`, `PATCH` and `DELETE /api/v1/apps` accept the QA role, and QA sees the apps section in **Settings**.

- **A role change takes effect immediately on the endpoints that check the role**: team management, workspace settings, password-reset emails, issuing an `agent` scope token, deleting a comment, and uploading or changing builds, apps and webhooks. Roles used to be read from the login cookie, which lasts 7 days, so a demoted member — an Admin included — kept their old rights there and a promoted one was refused until they signed in again. The relay now reads the role from the database on every request to those endpoints, for cookies and tokens alike. A member removed from the team, an Admin included, gets 401 from them on their next request, and from every other endpoint too (see **Security**).

- **`POST /api/v1/tokens` rejects an invalid `expires_in_days` with a 400.** A negative count used to create a token that had already expired, a value too large for a date failed without a proper response, and an empty or blank string (an unset CI variable) silently created a token that never expires. Omitting it, `null` or `0` still means no expiry, a numeric string like `"30"` still works, and the API has no 365-day cap like the dialog's: only a count too large to be a date is refused.

### Fixed

- **`tapflow flow run --session` points at where a session id can be found.** Its help and the error for a `--device` name matching more than one device said to look in `tapflow status`, which prints no session ids. Both now name the MCP server's `list_devices`.

- **`POST /api/v1/comments` accepts a PAT with the `builds:write` scope.** The CI step in the Build Distribution guide that posts branch and commit info as a comment got a 401, because the route accepted only the dashboard cookie, and failed the job under `curl -sf`. It now works with the same token that uploaded the build; a token without `builds:write` gets a 403.

- **A comment the database refuses no longer takes the relay down.** `POST /api/v1/comments` with an unknown `build_id`, or from a browser whose user an Admin had removed, failed a foreign-key check where nothing caught it, and a relay started with the `tapflow` CLI exited. An unknown build now answers 404, anything else 500, and a removed member is refused with 401 before reaching the insert.

- **`tapflow flow run` reports why the relay closed the connection.** A refused token used to surface as "not connected to relay" or "relay connection closed"; the error now ends with the relay's close code and reason.

- **`tapflow agent start` no longer tells you to create an `agent`-scope PAT when the relay refuses the token because its owner is no longer an Admin.** The relay's reason, printed as before, says to have a current Admin issue a new one; every other refusal keeps the suggestion.

- **A token's "last used" time no longer moves when the relay refuses it** (wrong scope, or an agent token whose owner is no longer an Admin).

### Security

- **A personal access token stops working at its expiry time, not at the end of that day (UTC).** The same holds for invitation links and password-reset links. Their expiry was compared as text against the database's clock, which writes the two in different formats, so each kept working until midnight UTC of the day it expired.

- **`GET /api/v1/logs` no longer answers remote clients.** It needed no sign-in and listed the addresses of refused connections. It is served to the relay host only, through the same locality rule as first-admin setup, so the tunnel port and clients behind a trusted proxy are refused too.

- **A personal access token without `view` can no longer open a device session over WebSocket, and an `agent`-only token can no longer act as a browser, before or after it registers as an agent.** An `agent` token is also refused once its owner is no longer an Admin.

- **Removing a member signs them out everywhere at once**: every HTTP endpoint, uploaded files, recordings and open device sessions. Their session cookie used to keep working on endpoints that do not check the role for up to 7 days. Revoking a token, a token or session cookie expiring, and an invitation accepted for an existing account with a different role now also close the WebSocket connections that relied on it, immediately or within 30 seconds.

## [0.24.0] - 2026-09-26

### Breaking Changes

- **`tapflow init` writes to this machine's install directory, not the current one.** It is `~/.tapflow` by default, so `tapflow init` from a fresh directory no longer leaves a `tapflow.config.json` in it. Every command resolves the same install: `TAPFLOW_HOME` when set, the current directory when it already holds an install (a `tapflow.config.json`, or a `.tapflow/data` or `.tapflow-data` with data in it), and `~/.tapflow` otherwise — so an existing install keeps running exactly where it is, with its data untouched. Migrate: to keep a per-directory install, set `TAPFLOW_HOME=<dir>` for the commands that use it, in your shell profile or the service environment; the systemd and Docker examples in the docs now do.

- **`tapflow migrate data-dir` refuses while the relay is running.** Moving the data under a running relay left anything uploaded afterwards in a recreated `.tapflow-data/`, outside the data the relay reads after a restart, and the next migrate stopped on two directories. The command now checks the relay's port (`local.port` or `TAPFLOW_PORT`) and exits 1 without moving anything when something is listening there. A relay started on another port with `tapflow relay start --port` is not detected. Migrate: stop the relay before running it, in a script as well as by hand.

- **Re-running `tapflow init` on a configured install exits 0 instead of 1.** It keeps the configuration and refreshes only the tapflow section of `AGENTS.md`, which is how an existing install picks that up. `--force` still writes a fresh configuration, and `--tunnel` without it now stops rather than ignoring the flag. Migrate: a script that relied on the failure to detect an existing configuration should test for the file, or use `--force` when it means to overwrite.


### Added

- **Lean mode makes iOS simulators and Android emulators lighter.** Set `"agent": { "lean": true }` in `tapflow.config.json`, or answer On when `tapflow init` asks (on a Mac, or wherever adb is installed), and the agent turns off a fixed list of background services on each simulator it boots: Siri and Apple Intelligence background work, iCloud Keychain and backup, the Health app and HomeKit, photo analysis, Screen Time, iMessage and FaceTime, Continuity and telemetry among them. Measured on iOS 27, a simulator uses about a quarter less memory, roughly 0.5 GB, so a Mac holds more of them before it swaps. Wallpaper, widgets and the services apps commonly call — push, StoreKit, CloudKit, HealthKit, the photo picker, universal links and more — stay on; if an app under test needs one on the list, leave Lean mode off. The agent puts everything back when it shuts the simulator down, so the same simulator opened from Xcode is untouched. Off by default; iOS 18.5 or later. On Android emulators it keeps four bundled Google apps disabled instead — the Google app, YouTube, YouTube Music and Digital Wellbeing — which measured about 350 MB, just under a fifth, less memory on API 34; the emulator only returns memory when it exits, so the apps stay disabled while Lean mode is on and the saving starts from an emulator's second boot through tapflow, and they come back at the next boot once it is off. `TAPFLOW_LEAN=on|off` overrides the file. `tapflow doctor ios` reports how many simulators are lean, and `tapflow doctor android` shows the setting.

- **`tapflow init` writes the documentation a coding agent needs.** In the install directory it creates an `AGENTS.md` with a tapflow section between `<!-- tapflow:begin -->` and `<!-- tapflow:end -->`, and — when that directory is tapflow's own — a `CLAUDE.md` containing `@AGENTS.md`. The section points at the documentation index rather than repeating it, says how to read any page as markdown, names the files holding this install's secrets, and tells the agent to compare `tapflow --version` against the changelog, because the site follows the latest source. Open an agent in `~/.tapflow` and it can read your configuration and run `tapflow doctor`, `status` and `logs` as well. Anything you write outside the markers is kept; running `init` again replaces only what is between them. In a directory that is also something else — an app repository an older install lives in — no `CLAUDE.md` is written, because one would stop Claude Code reading that repository's other `AGENTS.md` files.

- **`tapflow migrate` runs every migration this install still needs.** With no subcommand it checks each migration and lists the ones that apply: `data-dir` when the install has a `.tapflow-data/` with data in it, and `net-filter` when the iOS network filter is installed but older than this release or not filtering. A Mac that never installed the filter is left alone, because the filter is optional. In a terminal it asks once; without one it runs the list, as each subcommand already does. The first failure stops the rest with exit 1. When both `.tapflow-data/` and `.tapflow/data/` exist, `data-dir` is reported and skipped rather than run into the same refusal every time. `tapflow migrate data-dir` and `tapflow migrate net-filter` are unchanged.

- **`TAPFLOW_HOME` names the install directory**, for a server, a second install, or a CI job. `TAPFLOW_HOME=/var/lib/tapflow tapflow init` creates it, and every command carrying the variable uses it. A value naming a directory that does not exist stops any command that runs or reaches the relay, instead of quietly starting an empty install elsewhere.

### Changed

- **The App Center remembers which releases you opened or closed**, per app and per browser. Every visit used to open only the newest release, so an app with many versions had to be unfolded again each time. Only what you toggled is stored, and a release you never touched follows that default: a version uploaded since your last visit arrives open, and one you collapsed stays collapsed.

- **`tapflow flow run` exits 2 when every failed flow failed environmentally** ([#543](https://github.com/jo-duchan/tapflow/issues/543)). A refused input with an environmental reason, a session lost to an agent restart, or a dropped relay connection used to reach CI as exit 1, reading as a product regression on dashboards that rely on the 1-vs-2 distinction. Selector, assertion and other product failures still exit 1, successful runs still exit 0, and a run with both kinds keeps exit 1 so a real regression is never masked by a blip.

- **The dashboard is built with the React Compiler.** It memoises what React would otherwise recompute on every render, in place of the hand-written `useCallback` and `useMemo` that were doing part of that by hand — 62 of the first and 3 of the second, against no memoised components at all. 158 functions are compiled and 15 are skipped, which is safe: a function the compiler cannot prove is left exactly as it was. Fourteen of those 15 are a shape the compiler does not lower yet, nine of them `try`/`catch`; the fifteenth is an internal compiler invariant. None is anything this codebase is doing wrong. The first load grows 3,810 B compressed, since the memoisation is code. No behaviour change is intended — the compiler only memoises — and the dashboard's test suite runs against the compiled output rather than beside it.

### Fixed

- **The setup page tells a browser on another machine where to create the first account** ([#850](https://github.com/jo-duchan/tapflow/issues/850)), instead of showing a form it would refuse. Only the relay host can create it, and the refusal used to arrive after the email and both passwords were typed in. The page now says to run `tapflow admin init` on the relay host, or, for the Docker image, to set `TAPFLOW_ADMIN_EMAIL` and `TAPFLOW_ADMIN_PASSWORD`. `GET /api/v1/auth/status` gains a `canInitialize` field for it.

- **Android screenshots of photo-heavy screens no longer fail with "stdout maxBuffer length exceeded"** ([#842](https://github.com/jo-duchan/tapflow/issues/842)). The agent captured them through Node's `execFile`, whose stdout buffer is 1 MiB unless set, so a 1080×2424 PNG with photos in it was rejected before it left the Mac while a flatter screen of the same size went through. `adb` output may now be 64 MiB, for the screenshot and for the `uiautomator dump` behind the accessibility tree.

- **The comment panel says when its comments could not be loaded** ([#845](https://github.com/jo-duchan/tapflow/issues/845)), instead of "No comments yet". It was the one list the move to a shared query cache missed.

- **Dashboard lists say when they could not be loaded** ([#845](https://github.com/jo-duchan/tapflow/issues/845)). Tokens and Team settings took a failed response for their rows and broke. Recordings showed a failure as "No recordings yet", and Tokens showed "No tokens yet" while still loading. Each list now says it is loading, says it failed and offers to try again, or says it is empty. Saving the workspace name or logo updates the sidebar without a reload. Signing out clears what the dashboard had cached, so the next person to sign in on that browser never sees the last one's user, apps or tokens. An invite or password-reset link with no token shows as expired at once, not after a blank screen.

- **Changing a build's status under a status filter no longer drops focus to the top of the App Center** ([#833](https://github.com/jo-duchan/tapflow/issues/833)). When the new status was one the filter hides, the refetch removed the row along with the control that had focus. Focus now moves to the next build in the release, or the previous one, or the neighbouring release's header, and that control says why the build disappeared. If the list empties, focus goes to the search box as before. A change the server refuses moves nothing.
- **Four more App Center accessibility gaps** ([#834](https://github.com/jo-duchan/tapflow/issues/834)):
  - After a retry, the first release is announced in its actual state from the start. It used to be announced collapsed and then report its own expansion.
  - Release headers are headings, so a screen reader can move between releases.
  - Scheduling or cancelling a deletion is announced with the build and when it will be deleted, where before only the icon changed.
  - Every control on a build row names its build. The deletion icons were all called "Schedule deletion", so voice control could not pick one row's button, and their tooltip appeared only on hover; it now shows on keyboard focus too.

- **Builds still install after their data directory moves** ([#836](https://github.com/jo-duchan/tapflow/issues/836)). The relay stored each build's full path, so after `tapflow migrate data-dir`, or after copying an install to another disk, every build uploaded before the move failed to install with "The relay cannot read this build file". Expired builds were dropped from the list with their files left on disk. The relay now looks for the file in its current `uploads/builds/` first and falls back to the stored path, for installs and for the expiry purge. Nothing in the database is rewritten.

- **`tapflow migrate data-dir` no longer leaves the config and the data disagreeing.** It moved the directory and then rewrote `tapflow.config.json`, so a config it could not write left the data moved, the config naming the old directory, and a stack trace. The config is now rewritten first and put back if the move fails; if it cannot be put back, the command says what to set it to.

- **No tapflow command leaves a `jwt-secret` behind any more.** Every one of them wrote one into whatever directory it ran in — `tapflow --version` in a repository, `tapflow flow run` in CI, `tapflow agent start` on a Mac that never runs a relay — because the relay created the secret as its configuration module loaded and the CLI loads every command at startup. The relay creates it when it starts now, so the file appears where an install actually runs and nowhere else.

- **A relative path in `tapflow.config.json` is read from beside the file**, the way `tsconfig.json` and `litestream.yml` read theirs, rather than from the directory a command was run in. `local.dataDir` and the `tls` certificate paths of an install started from elsewhere used to resolve against that other directory and come up empty or missing.

- **Keyboard and screen-reader focus survives the App Center's list being replaced** ([#829](https://github.com/jo-duchan/tapflow/issues/829)). When a search's answer failed while focus was inside the build list — reachable by tabbing into a row before the search settled — the list was replaced by its failure state and focus fell to the top of the page, with nothing said about where it went. A retry that succeeded did the same in reverse, and so did the list emptying out under the caret. Focus now moves to the first control in what replaced it — "Try again", or the first release — or to the search box when there is none, and only when replacing the view is what removed it, so a failed first load does not take focus and someone typing in the search box keeps it. Wherever focus lands says what happened — that the load failed, that the list is loading or nothing matches, or that the retry worked. A failed search that is fetched again in the background, on returning to the tab, now keeps its failure on screen with "Trying…" until the answer arrives, instead of briefly showing the previous search's builds and dropping focus to the top of the page — only a failure that was on screen, so returning to a search that failed minutes ago loads it normally; "Trying…" keeps focus and still looks unavailable while it runs. Closing a build's "Schedule deletion" dialog now returns focus to the button that opened it, where it used to fall to the top of the page as well, and each release header now says whether it is open.

- **Switching apps in the App Center no longer flashes "No builds yet".** The page cleared the list the moment you clicked, before asking the server anything, so for one frame an app nobody had fetched yet looked like an app with nothing in it — one click showed the list, that message, "Loading…", and then the new list. The list you were looking at now stays until the new one arrives, with the release you had open still open. Two faults with the same cause go with it: a slow answer for one app could paint its builds under a different app you had since selected, and a failed request was shown as "No builds yet", so an unreachable relay and an app with no builds looked identical — a relay that answered with an error at all, rather than not answering, was not even distinguishable to the page. A failure now says so in the same shape as the empty state, with a button to try again.

- **Form fields no longer report an error when you leave them without typing.** Every dashboard form validated on blur whether or not anything had been entered, so leaving a field you had not touched showed a validation message before you had done anything. Opening a dialog was enough on its own: it focuses its first control, so the next pointer move anywhere else triggered the message — and there it also cost the first click on Close: the message enters the layout, what is below it moves, and a `click` needs its press and release on the same element. Validation now runs on submit and corrects as you type from then on. Each message now has an id its field points at and sits in a region a screen reader is already watching, so it is heard as well as seen. Eight fields that reported the validation library's own developer text — "Too small: expected string to have >=8 characters" — now say what they mean. Sign-in, first-run setup, invitation, password reset, and the team, token and settings forms.

## [0.23.0] - 2026-09-21

### Breaking Changes

- **`tapflow setup` exits 1 when it says `SETUP INCOMPLETE`.** It returned 0 whatever the banner said, so `tapflow setup ios && tapflow agent start`, a provisioning run or a Makefile carried on against a Mac that was not set up. It is stricter than `tapflow doctor`, which passes a check that only warns: the two answer different questions, one whether the Mac is usable and one whether the work got done. Steps that report a note while still being fine, such as the audio permission on a run that cannot ask, do not count; declining an install at a prompt does. The network filter is the exception, because it is an optional feature rather than part of a working Mac: declining it leaves the run complete, while a run that could never ask — a non-interactive one — reports it as pending and exits 1. Migrate: use `;` or `|| true` where a script relied on `&&` continuing, or `|| true` on the line itself under `set -e`.

- **Clients that reach the relay through a tunnel now have to authenticate.** A rathole tunnel, and `tailscale serve` pointed at the relay port, delivered their traffic to the relay from the relay's own machine, which the relay treats as local. Browsers were signing in anyway and are unaffected. An agent or tool that connects through the tunnel URL without a token is now refused, as it already was from anywhere else. Migrate: pass an `agent`-scope token (`--token` or `TAPFLOW_AGENT_TOKEN`), or a `view` token for flows and MCP. If you run `tailscale serve 4000`, run `tailscale serve reset`, then `tailscale serve --bg 4001`.

### Added

- **[tapflow.dev](https://www.tapflow.dev) is readable by an LLM agent.** `llms.txt` listed 18 of the 28 English pages, and every link in it led to HTML only — an agent following one had to strip the site's navigation back off to reach the prose, and could not know that the flow reference, network control or `tapflow setup` pages existed. Every page is now also served as its source markdown at the same URL with a `.md` suffix (Korean included, under `/ko/`), all the English pages concatenated are at [llms-full.txt](https://www.tapflow.dev/llms-full.txt), and the index lists all 27 of them. Links across the site, the sitemap and the social metadata now name the canonical `www` origin rather than the apex, which answered every one of them with a redirect.

- **Foldables can be folded from the browser** ([#797](https://github.com/jo-duchan/tapflow/issues/797)). A device whose screens rearrange now reports the postures it offers, and the toolbar shows a control that moves between them — Folded, Rear display, Half open, Unfolded on a Pixel 9 Pro Fold. The device frame follows the screen when it changes, because the agent re-sends it rather than describing the screen it had at boot, and folding keeps the orientation you were already in. Taps land where you press them in either posture — folded, the emulator still scales injected touch pixels by the unfolded panel's size, so the divisor now comes from the emulator rather than from the screen the guest reports. A session starts unfolded and upright instead of inheriting the posture and rotation the previous one left behind. Screenshots and recordings save what is on screen rather than the frame behind it: the emulator captures a foldable's panel in its own fixed orientation, so an unfolded device came out landscape in the file while being portrait in the browser, and a recording that spans a fold is letterboxed rather than stretched. Posture names and labels come from the platform's own agent, so a device that folds differently needs no change in the relay or the dashboard.

- **`TAPFLOW_TUNNEL_PORT` (`local.tunnelPort`)** sets the loopback-only port that tunnel clients connect to. `tapflow start` and `tapflow relay start` open it on `4001` whenever a `tunnel` is configured, or on `4002` when the relay itself runs on 4001. The Docker image and any other way of running the relay open it only when this names a port, which is what a `cloudflared` sidecar or a same-host proxy needs. See [Configuration](https://www.tapflow.dev/reference/configuration).

### Changed

- **The network filter install says what it is waiting on** ([#799](https://github.com/jo-duchan/tapflow/issues/799)). `tapflow setup ios` and `tapflow migrate net-filter` printed nothing while the install ran — up to three minutes on a new Mac, which reads as a hang rather than as work. Each step now names itself as it starts: checking what the Mac already has, taking the current filter out of the path, copying, activating, and confirming a filter came back up. The activation step warns about the macOS approval prompt before it appears, since the host binary reports that only by exiting 120 seconds later. `setup ios` reports the first check on the path where it goes on to *skip* the install as well — the common case on a Mac that is already set up, and the half of the silence nothing inside the installer could reach.

- **Approving the network filter finishes the install in the same run** ([#799](https://github.com/jo-duchan/tapflow/issues/799)). When the install stopped waiting for macOS approval, `tapflow migrate net-filter` and `tapflow setup ios` printed where to approve it and exited with the filter switched off, so even an approval given straight away needed a second run. In an interactive terminal, on a Mac with no approved tapflow extension, they now ask before installing whether to open the approval screen, and open it as soon as macOS starts waiting. macOS's own prompt highlights OK, which closes it without approving, and it does not appear at all on a rerun, so that screen is what gets people there. Unless that offer is declined, an approval that takes longer than the host's two minutes is still followed through: the command waits up to two more minutes for the switch and turns the filter on, offering the screen at that point if it had not already. The question says a yes ends with the Mac's open connections possibly dropping, SSH included, and when the command switches the filter on itself it declines to do so over a simulator started while it waited, saying whether the filter is off when it does. Without an interactive terminal, or when the offer is declined, the banner now says to run the command again instead of pointing at `doctor`.

- **Runtime dependencies moved up within their major lines.** React 19.2.8 → 19.3.0 and `react-hook-form` 7.87 → 7.88 in the dashboard the relay serves, `zod` 4.5.4 → 4.6.5 in every package that validates a wire message, `@clack/prompts` 1.7.0 → 1.8.1 in the CLI, `yaml` 2.6 → 2.9.1 in the flow runner, and `lucide-react` 1.41 → 1.45. Nothing a self-hoster configures changed; the entry is here because dependency updates arrive as bot pull requests, which the changeset gate does not apply to, so this file is the only place that records them.

### Fixed

- **`tapflow setup` no longer exits 0 without finishing when stdin is empty** ([#807](https://github.com/jo-duchan/tapflow/issues/807)). Every prompt in setup decided whether it could ask by reading `stdout` alone, so a run whose output is a terminal but whose input is not — `tapflow setup ios </dev/null`, or a wrapper that leaves stdin closed — drew the question and then waited on a promise that never settles. The process left the event loop and exited 0 with no results list and no `SETUP INCOMPLETE` banner, and every step after the one that asked never ran. A Mac that is already set up reached it at the audio-permission step, which is offered on every macOS 14.2+ run, so the network filter install behind it was skipped in silence. A session now counts as interactive only when both ends are a terminal — the rule the filter's own approval prompt already used — and `tapflow init` and `tapflow admin init` read the same one. `admin init` is where self-hosting sends headless servers, and it had the same unguarded prompts: it used to exit 0 having created no account, and now says a terminal is required and exits 1. Two consequences: answers piped into stdin (`yes | tapflow setup android`) no longer reach the prompts — an idiom that was never whole, since clack answers only the first question from a pipe and then never settles again — and a pty on both ends with nobody holding the other end (`ssh -tt … </dev/null`, `docker run -t` without `-i`) is unchanged, because on the file descriptors it is identical to a person who has not typed yet.

- **The documentation site no longer publishes its own contributor rules.** `docs/AGENTS.md` and `docs/CLAUDE.md` — conventions for working on the VitePress site — were built into the public site and took the first two entries of the sitemap, so a crawler or an agent surveying the documentation met them before the product.

- **Taps land where you press them on a rotated Android display** ([#797](https://github.com/jo-duchan/tapflow/issues/797)). An unfolded foldable runs rotated — a Pixel 9 Pro Fold reports a natural 2076x2152 while its live display is 2152x2076 — and the emulator's input takes coordinates in the natural orientation while the browser normalises against the rotated picture it shows. Nothing bridged the two, so every tap landed 90° counter-clockwise from the finger, before any folding. The agent now maps input through the rotation the emulator reports per frame. Ordinary phones are unaffected: they run unrotated, where the map is the identity.

- **Removing the network extension is described in steps that work** ([#799](https://github.com/jo-duchan/tapflow/issues/799)). `tapflow doctor ios`, `tapflow setup ios`, `tapflow migrate net-filter` and the network control and troubleshooting guides all said to run `systemextensionsctl uninstall`, which macOS refuses whenever System Integrity Protection is on, as it is on almost every Mac. They now say to switch the filter off first, then remove the extension in System Settings → General → Login Items & Extensions → Network Extensions, then restart the Mac to finish. The guide also says to stop tapflow on that Mac first, since a running iOS agent switches the filter back on. When the app is already gone from `/Applications`, the commands print the exact switch-off command, which uses the binary inside the package.

- **Member password-reset emails now use the configured public URL.** The reset endpoint previously constructed its link from the request's `Host` and `X-Forwarded-Proto` headers, which a proxy can pass through from an untrusted request. It now uses the same configured URL selection as invitations: public tunnel URL first, then the configured relay URL, then the local fallback.

### Security

- **Visitors of a tunnel URL no longer skip sign-in.** The rathole tunnel handed every public connection to the relay from `127.0.0.1`, and `tailscale serve 4000` did the same for tailnet members. The relay does not ask local connections to sign in, so device control and agent registration were open to anyone who had the URL. `TAPFLOW_TRUSTED_PROXIES` could not close this, because rathole forwards raw TCP and adds no header. The relay now opens a separate loopback-only tunnel port, and nothing that arrives there counts as local. `tapflow start` and `tapflow relay start` point rathole at that port and refuse to start when it is taken. They warn when `tailscale serve` still forwards to the relay port, and when `tailscaled` runs in userspace-networking mode, where no port can tell tailnet visitors apart. They also stop rathole clients left running by a tapflow process that exited without cleaning up. On a relay with no admin yet, they say to create the admin on the relay's machine, because setup is refused through the tunnel.

## [0.22.0] - 2026-09-16

### Added

- **Xcode 27 and macOS 27 are supported** ([#797](https://github.com/jo-duchan/tapflow/issues/797)). Checked on a Mac running macOS 27.0 with Xcode 27.0 as its only Xcode, through the dashboard and against the helpers directly. On an iOS 27.0 simulator: streaming, touch and gestures, hardware buttons, rotation, keyboard input including Korean composition, device bezels, the UI tree the MCP server and flows read, and taking the device off the network. On an iOS 26.5 runtime under the same Xcode, which is where most people are right after upgrading: touch, buttons, streaming and network control. Android emulators on that Mac boot, stream and take input as before, and Xcode 26 keeps working unchanged. [Requirements](https://www.tapflow.dev/guide/requirements) now lists both versions. The fixes this took are listed under Fixed below; installing and approving the network extension on a new Mac still has rough edges, tracked in [#799](https://github.com/jo-duchan/tapflow/issues/799).

### Fixed

- **Taking an iOS simulator offline no longer fails on the first press with "This Mac is not set up"** ([#797](https://github.com/jo-duchan/tapflow/issues/797)). The agent asked the network filter what it was holding right after changing it, once, and could hear the rule from before the change; the press was refused and the control said the Mac was not set up until a later toggle went through. On a macOS 27 Mac that was nearly every first offline press, and the first press on a device left running while the filter was switched off. It now asks again for up to three seconds before refusing.

- **The iOS helpers find SimulatorKit where Xcode 27 moved it** ([#797](https://github.com/jo-duchan/tapflow/issues/797)). Xcode 27 moved `SimulatorKit.framework` from `Contents/Developer/Library/PrivateFrameworks/` to `Contents/SharedFrameworks/`, and the touch and screen-capture helpers knew only the old place: with Xcode 27 alone no input reached the simulator and no stream opened, and with Xcode 27 selected and an older `Xcode*.app` in `/Applications` they fell back to that Xcode's SimulatorKit, untested against Xcode 27's simulator service. Both places are now checked on the selected Xcode first. Every iPad and most iPhones (6s through 13, 14, 14 Plus, SE, 16e, 17e) lost their bezel too, because their frame is drawn from nine slices and Xcode 27 moved the screen size it needs from `profile.plist` to `capabilities.plist`; either file is now read.

- **Invite links, comment links and the agent command use the relay's real address** ([#788](https://github.com/jo-duchan/tapflow/issues/788), [#794](https://github.com/jo-duchan/tapflow/issues/794)). The invite dialog copied your browser's address while the invitation email carried the configured one, so on the Vite dev server or on the relay Mac itself the copied link opened the recipient's own machine. All three now follow `TAPFLOW_RELAY_URL` / `relay.url` when set; with nothing set they keep your browser's address, and a browser on `localhost` gets the relay's LAN address. A Tailscale address that `tapflow start` detects now reaches invitations and CORS instead of only the banner, a tunnel that fails to start no longer leaves its address behind, and the agent command never routes an agent through the tunnel. A relay running in a container without `TAPFLOW_RELAY_URL` warns at startup, the invite dialog stops saying "copied" when the copy failed, and on a plain-HTTP page the invite link and a new token can be selected and copied by keyboard.

- **The Mac Resources charts follow the clock instead of freezing where the page loaded** ([#751](https://github.com/jo-duchan/tapflow/issues/751), [#749](https://github.com/jo-duchan/tapflow/issues/749)). The history was fetched once, so an open page never showed anything newer than when you arrived, and the gap between the last time label and the right edge looked like a skewed axis. The window now advances with time and the history refreshes on a cadence matched to the range (1 minute on 1h/6h, 5 on 24h, 15 on 7d), pausing while the tab is hidden; a failed refresh keeps the chart as it was. Each line now ends in a dot at the Mac's latest report, so it reaches the present instead of stopping up to a minute short, and hovering the dot reads its current value. Time labels sit on local round times rather than UTC ones, which were not round in 45-minute zones and put a 7d label on the wrong date west of Greenwich.

## [0.21.0] - 2026-09-12

### Added

- **Docker is a documented way to run the relay.** The image has been on Docker Hub since 0.20.0 and nothing in the guide said so, so the only way to find it was to guess the name. [Self-Hosting the Relay](https://www.tapflow.dev/guide/self-hosting) now carries a Compose file and the three settings a container needs that a local install does not — each of which fails in a way that does not name its cause.

  **The image is the relay, not tapflow.** It serves the dashboard and brokers traffic; the agents that drive simulators and emulators are macOS-native and stay on your Macs, connecting outbound to the container with an `agent`-scope token. A container on its own streams nothing.

  **Run it on the same Mac or a box on your own network — not on a cloud VM.** Every video and audio frame between an agent and a browser passes through the relay, so a relay outside your network sends app screen data out with it, and the detour costs more latency than a 30fps budget can absorb.

  The three settings: the data volume is required rather than a convenience, because the relay writes a per-install sign-in secret to `<dataDir>/jwt-secret` and anything that *recreates* the container destroys an unmounted one — logging out every user and dropping every agent at once. `TAPFLOW_RELAY_URL` decides what invite links say, and unset they point at `localhost:4000`, which is the recipient's own machine; the relay never reads its address from the `Host` header, because a forged one would turn an invite into a phishing link. `TAPFLOW_ADMIN_EMAIL` and `TAPFLOW_ADMIN_PASSWORD` create the first account, since the interactive setup a local install offers has no terminal to run in.

  The image also gained the toolchain its own fallback assumed: `better-sqlite3` is fetched as a prebuilt binary and compiles from source when that fetch fails, except the builder had no compiler, so the fallback could never run and a failed *download* surfaced as a missing Python. Every published image is now booted in CI on both architectures before its manifest is pushed — the dashboard is fetched, the auth endpoint is asked for its state, a WebSocket is opened, and the container is destroyed and recreated to prove the sign-in secret survived on the volume.

  **And installing a build into it works now**, which it did not when that documentation was written — see the first entry under Fixed. A documented deployment that could stream a device but never install anything onto it would have been worse than no documentation.

### Fixed

- **Installing a build works when the relay is not on the same machine as the agent** — it never did. The relay sent the agent its own filesystem path and the agent opened it, which holds only when the two share a disk. So on the topology the guide recommends — a relay on a LAN box, agents on Macs — every install failed, and a relay in a container failed the same way. **It also failed by blaming the build**: `unzip` said `cannot find or open`, the agent discarded that, and the browser was told to check whether the file was a real simulator archive. It was, every time.

  The relay now mints a single-use credential where it has already established who owns the session, and serves that one build against it. No token gains a permission: an agent still cannot ask for a build it was not told to install, and `tapflow start` — whose agent runs with no token at all — keeps working, which a permissions-based design would have broken. The agent forms the address from the relay URL it is already connected to, not from anything the relay says about itself, because that is the one address known to reach it.

  The three causes a person acts on differently — a damaged archive, a relay that cannot be reached, a transfer cut short — are now three different messages, and the extraction tool's own words ride along. A short transfer is caught against a size that travels with the instruction rather than against `Content-Length`, which a proxy may drop; a check that reads an absent header passes while looking at nothing, and hands on half a file to be reported as a damaged one. Downloads time out instead of hanging, and the Android install path gained the temp-file cleanup it never had. An agent too old to fetch builds installs exactly as before, and the relay notes that once in its log rather than trying to decide whether that agent is elsewhere — it cannot tell, and the check would have been wrong in both directions.

- **Pressing the upper half of Volume Up pressed the Action button on an iPhone.** The tooltip said Action and the press followed it, so a tester reaching for volume changed a setting they never opened. A button's catchment was a fixed radius around its *centre*, and the first button in range won rather than the nearest — on an iPhone 15 Pro the Action button sits close above a much taller Volume Up, so Action's circle covered Volume Up's own pixels and claimed them, because that is the order the agent reports them in. Catchment is now measured to each button's rectangle and the nearest wins, so a press inside a button cannot lose to a neighbour. Targets are as generous as before — the same margin surrounds the button instead of radiating from its middle. Found by hand on a simulator; nothing automated was looking at where these targets actually are.

- **The dashboard is finally compressed on the deployment almost everyone runs** ([#260](https://github.com/jo-duchan/tapflow/issues/260), [#737](https://github.com/jo-duchan/tapflow/issues/737)). tapflow has been building Brotli copies of its dashboard assets for a while, and on a default install they were never sent. Browsers only offer Brotli on a secure origin, and the relay is plain HTTP unless you configure TLS — so over `http://<lan-box>:4000` the browser asks for gzip, the relay had only `.br` on disk, and every asset went out uncompressed. The build now writes `.gz` alongside `.br`, and the relay serves whichever the browser will take, preferring Brotli when both are offered. Nothing is compressed at request time: both files are built once, so this costs no CPU while you are streaming. Content-hashed files under `/assets/` are also marked `immutable` for a year, so a returning tab stops re-fetching them, while `index.html` is marked `no-cache` so an update is picked up on the next load rather than after a hard refresh.

- **android-agent**: Log unexpected scrcpy server process exits with their exit code and signal as warnings, while expected exits from `stop()` log at debug level (#481).

- **Android and iOS now show the same unsupported-streaming status.** When the browser cannot decode the device stream, both viewers now report it through the shared status region instead of Android showing a Korean-only message and iOS showing nothing.

- **A state file anyone could have written no longer confirms the iOS network filter** ([#734](https://github.com/jo-duchan/tapflow/issues/734)). The filter publishes what it is enforcing to a file, and falls back to `/tmp` when its protected directory refuses it. `/tmp` is world-writable, so any local process could write a file there with a current timestamp and a rule naming a device, and since the state file became the confirmation of a rule write the agent would take that simulator offline on its word — the sign-off failure the feature exists to prevent. A state file in a world-writable directory is now believed only when root owns it and nobody else can change it, checked on the file that is then read rather than on the path. The liveness check reads the same way, so a forged file cannot hide a filter that stopped either. The protected path is unaffected, and a refused file is named once in the log.

- **An app that uses Alamofire or Reachability.swift now shows its offline screen when you take an iOS simulator off the network.** Taking a device offline already stopped its traffic, and an app built on `NWPathMonitor` — the modern API — drew its offline state correctly. An app that asks `SCNetworkReachability` instead was never told: it went on reporting a reachable network while every request failed, so the offline screen you came to check never appeared and the traffic being blocked looked like the feature not working. That API is answered now. What made it more than a one-line change is that these libraries do not poll — they register a callback, remember what it last told them, and recompute only when it fires — so tapflow re-fires that callback rather than only changing what a poll would return. Both ways a library can ask for that callback are covered, a dispatch queue and a run loop, and each is re-fired where its owner asked for it rather than wherever tapflow happened to be.

- **Taking an iOS simulator off the network fails its requests in about half a second, instead of hanging for twenty-five.** The filter blocked name resolution along with everything else, and a blocked DNS query returns nothing at all to whoever sent it — no error, no refusal — so the resolver simply waited out its own timeout. A request for a name the simulator had looked up recently failed in six milliseconds; one that needed a fresh lookup took **25 seconds** in a command-line client and left Safari on a blank page past **35**. That is the shape the complaint took: the toggle looked like it had not worked, because nothing on the screen changed for half a minute. Name resolution now passes through, so every request behaves like the fast case — the name resolves and the connection is dropped immediately. Measured after the change: the request now costs whatever the lookup costs — 0.3 to 0.6 seconds across runs, where it used to be 25. Safari's error page arrives in about 2. **Only outbound UDP to port 53 is allowed** — a connection to that same port over TCP stays blocked, because that already failed immediately and opening it would let a device you took offline hold a connection to anything listening there. **Your app is affected too, though less than everything else was**: tapflow refuses name resolution inside the app under test only where the app resolves the POSIX way, and `URLSession` resolves through a path tapflow cannot reach — so it now resolves the name and fails when it connects, where a device with no signal would have failed the lookup itself. An app that treats "the name resolved" as "I am online" will draw an online banner over a device that can reach nothing. What is unambiguously better is everything tapflow cannot reach at all, a web view or another app, which used to hang for half a minute. **Encrypted DNS is not covered**: DNS-over-TLS has a port of its own and could be added, DNS-over-HTTPS cannot be told apart from ordinary web traffic, and neither is included because nothing has yet measured whether a simulator uses them when the Mac is set up that way.

### Security

- `js-yaml` moved to 3.15.2 / 4.3.2 and `hono` to 4.13.7, closing **five Dependabot alerts across four advisories**, and `pnpm.overrides` stayed empty. The two counts differ because GHSA-2883-xcg3-v3hh is raised once for each of `js-yaml`'s affected version lines, 3.x and 4.x — the same shape as alerts #71 and #72 in the previous cycle. The four are GHSA-2883-xcg3-v3hh, GHSA-crvj-82cr-hjcx, GHSA-g6gw-c38x-mqfc and GHSA-gqvv-2mrq-wpjv. **Dependabot reported both as impossible** — `security_update_not_possible`, `latest-resolvable-version: 3.15.1` against a floor of 3.15.2, with `conflicting-dependencies: []` naming nothing that blocked it. Nothing did: `read-yaml-file` declares `^3.6.1`, which admits 3.15.2 freely, and `pnpm update` took all five with a fifteen-line lockfile change and no pin. That is the second time in two cycles that a bump reported as blocked was a lockfile which had never re-evaluated a range that already allowed the patch — see the entry under 0.20.0 below, which says the same thing about the previous `js-yaml` advisory.
- `js-yaml` (GHSA-2883-xcg3-v3hh, `maxTotalMergeKeys` does not limit CPU use for empty merge sources) is a **development dependency only** — it reaches the tree through `@changesets/cli` and `@manypkg/get-packages`, and no published package's production tree contains it.
- `hono` (GHSA-crvj-82cr-hjcx, GHSA-g6gw-c38x-mqfc, GHSA-gqvv-2mrq-wpjv) does sit in a published package's production tree, through `@modelcontextprotocol/sdk` inside `@tapflowio/mcp-server` — **and no hono code runs.** The SDK reaches it from `server/streamableHttp.js`, and tapflow's MCP server imports `server/mcp.js` and `server/stdio.js` and speaks over stdio. Verified by loading each entry point under a resolver hook rather than by reading imports: those two pull in nothing matching `hono`, while `streamableHttp.js` as a control pulls `@hono/node-server` and then `hono/ws`. So this is hygiene, not a hole being closed. It is worth stating plainly because the first attempt to establish it was a source grep for `from 'hono'`, which missed `@hono/node-server` entirely and would have called a first-class SDK export an example.

## [0.20.1] - 2026-09-04

### Changed

- **tapflow no longer pins any transitive dependency.** The `pnpm.overrides` block is empty. Nothing you install changes — every package it named already resolves at or above its security floor without it, checked by resolving the project both ways and comparing. It is mentioned because three of the eight entries had quietly gone out of date: each pinned `fast-uri` up to a version that later advisories moved past, so had any of them taken effect it would have chosen a version that was still affected, while looking, to anyone reading the list, like the matter was handled.

### Fixed

- **A Docker install can create its first account** ([#352](https://github.com/jo-duchan/tapflow/issues/352)). Until now it could not, at all: `POST /api/v1/auth/init` only answers a local client — the check that stops a stranger claiming a public instance before you set a password — and a container is always behind its bridge gateway, so `docker compose up` ended at a login screen nobody could get past. The error text points at `tapflow admin init`, but the image is relay-only by design and carries no CLI to run it. Set `TAPFLOW_ADMIN_EMAIL` and `TAPFLOW_ADMIN_PASSWORD` and the relay creates that first Admin while it boots. They can live in `<dataDir>/.env` instead of your compose file, which keeps the password out of your shell history and inside the volume you already mount — but `chmod 600` it yourself: `tapflow init` creates that file 0600 and the relay-only image has no CLI, so a container operator writes it under their own umask. The relay warns at boot when it is readable by others. It does nothing when an owner already exists, so your account is never replaced and restarts do not repeat it. **A password under 8 characters, or one variable without the other, stops the relay starting** — that only happens on an install with no owner yet, where serving anyway would leave it claimable by anything that reaches loopback, and where there is no working service to lose because nobody can log in either. Nothing changes if you do not set them. **Deploying tapflow with Docker is not documented yet** — there is no Compose file in this repository and no deployment guide, so this removes the wall at the end of that path rather than opening the path.

- **iOS network control keeps working after the filter is upgraded** ([#733](https://github.com/jo-duchan/tapflow/issues/733)). Every release that changes the filter replaces its system extension, and the version being retired holds on to the channel tapflow uses to ask the filter what it is enforcing. The new filter could not claim that channel, so the question went unanswered — while the filter itself was working normally. tapflow read the silence as "not working" and **Take device offline** went unavailable on Macs that had just upgraded, with `tapflow doctor ios` showing every check green. It now asks a second way, reading what the filter publishes about itself, so the control survives the upgrade that used to break it.

- **Upgrading the filter is less likely to interrupt the Mac's network** ([#733](https://github.com/jo-duchan/tapflow/issues/733)). The entry below switches the filter off before activating a replacement, which is what stops the outage it describes — but copying the new app into `/Applications` also makes macOS restart the filter on its own schedule, and that step ran while the filter was still on. It happened to finish 69 milliseconds ahead of the restart, which is a race rather than a margin: a slower disk reorders them. The filter is now switched off before the copy as well. Two other things that made the window longer are gone with it: the filter republishes its state as soon as it changes rather than waiting out an idle timer, and a filter that fails to open its control channel now says so in the log instead of reporting success.

- **Installing the network filter now checks that it came back** ([#725](https://github.com/jo-duchan/tapflow/issues/725)). macOS answers "not refused" rather than "working" when the filter is installed, and the entry below means the command has switched the filter off to replace it safely — so `tapflow migrate net-filter` could report that iOS network control was available over a Mac where nothing was filtering. It waits for a filter to report itself running — one that started after the install, rather than the previous filter's last heartbeat, which stays readable for a few seconds after it dies — and leaves as soon as one does. `tapflow setup ios` does the same. When none appears the command says so and exits non-zero rather than claiming success, and tells you how to take the filter out of the path if new connections on the Mac have stopped.

- **A renewed signing profile or a new Xcode now counts as a changed filter** ([#728](https://github.com/jo-duchan/tapflow/issues/728)). Since the previous entry, the extension keeps its version when nothing about it changed — which means anything the check misses stops being an extra replace and becomes one macOS skips silently, leaving a Mac on the old filter with every version reading correctly. Two things change the shipped extension without any source file moving: the provisioning profile it is signed with, renewed once a year, and the Xcode that builds it. Both are compared now. The build machine's own OS version is deliberately not, because it changes with every macOS point update and would make a software update replace the filter on every Mac.

- **Upgrading tapflow no longer replaces the network filter when the filter did not change** ([#724](https://github.com/jo-duchan/tapflow/issues/724)). Replacing it interrupts every new connection on your Mac while it happens, and until now every tapflow release that touched the filter's tooling at all triggered one — three of the six rebuilds so far changed nothing the extension is built from. The extension now keeps its version unless its own sources changed, so those releases cost a file copy and nothing else. The first rebuild after this change still replaces it once, because the build script itself counts as an input. `tapflow doctor ios` also tells the two apart now: when only the app in `/Applications` is behind it says so and points at `tapflow migrate net-filter`, rather than reporting a healthy filter over a binary the agent is about to call with flags it does not understand. And if the app has been deleted while its extension is still running, tapflow refuses to reinstall rather than guessing — it cannot tell whether what is on that Mac is newer than what it carries, and says which two things will fix it.

- **Replacing the iOS network filter no longer takes your Mac's network down with it** ([#723](https://github.com/jo-duchan/tapflow/issues/723)). The filter sits in front of **every** new connection on the Mac, not only the simulator's — that is how one simulator can be taken offline while nothing else is. `tapflow migrate net-filter` replaced it while that was still switched on, and when a filter stops while it is switched on macOS does not let traffic through unchecked — it blocks all of it, which is the safe choice for a filter and a sudden one for you. New connections failed immediately with `No route to host` rather than hanging. Connections already open kept working, so what you saw was a dead browser next to things that carried on, and a restart looked like the only way out. It was not: `TapflowNetFilter --off` takes the filter out of the path and your traffic returns, and [Troubleshooting](https://tapflow.io/guide/troubleshooting#network-lost-on-replace) now says so. The command switches the filter off before it activates the replacement and back on afterwards, and if it fails partway it tells you the filter is off rather than leaving you to find out. It also **refuses while devices are in use** — booted simulators, attached emulators, or a relay serving on `:4000`, because the person testing through that relay is not necessarily you; `--ignore-running-devices` replaces it anyway. A filter that was switched off is no longer reported as up to date: `tapflow doctor ios` says it is switched off and names the command that turns it back on, and neither `migrate net-filter` nor `setup ios` now treats a stopped filter as nothing to do. So a Mac interrupted midway is repaired by running the command again instead of showing green checks over a control that does not work.

- **The record button no longer drops keyboard focus when a recording stops** ([#624](https://github.com/jo-duchan/tapflow/issues/624)). It was `disabled` while the recording was processed and once it was saved, which takes a focused button out of the tab order — so activating "Stop recording" from the keyboard left the user on the page body, and the name that changed to say what happened was announced to nobody. The button now stays focusable and refuses the click itself, and a live region beside it says when the recording is being processed and when it is saved.

- `MacResources` now has a stable page-level heading, exposes the selected Mac via `aria-current`, and announces each Mac's online/offline state through visually hidden status text; the comment composer's file-attachment errors are announced and tied to the attach button.

- **TLS startup instructions now use the certificate-resolved hostname for remote agent connections** ([#627](https://github.com/jo-duchan/tapflow/issues/627)). HTTP and local fallback paths intentionally retain the host placeholder because an agent running on another Mac must not be directed to `localhost`.

- **The resource charts no longer reserve space for time that has not happened.** The window's right edge was rounded up to the next round tick so the tick labels would stay on clean times, which left up to a full step of axis that no sample can ever reach — an hour of empty chart on the 6h range, and 63 pixels of 504 on 7d. Empty because it is in the future, which reads as a gap in the data rather than as the edge of the window. The window now ends at the moment of the reading and the ticks are counted down from the last round step at or before it, so the labels stay round and the newest sample sits at the right edge. The same strip existed at both ends for a second reason — the plot was padded 16px inside the gridlines that frame it — so the window's own edges are now the grid's edges and the chart is filled from one side to the other.
- **The device viewer no longer draws a box around itself while you type.** Clicking the phone put the browser's focus on the whole viewer, and a focus has to be shown — so a ring appeared around everything at once, the phone and the buttons and the status card, and it came back mid-sentence on the keystrokes you were sending to the device. The viewer no longer takes focus at all. Nothing depended on it: tapflow starts forwarding your keys when you click the screen, not when the browser focuses something, so typing at the phone works exactly as before. The one place that focus was doing real work is kept — restart a device and you are put back on the restart button when it comes back, instead of at the top of the page.

## [0.20.0] - 2026-08-28

### Breaking Changes

- **`AudioStreamCapability` and `hasAudioCapability` are gone from `@tapflowio/agent-core`.** Nothing
  implemented them, nothing called them, and audio was never a detectable capability — it has no
  `AgentCapability` string because nothing gates on it, and the agents stream it through their own
  per-session machinery. An interface declared for a detection nobody performs told a third-party
  platform to do something neither built-in agent does. `Migrate:` if you built a platform against it, drop the
  `implements AudioStreamCapability` clause **and its import** — leaving the import behind is a hard
  error, not a warning. If you *called* `hasAudioCapability`, drop the check: audio was never gated,
  so there is nothing to detect. The frame types are unchanged and still exported —
  `AudioFormat`, `AudioFrame`, `AudioSampleFormat` and `AudioChannels` now come from the package's
  shared types rather than from that file.

### Added

- **Restart a device without leaving the session** ([#628](https://github.com/jo-duchan/tapflow/issues/628)). The network control could tell you to restart the device, and there was no way to do it from the screen you were on — the same is true of the input errors that say a device is not booted. The only route was back to the device list to pick it again, which loses the session. There is now a restart button in the toolbar, last in the group that holds the device's own controls. **It asks first**, because whatever state you had built up on the device does not come back; installed apps and their data do, since this restarts rather than erases — wiping is still the toggle on the device list where a session is being started. If the device does not answer, tapflow says so rather than spinning, and an answer that arrives late still finishes the restart rather than leaving the device switched off.

- **The iOS network filter now comes with tapflow, and one command installs it** ([#647](https://github.com/jo-duchan/tapflow/issues/647)). Taking an iOS simulator off the network needs a small system extension on the Mac that runs the agent, and until now tapflow did not ship it — so the feature worked and nobody outside the project could use it. It now travels inside the agent package: `tapflow setup ios` offers to put it in place on a new machine — it asks first, since a system extension that sees every connection a simulator opens is the last thing that should install unasked — and `tapflow migrate net-filter` does the same for a Mac that is already configured, or one where setup was declined. `tapflow doctor ios` tells you three things rather than one — whether it is installed, whether you have approved it in System Settings, and whether the extension actually running is the one your tapflow carries. That last one is not pedantry: replacing an extension only finishes when the Mac restarts, so the file can be up to date while the old one is still doing the filtering, and that is exactly when the control says your Mac is not set up. **What you are trusting is written down** — the extension is handed every connection the simulator opens before the traffic leaves the Mac, it is signed by the project, nothing leaves your Mac, and the docs say plainly what the signature does and does not prove.

- **Take an iOS simulator off the network, and put it back** ([#607](https://github.com/jo-duchan/tapflow/issues/607)). The counterpart to the Android half above, and it takes three mechanisms rather than one, because a simulator has no radio to switch off — it is processes on your Mac sharing your Mac's network stack. So a host-level filter drops that one simulator's traffic, an injected library tells the app under test its path is unsatisfied, and the status bar stops showing service. Each alone would let you sign off on something untrue: block the traffic without telling the app and the offline banner never appears, tell the app without blocking anything and only the banner is real, change the status bar alone and nothing is. **Only the simulator you toggled is affected** — your Mac keeps working, and so does every other simulator, which is what tells two testers' sessions apart on one machine. **The connections the app is already holding are cut too**, so going offline mid-session behaves like losing signal rather than like a device that keeps talking over the socket it already had. **localhost keeps working**, so a dev build talking to Metro on your Mac, and tapflow's own instrumentation inside the simulator, are untouched. **This needs a signed system extension on the Mac running the agent**, which now ships with tapflow — see the entry above for installing it; until it is installed the control says so instead of failing, and the app under test has to have been launched through tapflow for the app-facing half to work — the control says that too, and says what to do about it.
- **Take an Android device off the network, and put it back** ([#607](https://github.com/jo-duchan/tapflow/issues/607)). Airplane mode, so the emulator is genuinely offline rather than the app being told a story — offline banners appear, retries fail, and cached screens behave the way they will on a real phone in a lift. A device someone left offline is put back on the network when the next session boots it, so you never inherit a colleague's test state.
- **Take a device off the network from the browser** ([#607](https://github.com/jo-duchan/tapflow/issues/607)). A button in the simulator toolbar puts an Android emulator into airplane mode and takes it back out — so the offline banner, the failed retry and the stale cached screen can be seen without touching a terminal. It appears only for an agent that says it can do this, which is why the iOS half above needed no dashboard change of its own. The button has four positions rather than two: a device nobody has heard from yet and one whose report never came are shown differently from each other and from both on and off, because "on the network" is not a safe thing to say about a device nobody has heard from. A device whose network tapflow can no longer change still shows where it is — that is a different thing from not knowing, and the button says which. Neither unsettled position is disabled: clicking is what asks the device. And the toggle moves when the device answers, never when you click, so what is on screen is where the device is rather than where you asked it to go.
- **Reconnecting no longer loses track of whether the device is offline** ([#614](https://github.com/jo-duchan/tapflow/issues/614)). Close the tab, lose Wi-Fi for a moment, or open the session on a second screen, and the relay asks the agent to re-read the device rather than guessing — so the control shows what the device is actually doing instead of whatever it was doing when you first opened it. The relay deliberately does not remember the answer, because airplane mode can be changed by anyone with `adb` and a terminal, and a remembered value would be confidently wrong.
- **Full reset now works on Android.** The toggle wipes the emulator's user data before booting it, the counterpart to erasing a simulator on iOS — so a tester can start from a first-launch state without touching Android Studio. Because the wipe can only be applied while the emulator starts, one that is already running is stopped and started again, which is what iOS does for the same reason; expect the extra boot. If it will not stop — or if tapflow cannot see well enough to tell — the boot fails and says so rather than quietly handing you a device that was never wiped. `-no-snapshot` was already passed on every boot and is **not** this: it skips the saved snapshot and keeps user data, so nothing was being wiped before ([#447](https://github.com/jo-duchan/tapflow/issues/447)).

### Fixed

- **The network control stops asking you to launch an app you already launched** ([#629](https://github.com/jo-duchan/tapflow/issues/629)). Taking an iOS simulator off the network needs a small library loaded into the app under test. If macOS declined to load it — a mismatched architecture, a change in a new Xcode — nothing said so anywhere: the control asked you to launch an app through tapflow, which you had, and went on asking for the rest of the session. It now says that tapflow could not confirm the library loaded — which is what is actually known, since nothing was heard from it — instead of asking again for something you had already done. And `tapflow doctor ios` gained a check that reads what your Xcode provides, so the version of this failure that a new Xcode causes is visible before you start rather than after you have signed something off.

- **Taking one simulator off the network no longer costs the whole Mac a little on every connection** ([#685](https://github.com/jo-duchan/tapflow/issues/685)). The filter that drops a simulator's traffic was working out which process owned every new connection your Mac made — your browser, your mail, everything — including while no device was offline at all, which is most of the time. With nothing to block, that answer could not change anything. It now does no work until a device is actually offline. This is not a speed-up you will feel: measured at roughly five connections a second, it was about 0.2% of one core, and turning the filter off entirely changed nothing observable. It stops because it was work being done for nothing.
- **tapflow can now tell that a simulator's traffic was actually dropped, not just that the filter was told to drop it** ([#654](https://github.com/jo-duchan/tapflow/issues/654)). The filter's status file said which devices it had been asked to block. That is not the same as blocking them — a simulator whose connections cannot be traced back to it keeps talking while the file looks perfect, which is deliberate, because guessing wrong there would cut your own browser. The file now records how many of each device's connections were actually dropped. **Nothing changes on screen**: a count of zero means nothing at all, since a device sitting idle makes no connections to drop, so it is written to the log for whoever is diagnosing rather than shown as a state. Requires reinstalling the network filter — `tapflow migrate net-filter` — and until you do, everything behaves as before.

- **A tapflow agent no longer answers for a device you did not ask about** ([#617](https://github.com/jo-duchan/tapflow/issues/617)). On a Mac running two Android emulators, the entry points that take no session — the ones an embedded caller or a third-party platform would use — resolved the device by whichever the relay registered first. A screenshot could come back from the other emulator, and taking a device off the network could take *somebody else's* off instead, while they were testing on it. They now refuse and say how many they found, which is what the iOS agent has done since the feature shipped. Nothing changes for the browser: every control you touch names its session already.

- **The network button no longer describes a device that is restarting** ([#625](https://github.com/jo-duchan/tapflow/issues/625)). A restart keeps the session, and the control only reset when the session changed — so for the half-minute an emulator takes to come back it kept showing the position from before, while the device was being brought up with the opposite setting. It now waits for the device to say where it is, the way it does on a first boot.
- **The device toolbar's groups mean something, and the same button is in the same place on both platforms** ([#634](https://github.com/jo-duchan/tapflow/issues/634)). The buttons are ordered by what you are doing to the device — move around the app, leave the device in a state, take something out of the session, change the environment around it — and Android's order came from the agent while iOS's came from the browser, which meant a change in one package could rearrange the toolbar in another with nothing to notice.

- **Starting a second tapflow agent no longer puts the first one's devices back online** ([#658](https://github.com/jo-duchan/tapflow/issues/658)). The network filter is shared by the whole Mac, and each agent used to write its entire idea of it — so a second agent starting, which knows of no offline device, wiped the first one's work. Its tester was left watching an offline control over an app that could reach the network fine. Agents now change only the devices they name. `tapflow agent start` also stops rather than starting a second agent for a platform that already has one on that Mac, which is the setup that made this reachable; one agent has always managed every simulator on its machine.

- **A healthy app no longer reports that its network state could not be confirmed** ([#653](https://github.com/jo-duchan/tapflow/issues/653)). The library tapflow injects into the app writes a small file saying whether its hooks took, and it wrote it in place — truncating the file the agent may be reading at that moment. The agent reads it whenever a viewer joins, whenever a device becomes ready and after every toggle, so a read landing inside the write happened on sessions where nothing was wrong, and the control said it could not confirm the state. The file is now written beside its target and renamed onto it, so a reader sees the whole old one or the whole new one.
- **`tapflow doctor ios` reports the injected library, and a missing one stops asking for a pointless reboot** ([#653](https://github.com/jo-duchan/tapflow/issues/653)). The library tapflow injects to tell an app it is offline had no check anywhere, while the filter that cuts the traffic has five. A damaged install was therefore silent in the worst way: macOS ignores an injection path that does not exist without a word, so the app ran unhooked and the control went on asking you to launch an app through tapflow — while the app you launched was running in front of you, for as long as the session lasted. Doctor now names the library, and the control says tapflow could not reach inside the app, which is what happened.

- **A failure to change the status bar no longer fails the whole toggle, and a half-written check no longer reads as a broken app.** Taking an iOS simulator off the network sets three things, and the last of them — the status bar's signal indicator — only reports. If it failed, the whole request failed and said so, on a device whose traffic really had just been cut: you were told the toggle did not work while the app under test was already offline. It is now let go, and the next toggle sets the bar again. Separately, the small file the injected library writes to say whether it took is written a byte at a time, so reading it at the wrong instant gets half a file — which tapflow reported as "this app cannot be told it is offline", a verdict that file cannot support. It now says it could not confirm and to try again, which is what actually resolves it — the file finishes writing a moment later. Telling you to restart the device would have cost the session's app state to fix nothing.
- **The network control now refuses rather than half-working, and tells you when a device came back online behind your back.** Taking an iOS simulator off the network needs three things to happen together, and only one of them actually stops traffic. If that one cannot be applied — the host filter is not installed, not approved, or not running — tapflow used to apply the other two anyway: the app under test was told it had no connection and its open sockets were cut, while every request it made carried on succeeding. You could watch an offline banner appear, tick off "handles no connection", and have tested nothing. It now applies all three or none, and the button says which. **And enforcement can stop after you have already checked something**: if the filter is switched off or crashes while a device is offline, the traffic flows again for a few seconds before macOS brings it back, so you are now interrupted and told that what you checked while it was off needs checking again — rather than being left looking at a control that still says offline.
- **The network button says what to do, and stops offering a retry that cannot work.** Every failure used to arrive under one name, so a device that was merely rebooting was reported as one that will never do this — and the dashboard, unable to trust the name, said only "tapflow can no longer change it" for all of them. Each state now carries its own next step: launch an app through tapflow, restart the device, try again, or go and ask whoever runs the Mac. Where clicking again genuinely might work the button offers it; where it cannot, the button says so in its name instead of leaving the colour to carry it — which is the channel a screen reader does not have.
- **Updating the iOS network filter no longer stops without saying why, and its status file comes back after the filter is switched off and on.** Two separate faults in the system extension that takes a simulator off the network, both of which made tapflow describe itself wrongly. Installing an *update* to the filter would hang and then report a timeout with nothing to explain it — macOS asks the app which version to keep, and the object meant to answer had already been released, so no answer ever came. That failure was investigated three times and written off as having no known cause; it never affected a first install, only a replacement. Separately, the small status file the filter writes — the thing that tells tapflow it is genuinely running — was removed when the filter stopped and then never rewritten, so from the first stop onward the file stayed missing while the filter went on filtering. Nothing read that file until the agent side landed in this same release, so this was never something anyone could have seen. It would have become visible as the opposite of the confusion the file was added to prevent: a device reported as beyond tapflow's control while its traffic really was being dropped.
- **tapflow can now tell when the network filter is not actually running.** Taking an iOS simulator off the network needs a system extension on your Mac, and until now nothing checked that it was still there and doing its job — so if it had been disabled, or had crashed, the control would happily report the device as offline while traffic kept flowing. The filter now leaves a small status file that says what it is enforcing, refreshed every few seconds, and removed when it stops. Also: changing a device's network no longer asks macOS to re-install the extension every single time, which it was doing for what is really just a settings write.
- **The offline banner no longer risks crashing the app you are testing.** When you take a simulator off the network, tapflow re-delivers the app's own network-path handler so the app finds out. That handler was being called on tapflow's thread rather than the one the app asked for — and an app that updates its UI from it was then doing so off the main thread. It now runs where its owner said it should. Cutting the app's open connections got safer too: a descriptor that changes identity while tapflow is deciding about it — or that cannot be identified at all — is now left alone, rather than cut on a verdict about a socket that is already gone.
- **Reconnecting no longer makes tapflow forget which simulator is yours.** When the relay restarts — an upgrade, a dropped Wi-Fi moment, a laptop waking — the agent reconnects and used to lose track of which devices were running. Anything that had to work out *which* device you meant then failed on one that was up in front of you: taking a screenshot, launching an app, reading the UI tree, opening a URL, installing a build. It stayed wrong until you happened to tap the screen or boot something, which on an idle session could be never. Those now ask the simulator instead of trusting a note they had just thrown away — and if you also have a simulator of your own open in Simulator.app, tapflow still knows which one is its, rather than refusing because it can see two.
- **The network button no longer looks broken while it works.** Two problems, both about a control saying the opposite of what it does. Pointing at it repainted it as an ordinary button, so whatever colour it was using to report a state disappeared exactly while you were looking at it. And on iOS, the ordinary opening seconds of a session — the injection in place, no app launched under it yet — were reported as a failure, drawn as if nothing could be done and captioned "tapflow can no longer change it": wrong about the past, since nothing had been armed, and wrong about the present, since clicking really does take the device off the network. That state now says what is actually missing — launch an app so it is told too — while a control tapflow really cannot steer is drawn as unusable whichever way the device is pointing, rather than only when it is online — it used to go faint at offline, which reads as a button you cannot press.
- Relay startup output now advertises the first concrete non-`localhost` DNS SAN from an imported TLS certificate, falling back to a concrete subject CN only when the SAN extension is absent. Certificates with unusable DNS SANs keep the `localhost` fallback and emit a warning; IP-only and malformed certificates fall back without that warning. ([#293](https://github.com/jo-duchan/tapflow/issues/293))
- **Full reset** now appears based on what the device agent says it can do, rather than on which platform you picked. The control was offered for every iOS device and hidden for every Android one, which was right about the agents of the day and wrong about any other combination: an agent older than the feature was still offered a toggle it has no code for, and an Android agent that gains the ability would still have had it hidden — which is the half that landed above in this same release. If you run an agent from before this release against a newer relay, the toggle is now correctly absent instead of erasing nothing — one more reason to upgrade agents and relay together, as 0.19.0 asked.

### Changed

- The dashboard's icon set moved to **lucide-react 1.x** from 0.577 — housekeeping ahead of the network control for [#607](https://github.com/jo-duchan/tapflow/issues/607), which will use an icon lucide added in v1.6.0. Nothing you interact with changes: forty-nine of the fifty icons in use are drawn from identical data, the fiftieth is the book on the sidebar's Docs link and it has been redrawn with rounder corners, and all the JS the dashboard ships grows by 30 bytes.

### Security

- `js-yaml` moved to 3.15.1 / 4.3.1 (GHSA-5p4m-2wfm-xmqj — quadratic CPU consumption resolving `!!omap`), and its two `pnpm.overrides` entries were retired with it. The pin listed under 0.16.0 below no longer exists: the declared ranges had admitted the patch all along, so what held the old version in place was a lockfile that never re-evaluated them, not a range that forbade it. Development dependency only — no published package carries `js-yaml`.
- `shell-quote` and `dompurify` lost their `pnpm.overrides` entries as well, this time with no version change at all: both already sit at the highest floor any advisory for them asks for (1.9.0 and 3.4.13), and neither entry was doing the work. `concurrently` pins `shell-quote` to an exact version, which the key `<1.8.4` never intersected; `mermaid`'s caret on `dompurify` reaches the same release the override named. 0.9.2 below announced a dompurify pin at 3.4.11, raised since without a note of its own — there is now no pin on either package at all. Both are development dependencies of private packages only.
- `@hono/node-server` lost its entry as well, again with no version change, and this is the one that reaches a published package's production tree — through `@modelcontextprotocol/sdk` inside `@tapflowio/mcp-server`. It is also one of the two that pnpm was really consulting: the SDK declares `^1.19.9 || ^2.0.5`, the key `<2.0.5` intersected its 1.x branch, and the replacement `>=2.0.5 <3` therefore withdrew a major line the SDK says it supports. Installing `@tapflowio/mcp-server` from npm was unaffected either way — `pnpm.overrides` does not travel into a published tarball, so a consumer has always resolved the SDK's own range.
- `esbuild` lost the last entry, emptying the block of everything the audit had flagged. It was the other one pnpm consulted — `tsx` declares `~0.28.0` and the key `>=0.27.3 <0.28.1` intersects the bottom of that — but the newest 0.28.x is 0.28.2, so the declared range reaches it unaided. 0.9.0 below announced an esbuild bump to clear advisories; that pin is gone too. **This does not make esbuild clean.** `vite@5.4.21` under vitepress resolves 0.21.5 and `vite@6.4.3` resolves 0.25.12, both inside GHSA-gv7w-rqvm-qjhr, and the retired key never intersected either caret — so nothing about them changed here. They are build tooling, they reach no published package, and moving them means moving vitepress.

## [0.19.0] - 2026-08-19

**The wire answers.** Every request now carries an identifier its reply echoes, every refusal comes back
with a machine-readable reason, and a session belongs to the client that opened it rather than to one of
its sockets. Most of what is listed below is one program: paths where nothing was sent, so whoever asked
found out by waiting.

### Breaking Changes

- **Requires Node.js ≥ 22.** Node 20 reached end of life on 2026-04-30 and no longer receives security
  patches.
  `Migrate:` upgrade the Node on the Mac running the agent and on whatever runs the relay. `nvm install 22`
  or the installer from nodejs.org; `tapflow doctor` reports the version it finds.
- **Update your agents and your relay together.** Requests now carry an identifier the reply echoes, so
  the relay can tell which answer belongs to which request. An agent from before this release does not
  echo it, and the reply is then discarded rather than misattributed — safer, and still a failure: an app
  install started from the dashboard sits on "Installing…" with no Launch control, and a deep link opened
  through `open_url` does nothing. A client newer than its relay has the mirror problem on a refused
  session join, which runs to its deadline instead of saying why.
  `Migrate:` upgrade every device agent to this release at the same time as the relay. Packages are
  versioned together, but nothing installs them together — this is the case where a Mac left on the
  previous agent is the one that breaks.
- **An agent must now send a machine-readable `reason` when it refuses an input.** `input:error` used
  to guarantee only `message`, the human-readable prose each agent writes for itself, while `reason` —
  the closed set a caller actually branches on — was optional. That is backwards: the field you were
  guaranteed was the one you must not depend on. `reason` is required now and `message` is optional.
  Every agent shipped with tapflow already sends one, so no producer here had to change; what this
  affects is a third-party or self-modified agent built against an older contract.
  `Migrate:` add `reason` to every `input:error` your agent sends, choosing from `not-booted`,
  `channel-starting`, `channel-unavailable`, `no-gesture`, `dispatch-failed`, `unsupported` or
  `malformed`. Pick by what the caller should do differently, not by which of your internal states
  produced it — the set is deliberately smaller than any one agent's internals. (`not-session-owner`
  is the eighth member and is the relay's alone: it refuses such a frame at its door, before any agent
  sees it.) Prose stays welcome in `message` and may now be omitted.
- **`@tapflowio/relay` no longer exports `RelayMessage` or `MessageType`.** They were the relay's own
  copy of the wire contract — a flat interface where `type` was the only required member, and a
  hand-maintained list of 63 literals beside it — and they disagreed with `@tapflowio/protocol` about
  the same fields, which is the drift this release closes. Nothing in tapflow imported them; this
  affects code outside it that did.
  `Migrate:` import the message types from `@tapflowio/protocol` instead, which declares one interface
  per message and unions them by direction — `BrowserToRelay`, `AgentToRelay`, `BrowserInbound` and so
  on. A `RelayMessage` used as "any frame on this socket" becomes the union for that socket's
  direction, and narrowing on `type` gives the individual message.

### Changed

- **The relay now checks every message it receives against the contract, and refuses the ones that
  break it.** Every frame is checked for its type, its address and its correlator; a command sent by a
  browser is checked in full, down to its payload. Until now it checked only what it *sent*. A command with a missing payload, an empty
  session id, or a build id that was not a number was forwarded to a device anyway — or answered with a
  reply whose own required field was missing, which every client discards, turning a diagnosis into a
  caller waiting out its deadline. A refused command is now answered where the request has a reply, so
  the caller is told which field was wrong instead of waiting; where it has none, the frame is dropped
  and the log names the field. Well-formed messages are unaffected.
- **A field appended to a browser message no longer reaches a device.** Anything the contract does not
  declare is removed before the relay forwards it on. Messages coming *from* an agent are forwarded
  untouched, so an agent newer than its relay does not lose fields it adds.
- **`@tapflowio/protocol` has a second entry point, `@tapflowio/protocol/validate`.** It holds the
  relay's inbound parser, and it brings the package its first runtime dependency (`zod`). The main
  entry is unchanged — types only, fully erased by `import type`, and it does not reach `zod` — so a
  consumer that imports only `@tapflowio/protocol` gains nothing in its bundle.
- Split stable dashboard vendor dependencies into smaller chunks to reduce maximum bundle size and improve cache reuse across releases.
- **A refused session now says which session it refused and why.** Opening a device someone else already
  has open, or one whose Mac is under load, used to produce a generic failure the dashboard could not
  attribute — with two tabs opening at once it could even be shown against the wrong one. The refusal now
  names the session and carries one of three reasons, so the second tester is told the device is in use
  rather than that something went wrong.

### Fixed

- **A boot that will not finish now says so, instead of letting you wait.** Re-pick a device while the
  first one is still starting, or shut it down mid-boot, and the agent abandoned the earlier boot in
  silence — nothing was sent in either direction, so whoever asked found out by waiting: 30 seconds for an
  MCP caller, two minutes for a flow run, forever for a spinner. An abandoned boot is now answered on its
  own request — superseded by a newer boot, abandoned by a shutdown, or invalidated by the agent losing
  the relay — as long as the agent still has an open connection to answer on; when it does not, the relay
  ends the wait instead by declaring the agent away. A tester sees nothing for the boot they replaced
  themselves, and the failure of the one they are waiting on exactly as before.
- **A slow cold boot is no longer reported as a failure that never happened.** The agents poll a booting
  device for up to 90 seconds (iOS) or 120 (Android) before explaining what went wrong; `mcp-server` gave
  up at 30, inside both, so a device that was simply slow came back as a bare timeout while the
  explanation was on its way. `flow-runner` sat at exactly Android's 120, leaving no room at all. Both now
  wait past the agent. The cost of waiting longer is worth knowing: a wedged relay blocks an MCP caller
  for three minutes rather than 30 seconds, so a host whose own tool timeout is shorter will cut in first
  with a message of its own.
- **Losing the relay mid-boot no longer leaves an Android agent finishing a boot nobody owns.** Both
  agents drop their device state when the connection goes, but a boot already running holds its own
  reference to one; on Android it ran to completion against that, standing up a video stream and
  announcing the device ready for a session that no longer existed.
- **Nobody else can power off a device you are using.** Any signed-in client that knew a session id could
  shut down a colleague's simulator mid-test. The check that stops it could not be added before: the
  browser tab that holds a session and the one that sends the shutdown when you navigate away are
  different connections, so refusing "not the holder" would have refused the tab's own cleanup and left
  devices running. A session now belongs to whoever opened it rather than to one of their connections.
- **A Wi-Fi blip no longer costs you your session.** The relay treated a connection as present until TCP
  or a heartbeat noticed otherwise — up to a minute after a laptop went to sleep — so returning inside
  that window meant being told the device was in use, by yourself. A device whose tester's connection
  died — a sleeping laptop, a dropped network — frees up in at most 45 seconds rather than up to a minute,
  and no longer shows as free while it is still in use: "can I take this?" and the
  "In use" badge read the same signal now.
- **A refused `connect_device` says which of the three refusals it was.** It reported the relay's prose
  alone, so "the device is open in another browser session" and "this Mac is over its resource ceiling"
  arrived as sentences a model had to guess at rather than the closed reason it can act on. A failed
  screenshot or UI-tree query likewise says what is wrong with the *session* now, not only what the relay
  said about the request — so one failing because the agent dropped its device binding no longer reads as a
  bare status code. That is the least useful moment for it, since a screenshot is usually being taken to
  explain a step that already failed.
- **Disconnecting from a session no longer leaves a request hanging for its full deadline.** An AI agent
  that disconnects while a boot is still in flight — ordinary, since tool calls run in parallel — used to
  get a bare timeout thirty seconds later. It fails immediately now and says the disconnect is what ended
  it, while still warning that the request may have reached the device anyway. A worse version of the same
  gap could have reported a boot that never happened as success, after re-joining the same session.
- **A flow run whose device dies stops blaming the selector.** When the agent restarts mid-run its device
  binding is gone, and nothing in a flow can restore it — flows boot once, before the first step. Every
  remaining step used to poll for its full timeout and fail with "no element matched", so a restart three
  steps into a ten-step flow spent eighty seconds pointing at the wrong thing. They now fail as soon as the query does and say the
  session needs booting again. The relay's fifteen-second grace for an agent that may come back is
  untouched: queries keep retrying through it exactly as before.
- **Shutting a device down through an MCP client fails in a second instead of half a minute.**
  `device:shutdown` was the one command from a browser that the relay never answered when it could not
  deliver it — a stale session id or an agent that had gone away produced no reply at all, so
  `shutdown_device` reported "Request timed out" with no cause after 30 seconds. It now says which of the
  two happened. The device list had the other half of the same silence: a row stuck on "Shutting down…"
  with both its buttons hidden for the rest of the page's life.
- **A tester whose browser reconnects lands back in their session instead of being thrown out of it.**
  Re-joining a session the tab already held was refused as "session not found" — for a live session, held
  by that tab, which the device list reported as theirs. The viewer reads that as the agent having
  disconnected, so a two-second Wi-Fi blip ended a session that was fine. Re-joining is now the same as
  joining, cached screen state included.
- **Devices no longer stay booted with nobody watching them.** The relay tracked one session per browser
  connection, but one connection can hold several — an AI agent driving two devices uses a single one. When
  it went away only the most recent session was released; the rest stayed marked in use for as long as the
  relay ran, with no idle timeout, so their simulators kept running. Every session a connection held is
  released now, each with its own timeout.
- **An input that never reached the device was reported as having landed.** Every path that could refuse
  or drop an input — a simulator that is not booted, an input channel still starting, an agent that went
  away, a helper process that died — either said nothing or said success. An LLM driving the device through
  MCP moved on as though the tap had happened; a `tapflow flow` run failed several steps later with
  "selector not found", which is the worst place to lose a cause; and the dashboard showed nothing at all.
  Every one of those now answers, and says which of the two it is: the input was refused, with the reason,
  or it could not be confirmed — which is not the same as saying it did not happen, because an
  acknowledgement can arrive after the wait for it has ended. Repeating an input that did land would
  duplicate it, so the message says to check the device rather than to retry.
- **A reply could be attributed to the wrong request.** Boots, shutdowns, app installs and launches, URL
  opens and input acknowledgements carried nothing tying a reply to the request that asked. Two overlapping
  requests on one session and the first answer settled the wrong one — so a boot that failed could be
  reported as the one that succeeded, and an acknowledgement that arrived late was read as the next input's.
  Each of those now carries a correlator the reply echoes.
- **A dead session hung until the deadline instead of saying so.** When an agent went away mid-command, the
  relay said so on the wire, and the MCP server and flow runner ignored it — an app
  install waited out its full two minutes and reported a timeout. They read those messages now and fail with
  the reason. A device whose agent reconnected is reported as needing a boot rather than as a reset device,
  because the app is still running.
- **An app install could fail with "No devices are booted" on a device that was starting up.** Booting a
  simulator was announced as finished when the command to boot it returned, which is 7.6 seconds before the
  device is actually ready. Anything issued in that window — an install, a launch, an input — hit a device
  that was still coming up. The agent now waits for the device to report itself booted before saying so.
- **A JPEG screenshot could come back as PNG bytes labelled JPEG.** Android always produces PNG whatever is
  asked for, and the label was taken from the request. The MCP server picks its image parser by that label,
  so it measured PNG bytes with a JPEG parser and handed the model a wrong screen size — which the model then
  used as the divisor for every tap coordinate. The format is read from the bytes now.
- **`tapflow flow` reported an environment failure as a product failure.** A step whose input the relay or
  the agent refused failed with the selector error from the next step rather than the refusal, so a CI run
  showed a broken assertion where the device had simply not been reachable.
- The iOS fallback video path emitted PNG frames under a JPEG label. No entrypoint shipped with tapflow
  selects it; it affects a consumer of `@tapflowio/ios-agent` that sets `intervalMs` itself.

- **A scrcpy server process error could take down every Android device the agent manages, not just the one session.** The scrcpy server process spawned for a real-device session had no error handler; an unhandled error on it (e.g. the server process failing to spawn, or a permission error on kill) crashed the whole android-agent process, ending every session it was managing. It's now logged instead.
- `TouchHelper` and `KeyboardHelperDaemon` could leave a wedged helper process running after `stop()` — only `SIGTERM` was sent, with no fallback. Both now escalate to `SIGKILL` after 1s if the process hasn't exited, matching `ScreenCaptureStreamer` and `XCUITreeReader`.

## [0.18.0] - 2026-08-03

### Added

- **Restarting a device agent no longer costs you your place.** Upgrading or restarting an agent used to end every session it held: the tab you had open was sent back to the Mac list, and you navigated back through the app to where you had been. The relay now holds a session for 15 seconds after its agent's connection drops, and an agent that comes back reclaims it — the stream returns on its own with the app still on the screen you left it on, and no reinstall, so nothing you had entered is lost. If the agent does not come back the tab says it is waiting and then says the session ended, instead of showing a picture that quietly stopped updating. `TAPFLOW_AGENT_GRACE_MS` sets the window; `0` turns it off.
- `@tapflowio/protocol`, one place the WebSocket message shapes are declared for the relay, the dashboard and the MCP server. They were three hand-kept copies that had already drifted; a message the relay sends is now a compile error everywhere it is spelled wrong.

### Fixed

- **Full reset erased devices nobody asked to erase, and failed on the ones people did.** The toggle stayed on for the rest of the session, so every later reconnect wiped the simulator again — a Wi-Fi blip was enough. It also failed outright on a device that was already running, which is most of them. It now erases once, when asked, and shuts a running device down first.
- **App install and launch failures reached nobody.** A missing build, an unknown session or an offline agent produced either an error with no session attached or, when the agent was gone, nothing at all — so an MCP caller waited out its timeout and reported a failure with no cause. Every one of those paths now answers immediately, addressed to the session that asked.
- **Commands went to whichever simulator happened to be booted.** With two devices up, an install or a launch could land on the wrong one, and `simctl` picked silently rather than erroring. Each command now names the session's own device.
- The dashboard could report a device as ready with nothing streaming behind it — a simulator someone had left running was announced as live before the agent had done anything with it, leaving a viewer waiting for a first frame that was never coming.
- Booting an iOS device no longer hides `Simulator.app`. The workaround dated from an older Xcode and, on the supported line, only cost a window flash on every boot.

### Changed

- An agent that goes away while you are watching now tells the tab so, and the tab says which of the two it is: waiting for the agent to come back, or the session is over. Both are new messages on the relay-to-browser contract; a viewer that predates them ignores them, as before.
- While an agent is away its devices are not offered on the Mac list, and `tapflow status`, `list_devices` over MCP and flow-runner see the same — a device nobody can reach for the length of the window is not one to hand out.

## [0.17.0] - 2026-07-27

### Added

- **Copy and paste now cross between the dashboard and the device.** Cmd/Ctrl+V sends your clipboard to the simulator or emulator and pastes it there; Cmd/Ctrl+C brings what you copied on the device to your own clipboard in one press. Previously neither direction existed, so accounts, tokens and deep links had to be retyped by hand. Paste works everywhere including plain-HTTP LAN; copy needs the dashboard over HTTPS or localhost, because proving the copy actually landed takes a round trip and no clipboard API available on plain HTTP accepts a value arriving that late — on plain HTTP the copy still reaches the device and the dashboard says why it stopped there. The agent presses the device-side chord itself and confirms the clipboard changed before answering, so a slow device cannot hand back its previous contents as if freshly copied.
- MCP `tap`, `swipe`, `press_key` and `press_button` report what actually happened instead of always reporting success. They were fire-and-forget: against a session whose device was not booted the input was dropped and still answered `{tapped: true}`, which also made parallel test results untrustworthy.

### Fixed

- Cmd/Ctrl+C, +V and +X on Android typed the letter into the app instead of copying, pasting or cutting. The key handler ignored the Ctrl/Meta modifier; a chord is now a command, not text.
- No audio from Android in the dashboard, with the emulator's sound coming out of the agent Mac's speakers instead. The bundled encoder binary lost its executable bit on a fresh install, so the agent fell back from the emulator's gRPC backend to scrcpy — and audio capture and host-mute only exist on the gRPC path. Only visible with the dashboard and the agent on separate Macs.
- iOS sessions silently dropped every tap, swipe and keystroke after an agent reconnect. The input channel was created only during `device:boot`, so a session that came back without one discarded input with no error — and the device looked responsive because screenshots and UI-tree reads travel a different path.

### Changed

- Agents advertise what they implement in `agent:register`, and the relay echoes it to the viewer on `session:joined`. Absent means unsupported, so an agent older than a capability keeps working untouched rather than being probed by timeout.

## [0.16.0] - 2026-07-22

### Added

- Flow selectors gain two optional disambiguators for the object form: `role` narrows by element kind (e.g. `{ label: "New Orders", role: button }` when a button and its inner text share a label), and `index` (0-based) picks the Nth remaining match (e.g. `{ role: cell, index: 2 }` for a label-less, id-less row). Additive — bare-string and `{ id }` / `{ label }` selectors are unchanged; the object form now needs at least one of `id` / `label` / `role`.
- MCP `run_flow` installs the build before replaying when `buildId` is set (parity with `tapflow flow run --build`), so a flow's `clearState` / `launchApp` finds the app present even after a session ended or the app was never installed. Pass `install: false` to skip.
- MCP `shutdown_device` — powers a session's booted simulator/emulator down to free resources or force a cold boot next time. Distinct from `disconnect_device`, which only leaves the session and keeps the device running.

### Fixed

- `tapflow flow run`: wait steps (`tapOn` / `assertVisible` / `assertNotVisible`) no longer fail the instant a ui-tree query throws — e.g. the app not being in the foreground yet right after `launchApp`. The poll loop retries transient query failures (foreground race, idle timeout, network) until the step deadline while failing fast on permanent ones (bad request, auth, missing session), and bounds each query with an abort signal so a stalled response can't block past the deadline. This removes the long-press-as-sleep workaround.

### Security

- Pinned transitive dependencies past their advisories via `pnpm.overrides`: `axios` ≥ 1.18.0 (GHSA-xj6q-8x83-jv6g), `protobufjs` ≥ 7.6.5 (GHSA-j3f2-48v5-ccww), `body-parser` ≥ 2.3.0 (GHSA-v422-hmwv-36x6), and `js-yaml` 4.x ≥ 4.3.0 (GHSA-52cp-r559-cp3m).

## [0.15.0] - 2026-07-20

### Added

- `tapflow migrate data-dir` — a one-shot command that moves a legacy `.tapflow-data/` into the unified `.tapflow/data/` layout: atomic rename (no copy, no data loss), repoints `local.dataDir` in `tapflow.config.json` when it pinned the old default, and updates `.gitignore`. Idempotent; conflicting or cross-filesystem states stop with manual guidance.
- `tapflow setup android` installs Android `build-tools` (pinned `35.0.0`), and `tapflow doctor` gains an `aapt (build-tools)` check — apk metadata extraction needs it.

### Breaking Changes

- `POST /api/v1/builds`: an `.apk` upload that specifies `app_id` is now rejected with `400` whenever the relay can't read the APK's package name (Android build-tools / `aapt` missing, or the APK itself unreadable/corrupt), instead of storing an unversioned build under that app. Migrate: install build-tools on the relay host with `tapflow setup android` (or re-export a valid APK), or omit `app_id` to file the build separately.
- The default relay data directory moved from `.tapflow-data/` to `.tapflow/data/`, unifying all project state under a single `.tapflow/` root (`data/` runtime, `flows/` committed, `artifacts/` screenshots). **Existing installs keep working without action:** a `tapflow.config.json` that pins `local.dataDir` (which older `tapflow init` wrote) is honored as-is, and a config-less default install keeps reading a pre-existing `.tapflow-data/` (with a one-line hint). To unify the layout, run **`tapflow migrate data-dir`** once — it atomically renames `.tapflow-data/` → `.tapflow/data/` (no copy, no data loss), repoints `local.dataDir` when it pinned the old default, and adds the runtime paths to `.gitignore`. Cross-filesystem or conflicting states are reported with manual steps instead of guessing. **Docker:** the image volume moved from `/app/.tapflow-data` to `/app/.tapflow/data` — remount your data volume at the new path.

### Changed

- `tapflow flow run` now writes failure screenshots to `.tapflow/artifacts/` by default (was `.tapflow-data/artifacts/`), matching the `--artifacts` help text.

### Fixed

- relay: an `.apk` whose metadata can't be read is no longer merged into an unrelated app or false-promoted to platform `both`; without `app_id` it is isolated under its own entry. `tapflow doctor` and the relay now share the same `aapt` search paths (`ANDROID_SDK_ROOT` and the Linux SDK path included), so a green doctor no longer masks an upload failure.

## [0.14.0] - 2026-07-09

### Added

- Automated QA axis. `query_ui_tree` (MCP) and `GET /api/v1/sessions/:sessionId/ui-tree` return a unified element schema (`role`/`label`/`identifier`/`frame`/`enabled`) with frames normalized 0–1, so a frame center feeds straight into `tap`. iOS reads the tree via a resident XCUITest runner inside the simulator — window-agnostic (no Simulator.app window, no WebDriverAgent); Android via `uiautomator dump` with a device-side timeout (#133).
- `@tapflowio/flow-runner` (new package) and `tapflow flow run` replay YAML flows with zero LLM calls: a 10-step vocabulary, identifier/label selector resolution, condition-based waits, JUnit reports, failure screenshots, and a CI exit-code contract (0 pass / 1 flow failed / 2 env error).
- `run_flow` (MCP) — an agent authors a flow once, then replays it deterministically over the existing session.
- relay `app:clear-state` — reset app data (Android `pm clear`, iOS data-container wipe).
- `@tapflowio/mcp-server` and `@tapflowio/flow-runner` graduate from the `experimental` dist-tag to the standard npm channel, versioned with the repo-wide fixed group.

### Changed

- Text entry waits for an `input:type-done` ack so a following key press stays correctly ordered. **A self-hosted agent older than v0.14.0 does not send this ack — update the agent and relay together, or text steps will time out.**

### Fixed

- mcp: `type_text`, cross-platform hardware buttons, and input payloads aligned with the agent protocol (#376, #377).

## [0.13.0] - 2026-07-05

### Added

- relay: outbound webhooks for build review-status changes. The relay POSTs to registered URLs when a build's review status transitions to `Done` or `Rejected`, so review outcomes can flow into Slack or the next CI step. Register at runtime via `POST /api/v1/webhooks` (`builds:write` scope) or declare endpoints in `tapflow.config.json` (`webhooks`, with signing secrets read from env vars). Deliveries carry metadata only — never app binaries — and are HMAC-SHA256 signed (`X-Tapflow-Signature`) when a secret is set. Registration blocks loopback and cloud-metadata addresses (#367).

## [0.12.0] - 2026-07-03

### Added

- relay: accept EAS `eas build` iOS simulator artifacts (`.tar.gz` / `.tgz`) as a first-class build upload, alongside `.app.zip` (iOS) and `.apk` (Android). The archive is stored as-is and extracted with `tar` at install time — no re-zip — so the `.app`'s executable bits and symlinks are preserved. Uploads are validated before storage: path traversal (`..`/absolute), symbolic/hard links, corrupt gzip, and gzip bombs (`TAPFLOW_MAX_UNPACKED_BYTES`, default upload cap ×4) are rejected. Expo/EAS teams can now run `eas build → CI → tapflow` and upload the native `.tar.gz` directly, with no CI re-packaging step (#362).

## [0.11.1] - 2026-07-02

### Added

- relay: Docker support and a container image publish workflow, so the relay can be self-hosted as an image instead of only from source (#352).
- docs: add navigation links to the project changelog.

### Changed

- deps: bump the npm minor/patch dependency group (22 updates).

### Fixed

- ios: physical device-frame buttons are confined to the bezel — a tap inside the screen area is no longer hijacked as a button press on devices where a button sits near the edge (e.g. iPhone SE). HID buttons also support press-and-hold via an optional `phase: 'down' | 'up'` on `input:button`; existing single-press clients are unaffected.
- dashboard: use the `TimerOff` icon for the cancel-deletion action.

### Security

- Patch js-yaml to 3.15.0 to address CVE-2026-53550.

## [0.11.0] - 2026-06-29

### Added

- audio: simulator/emulator audio output is streamed to the browser, **on by default** on both iOS and Android (opt out with `TAPFLOW_AUDIO=off`). iOS taps the whole simulator process tree via Core Audio process taps (macOS 14.2+) — app audio, WebKit `WebContent`, and system sounds; Android captures over the emulator's gRPC stream. The agent Mac stays muted so audio goes only to the browser — on Android via a shared mute-only process tap (`@tapflowio/audiotap-helper`, macOS 14.2+; below that, use the Mac's volume). The simulator/emulator's own volume is reflected. (#339, #341)
- docs: add self-hosted relay backup guidance for `.tapflow-data/`, Litestream replication, restore order, and non-database artifacts.

### Changed

- build: migrate the monorepo to TypeScript project references and point each package's `exports.types` at the published `dist/*.d.ts` (was `src/`, which isn't in the npm tarball) so consumers resolve types correctly. typecheck/build run via `tsc -b`. Also extracts the shared macOS process-tap helper into `@tapflowio/audiotap-helper`. (#345)

### Fixed

- android: concurrent emulators now each use their own gRPC port (discovered from the running emulator's `.ini`) instead of a fixed `8554`, which collided and made every session show the first emulator's screen.
- cli: `tapflow setup android` now treats a missing emulator binary or Android system image as a partial SDK and repairs it instead of reporting the SDK as ready.
- cli: `tapflow doctor` now checks whether the default relay port 4000 is already in use and prints the `lsof -ti:4000 | xargs kill` recovery command before `tapflow start` hits `EADDRINUSE`.
- cli: `tapflow setup android` now reminds users to open a new shell when the Android SDK rc block already exists but `adb` is still missing from the live `PATH`; `tapflow doctor` now points to the shell-refresh step instead of looping back to setup.

## [0.10.0] - 2026-06-23

### Added

- builds: deletion is now an explicit, manual action decoupled from review status (#258). Marking a build **Done** no longer schedules it for deletion — `status_label` stays a pure review state and purge keys off a new `delete_after` timestamp instead of `completed_at`. Schedule or cancel via `POST`/`DELETE /api/v1/builds/:id/schedule-deletion`; build payloads now include `delete_after`. Migration 012 grandfathers builds already on the old clock (`delete_after = completed_at + TTL`) so upgrades keep reclaiming disk. The App Center shows a deletion-countdown badge separate from the status column with explicit schedule/cancel controls.
- relay: WebSocket heartbeat (ping/pong, 30s) terminates sockets that miss a pong window, so dead agent/browser/stream connections (Wi-Fi loss, sleep, cable pull) are detected promptly instead of lingering until the TCP timeout — evicting stale sessions and clearing the duplicate "Stale" card.
- ios: `capture-wait` diagnostic metric under `TAPFLOW_STREAM_METRICS=1` — the polling gap between an IOSurface change and when the frame is encoded, emitted per 150-sample window. Capture behavior is unchanged.

### Changed

- cli: `tapflow setup` reports per-step state (found / created / repaired) instead of a binary result, so you can see which prerequisites were already in place versus newly provisioned. Android SDK env registration that was already present is reported as "repaired" rather than "found".
- relay: build-upload validation errors are returned in English, matching the rest of the API (previously the `.app.zip` format, missing-`.app`-directory, and device-only-slice messages were Korean only).

## [0.9.2] - 2026-06-20

### Changed

- cli: unify the stream-quality tier label to "Smooth".

### Fixed

- cli: `tapflow start` now wires TLS like `relay start`, so the all-in-one path can serve HTTPS/WSS for secure-context streaming (Smooth/WebCodecs) to LAN teammates — previously only `relay start` did. The co-located agent trusts the localhost `wss://` cert only (it never leaves the machine); external relays keep full verification.
- cli: include `--token` in the agent connect hint for remote relays.
- agent: prevent display sleep by default (`caffeinate -di`) so the host Mac keeps streaming during a session.
- relay/agents: dedup agent re-register by machine id, removing duplicate "Stale" cards.
- relay: reject in-flight screenshots when an agent is evicted on re-register.
- ios: 16-align downscaled encode dimensions to remove the WASM (tinyh264) green edge on the no-downscale tier.

### Security

- Bump nodemailer to 9.0.1 — the message-level `raw` option bypassed `disableFileAccess`/`disableUrlAccess`, enabling arbitrary file read and full-response SSRF (GHSA-p6gq-j5cr-w38f). relay uses a plain SMTP send path, so real-world exposure was nil.
- Bump undici to 7.28.0 (TLS certificate validation bypass via SOCKS5 ProxyAgent, GHSA-vmh5-mc38-953g) and override dompurify to 3.4.11 (`ALLOWED_ATTR` pollution via `setConfig()`, GHSA-cmwh-pvxp-8882) — both dev/build-only transitive dependencies. Remove an orphaned dashboard lockfile the security graph scanned as a duplicate manifest.

## [0.9.1] - 2026-06-18

### Changed

- relay: every secret can now live in `.tapflow-data/.env`, not just DNS/ACME tokens. The relay loads `.env` before reading its config, so `JWT_SECRET`, the SMTP password, and the tunnel token are picked up from there too. Precedence is shell env > `.env` > config file (a shell variable still overrides the file); `TAPFLOW_DATA_DIR` is the exception since it determines where `.env` lives.

## [0.9.0] - 2026-06-17

### Added

- LAN HTTPS: the relay terminates TLS in-process with automatic certificates — Let's Encrypt via DNS-01 (Cloudflare / Vercel) or bring-your-own — backed by a disk certificate store with automatic renewal. It auto-publishes the detected LAN IP to the configured domain's A record and self-heals it so the HTTPS hostname keeps resolving on the local network. `tapflow init` gains a guided HTTPS setup step; DNS/ACME credentials load from a gitignored `.env` file namespaced under `TAPFLOW_`. This enables WebCodecs-based low-latency streaming, which requires a secure context. Requires Node >= 20.12.0.
- dashboard: a performance-mode indicator in the session info strip shows the active decode path, with a Standard-mode upgrade notice.
- relay: upload size limits are configurable via `TAPFLOW_MAX_BUILD_BYTES` / `TAPFLOW_MAX_COMMENT_BYTES`.

### Changed

- relay: serves brotli-precompressed static assets with immutable caching for faster dashboard loads.
- dashboard: route-level code splitting (`React.lazy`) and a lighter chart stack (visx, replacing recharts) shrink the initial bundle; variable fonts are trimmed to woff2 + latin subsets.
- relay: hardened for public exposure — CORS is restricted to the configured origins instead of `*`, cookie-authenticated state-changing requests need a same-origin / allowlisted origin (lightweight CSRF guard; PAT requests exempt), and invite links are built from the configured base URL instead of the request `Host` header.

### Fixed

- relay: handler exceptions are logged (method, path, stack) instead of silently swallowed, so 5xx failures are diagnosable. Response bodies still return a generic message and PATs are masked.
- relay: robust `Accept-Encoding` negotiation for static assets.

### Security

- Bump esbuild, hono, and other transitive dependencies to clear open Dependabot advisories. Add `.github/dependabot.yml` for weekly grouped updates, excluding semver-major (reviewed manually).

## [0.8.2] - 2026-06-13

### Changed

- relay: a per-install JWT secret is now generated and persisted automatically when `JWT_SECRET` is unset, replacing the shared development default. No action is needed for a single relay; set `JWT_SECRET` only to share one key across multiple instances.
- relay: login attempts are rate-limited with exponential backoff (per IP + account).
- relay: first-time bootstrap (`auth/init`) is restricted to localhost. On headless servers, run `tapflow admin init` on the relay host.

### Added

- relay: `TAPFLOW_TRUSTED_PROXIES` — when the relay runs behind a same-host reverse proxy, set this so it resolves the real client IP from `X-Forwarded-For` instead of treating every proxied client as localhost. Configure the proxy to forward `X-Forwarded-For`.

## [0.8.1] - 2026-06-12

### Changed

- relay: agents connecting from another machine now authenticate with a token. A relay only accepts a remote agent that presents a PAT with the new `agent` scope (create one in Settings → Tokens; pass it via `tapflow agent start --token` or `TAPFLOW_AGENT_TOKEN`). Agents on the same machine as the relay (`localhost`, e.g. `tapflow start`) stay unauthenticated. See [Remote relay authentication](https://www.tapflow.dev/operate/agents#remote-relay-authentication).
- ios: `tapflow agent start --device` is a relay-exposure filter (which simulators are offered), not a boot target. `connect` no longer pre-boots a simulator — booting stays on-demand via the dashboard.

### Fixed

- relay: restore remote agent connections (#271). A prior security fix closed every non-loopback WebSocket without a credential, so no remote agent could register and the agent hung at "Connecting ios agent…". Remote agents connect again, authenticated; the agent also fails fast with a clear reason instead of hanging on a rejected or malformed handshake.
- relay: bind dual-stack (IPv4 + IPv6) so an agent on another Mac connecting over `ws://<ipv4>:4000` no longer times out (#269).
- ios: auto-recover a simulator whose data directory vanished from disk (an Xcode/macOS update can prune it) — the agent erases and retries the boot once instead of failing.

## [0.8.0] - 2026-06-11

### Added

- cli: `tapflow setup [platform]` — guided, one-pass environment setup. Auto-detects platforms when run without an argument. iOS opens the App Store for Xcode, activates it (license / first-launch), and downloads a simulator runtime. Android installs a JDK and builds a self-contained SDK at `~/Library/Android/sdk` (command-line tools, platform-tools, emulator, system image — no Android Studio GUI), then creates a set of AVDs across form factors. Booting stays on-demand via the relay.
- cli: `tapflow doctor [platform]` — checks a single platform or all. iOS shows Xcode / simctl / Simulator; Android shows SDK / adb / AVD (symmetric). `--json` emits machine-readable output; a device/AVD only needs to exist, not be running.

### Changed

- cli: `doctor` reports a missing prerequisite as a failure consistently across iOS and Android, and no longer triggers the macOS Command Line Tools install popup on a machine without Xcode.

## [0.7.0] - 2026-06-08

### Added

- android: emulators now capture over gRPC and encode H.264 on the Mac host (VideoToolbox). The gRPC backend is the default for emulators (auto-detected, 30fps cap), with automatic scrcpy fallback; real devices continue to use scrcpy.
- streaming: unified per-session downscale. Resolution is chosen from the viewer's connection context — native on a secure context, 1280px on LAN-HTTP, 1000px external — and is tunable via `TAPFLOW_MAX_SIZE` and the per-platform / `_LAN` / `_EXTERNAL` overrides.
- relay: request an IDR keyframe when a browser (re)joins a booted device, so a late joiner paints immediately.

### Changed

- dashboard: iOS/Android decoding and perf telemetry are unified behind a single `useDecoderStream` hook (hardware WebCodecs on a secure context, WASM fallback otherwise).
- ios-agent: static-frame skip — unchanged H.264 frames are no longer re-sent.

### Fixed

- ios: tear-free framebuffer snapshots via a seed-stable copy, and keyframe-aware backpressure on the agent→relay stream.
- android: keyframe-aware backpressure on the agent→relay stream, and 16-aligned encode sizing to avoid macroblock padding on the WASM decoder.

## [0.6.1] - 2026-06-06

### Fixed

- android: fix a crash when the scrcpy video stream is cancelled. The v0.6.0 socket-close cleanup could call `close()`/`error()` on an already-closed stream controller, throwing inside the socket event handler.

## [0.6.0] - 2026-06-06

### Added

- android: opt-in stream throughput metrics (`TAPFLOW_STREAM_METRICS=1`) logging fps / KB·s / drop every 5s, matching the iOS agent.
- agents: hold a macOS power assertion (`caffeinate -i`) while connected so an unattended/idle Mac doesn't throttle the simulator/emulator. macOS-only; no-op elsewhere.

### Changed

- android: H.264 frames now carry the codec/keyframe flags in the stream envelope, so the relay's keyframe-aware backpressure drops to the next keyframe under LAN congestion instead of forwarding P-frames that tear. (scrcpy `send_frame_meta=true`; the public `stream()` contract is unchanged.)
- android: on-demand IDR recovery — `stream:request-idr` now resets the scrcpy encoder (RESET_VIDEO), resyncing fast instead of waiting for the periodic IDR (parity with iOS).

### Fixed

- android: the scrcpy stream now terminates on socket close, so the agent's pump and its timers no longer leak after a device shuts down.

## [0.5.1] - 2026-06-06

### Fixed

- android: screen rotation on Android 15+ (API 35+). `AdbWrapper.setRotation` now uses `wm user-rotation lock` instead of the legacy `settings put system user_rotation`, which newer Android silently ignores (only a rotation suggestion appears). The bundled scrcpy server is upgraded 3.1 → 3.3, fixing the locked capture-orientation direction (scrcpy #6010) that left the stream sideways after rotation. Verified on API 34 and API 36 emulators.

## [0.5.0] - 2026-06-04

### Added

- H.264 streaming pipeline: iOS streams H.264 by default via a VideoToolbox encoder, cutting bandwidth ~10× vs JPEG (~16–27 KB/frame vs ~235 KB) for noticeably lower latency. Android streaming moves to a runtime decoder layer.
- Automatic codec negotiation: the browser advertises its decode capability (`acceptH264`) at boot; the agent picks H.264 only when the client can decode it, otherwise falls back to JPEG — no black screens on older browsers. Opt out with `TAPFLOW_IOS_CODEC=jpeg`.
- Tiered browser decoders: HTTPS → WebCodecs, plain-HTTP LAN → WASM (tinyh264), both WebGL2-rendered.
- cli: `tapflow start` prints the public tunnel URL banner (Tailscale MagicDNS host / tailnet IP auto-detected); a missing rathole token now falls back to local-only instead of exiting.
- dashboard: 404 error page and rectangular auth submit button.

### Changed

- envelope: codec/keyframe marker added to the frame header (byte5 flags). Backward compatible — older clients read frames as JPEG and the relay forwards payloads untouched; agents without `acceptH264` (version skew) default to JPEG.
- ios-agent: lower the default JPEG stream quality `0.95` → `0.8`, cutting iOS frame bandwidth ~40% on idle/simple screens to reduce relay→browser frame drops on LAN. Tune with the `TAPFLOW_JPEG_QUALITY` env var (`0`–`1`).

### Fixed

- android: landscape rotation and recording via a locked stream + local intent.

## [0.4.1] - 2026-06-01

### Security

- relay: fix path traversal in `/uploads/` — `serveUpload` now validates that the resolved file path stays within `uploadsDir`; requests that escape the directory return 403.
- relay: `/uploads/` route now requires view authentication — unauthenticated requests return 401 before file serving.
- relay: WebSocket connections from non-localhost clients without a valid JWT cookie or PAT are rejected with close code 1008.
- relay: WebSocket role gating — browser-role sockets that send agent-only messages (`agent:register`, `agent:resources`, etc.) are disconnected immediately.

## [0.4.0] - 2026-06-01

### Breaking Changes

- `tapflow init` no longer creates an admin account. It now scaffolds `tapflow.config.json`.
  - **Before:** `tapflow start` (auto-created config) → `tapflow init` (admin creation via CLI)
  - **After:** `tapflow init` (scaffold config) → `tapflow start` → open `/setup` in browser (admin creation)
  - **Migrate:** use the `/setup` page on first launch, or `tapflow admin init` in headless environments.
- `tapflow start` and `tapflow relay start` no longer create `tapflow.config.json` as a side effect. Run `tapflow init` explicitly, or skip it to use built-in defaults (port 4000, `.tapflow-data/`).

### Added

- `tapflow init` — scaffold `tapflow.config.json` interactively; `--tunnel tailscale|rathole` for non-interactive mode; `--force` to overwrite.
- `tapflow init` auto-updates `.gitignore` — creates the file if absent, appends `.tapflow-data/` if not already present.
- `tapflow admin init` — create the first admin account via CLI (headless / CI fallback).
- Dashboard `/setup` page — web-based first admin account creation; auto-redirected from `/login` when no accounts exist.
- `GET /api/v1/auth/status` — public endpoint returning `{ initialized: boolean }`.
- Tailscale tunnel provider (`tunnel.provider: "tailscale"`) — E2E encrypted, no VPS required.

### Removed

- Automatic `tapflow.config.json` creation as a side effect of `tapflow start` / `tapflow relay start`.

[Unreleased]: https://github.com/jo-duchan/tapflow/compare/v0.33.0...HEAD
[0.33.0]: https://github.com/jo-duchan/tapflow/compare/v0.32.0...v0.33.0
[0.32.0]: https://github.com/jo-duchan/tapflow/compare/v0.31.0...v0.32.0
[0.31.0]: https://github.com/jo-duchan/tapflow/compare/v0.30.0...v0.31.0
[0.30.0]: https://github.com/jo-duchan/tapflow/compare/v0.29.0...v0.30.0
[0.29.0]: https://github.com/jo-duchan/tapflow/compare/v0.28.1...v0.29.0
[0.28.1]: https://github.com/jo-duchan/tapflow/compare/v0.28.0...v0.28.1
[0.28.0]: https://github.com/jo-duchan/tapflow/compare/v0.27.1...v0.28.0
[0.27.1]: https://github.com/jo-duchan/tapflow/compare/v0.27.0...v0.27.1
[0.27.0]: https://github.com/jo-duchan/tapflow/compare/v0.26.1...v0.27.0
[0.26.1]: https://github.com/jo-duchan/tapflow/compare/v0.26.0...v0.26.1
[0.26.0]: https://github.com/jo-duchan/tapflow/compare/v0.25.0...v0.26.0
[0.25.0]: https://github.com/jo-duchan/tapflow/compare/v0.24.0...v0.25.0
[0.24.0]: https://github.com/jo-duchan/tapflow/compare/v0.23.0...v0.24.0
[0.23.0]: https://github.com/jo-duchan/tapflow/compare/v0.22.0...v0.23.0
[0.22.0]: https://github.com/jo-duchan/tapflow/compare/v0.21.0...v0.22.0
[0.21.0]: https://github.com/jo-duchan/tapflow/compare/v0.20.1...v0.21.0
[0.20.1]: https://github.com/jo-duchan/tapflow/compare/v0.20.0...v0.20.1
[0.20.0]: https://github.com/jo-duchan/tapflow/compare/v0.19.0...v0.20.0
[0.19.0]: https://github.com/jo-duchan/tapflow/compare/v0.18.0...v0.19.0
[0.18.0]: https://github.com/jo-duchan/tapflow/compare/v0.17.0...v0.18.0
[0.17.0]: https://github.com/jo-duchan/tapflow/compare/v0.16.0...v0.17.0
[0.16.0]: https://github.com/jo-duchan/tapflow/compare/v0.15.0...v0.16.0
[0.15.0]: https://github.com/jo-duchan/tapflow/compare/v0.14.0...v0.15.0
[0.14.0]: https://github.com/jo-duchan/tapflow/compare/v0.13.0...v0.14.0
[0.13.0]: https://github.com/jo-duchan/tapflow/compare/v0.12.0...v0.13.0
[0.12.0]: https://github.com/jo-duchan/tapflow/compare/v0.11.1...v0.12.0
[0.11.1]: https://github.com/jo-duchan/tapflow/compare/v0.11.0...v0.11.1
[0.11.0]: https://github.com/jo-duchan/tapflow/compare/v0.10.0...v0.11.0
[0.10.0]: https://github.com/jo-duchan/tapflow/compare/v0.9.2...v0.10.0
[0.9.2]: https://github.com/jo-duchan/tapflow/compare/v0.9.1...v0.9.2
[0.9.1]: https://github.com/jo-duchan/tapflow/compare/v0.9.0...v0.9.1
[0.9.0]: https://github.com/jo-duchan/tapflow/compare/v0.8.2...v0.9.0
[0.8.2]: https://github.com/jo-duchan/tapflow/compare/v0.8.1...v0.8.2
[0.8.1]: https://github.com/jo-duchan/tapflow/compare/v0.8.0...v0.8.1
[0.8.0]: https://github.com/jo-duchan/tapflow/compare/v0.7.0...v0.8.0
[0.7.0]: https://github.com/jo-duchan/tapflow/compare/v0.6.1...v0.7.0
[0.6.1]: https://github.com/jo-duchan/tapflow/compare/v0.6.0...v0.6.1
[0.6.0]: https://github.com/jo-duchan/tapflow/compare/v0.5.1...v0.6.0
[0.5.1]: https://github.com/jo-duchan/tapflow/compare/v0.5.0...v0.5.1
[0.5.0]: https://github.com/jo-duchan/tapflow/compare/v0.4.1...v0.5.0
[0.4.1]: https://github.com/jo-duchan/tapflow/compare/v0.4.0...v0.4.1
[0.4.0]: https://github.com/jo-duchan/tapflow/compare/v0.3.1...v0.4.0
