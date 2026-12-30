# tapflow

## 0.39.1

### Patch Changes

- bc7f0cc: `npm install -g tapflow` works on Linux and Windows. npm refused it with `EBADPLATFORM`, because the iOS agent that comes with it was marked as macOS only. The GitHub Action failed the same way on a Linux or Windows runner. The iOS agent still runs only on a Mac.
- 51b5fee: `tapflow setup ios` on Linux or Windows says that iOS testing requires macOS. It offered to install Homebrew and to open the App Store.
- Updated dependencies [bc7f0cc]
  - @tapflowio/ios-agent@0.39.1
  - @tapflowio/agent-core@0.39.1
  - @tapflowio/android-agent@0.39.1
  - @tapflowio/relay@0.39.1
  - @tapflowio/flow-runner@0.39.1

## 0.39.0

### Minor Changes

- 1ee3bf7: `tapflow build upload` uploads a build to the relay and prints its ID, and `tapflow build latest` prints the ID of the newest build that matches `--platform`, `--app`, `--label` and `--status`. `tapflow flow run --result <path>` writes the exit code, the run ID and the flow counts as JSON. An unknown option or a missing value on `tapflow flow` exits with `2` instead of `1`.
- b84aee7: A failed flow step says how busy the machine running the device was: its CPU use, how many times the step read the screen and the slowest read. `tapflow flow run`, the Flow Runs page and the MCP results show it, and it never changes a flow's result.
- 96c1e88: `tapflow flow run --retries <n>` runs a flow that failed on the app again, up to 3 times, and reports one that then passes as flaky; `--fail-on-flaky` exits 1 for it. The JUnit report, run records, a run's page and `get_run` say which flows were flaky. `tapflow migrate --ignore-running-devices net-filter` no longer reads the subcommand as the option's value.
- 2a8ece1: A flow can take the device offline and bring it back with `setNetwork: offline | online`. The network is put back when the flow ends, passed or failed, and a cancelled run asks for it too. iOS needs the network extension on the Mac that runs the device.
- d39f170: `launchApp: { restart: true }` stops a running app and starts it again, keeping its data. `tapflow flow import --from maestro` writes it for a Maestro `launchApp` without `stopApp: false`, and puts a `clearState` at the start of a fully converted flow that opens the app first, unless the source clears the data itself or its first `launchApp` says `clearState: false` or `stopApp: false`.
- 5f0ea47: `tapflow flow run --summary <path>` adds a Markdown table of the results to a file, and `--dashboard-url <url>` links the run's page in CI too, in the log, the summary and the `runUrl` of `--result`. In CI, a refused token or a failed connection no longer prints the relay's host. Signing in to the dashboard from a link opens the page the link was to.

### Patch Changes

- cfbbcb5: Android: a network switch waits up to 5 seconds for the device's network to go or come back before it is answered, and airplane mode left on is turned off before the device is reported ready.
- 5f14d0a: Flow Runs counts the flows that passed only on a retry, and a run's page lists every attempt of a flow that was run again. A failed flow's steps show their time beside their name. `tapflow flow run --retries` does not warn about how a flow starts when only device steps such as `setNetwork`, or another app's `clearState`, come before its `clearState`.
- 70f9703: A failed screenshot, UI tree, tap-position or focused-field read judges the session by one rule. When the relay's connection closes during `run_flow`, the step ends at once as an environment failure that says to call `connect_device` again, even when the screen can still be read, instead of waiting out its timeout and reporting that no element matched. Boot advice left over from a session the client has left is no longer given.

  `connect_device` no longer fails on a session whose agent restarted or went away, saying the client no longer holds it.

  `tapflow flow run` ends a step at once when the relay's connection closes, as an environment failure (exit code `2`). It used to wait out the step's timeout and could end as a failure of the app (exit code `1`).

- Updated dependencies [4ad13ba]
- Updated dependencies [a7bb8f5]
- Updated dependencies [cfbbcb5]
- Updated dependencies [d2fad91]
- Updated dependencies [b84aee7]
- Updated dependencies [96c1e88]
- Updated dependencies [5f14d0a]
- Updated dependencies [2a8ece1]
- Updated dependencies [d39f170]
- Updated dependencies [70f9703]
- Updated dependencies [7417cf4]
- Updated dependencies [932c6c6]
- Updated dependencies [f6b90c0]
- Updated dependencies [c5890b4]
- Updated dependencies [5f0ea47]
- Updated dependencies [0ee5e95]
  - @tapflowio/agent-core@0.39.0
  - @tapflowio/ios-agent@0.39.0
  - @tapflowio/android-agent@0.39.0
  - @tapflowio/flow-runner@0.39.0
  - @tapflowio/relay@0.39.0

## 0.38.1

### Patch Changes

- c5156d2: The agents' helper programs are executable as installed, so iOS simulators and device audio work after an install that blocks install scripts. No tapflow package runs a script at install any more.
- a006020: The relay carries its database module, so it starts after an install with npm 12 or pnpm 10, which block install scripts. Node.js 22.14 or later is now required.
- Updated dependencies [c5156d2]
- Updated dependencies [a006020]
  - @tapflowio/ios-agent@0.38.1
  - @tapflowio/android-agent@0.38.1
  - @tapflowio/relay@0.38.1
  - @tapflowio/agent-core@0.38.1
  - @tapflowio/flow-runner@0.38.1

## 0.38.0

### Minor Changes

- 5956865: On Android, `turnOn` and `turnOff` find an unnamed switch or checkbox by the title of its row, as in the Settings app and a Compose `toggleable` row. The UI tree gives such a control `rowLabel`. A `tapOn` by the same name still finds the title alone. A step on an unnamed Compose row, selected by `role` and `index`, no longer fails with `was not where the screen was read`.
- 04a8ecf: Flows can check that a switch or checkbox is on or off without pressing it: `assertVisible: { id: wifi, checked: false }`. `tapflow flow import` converts Maestro's `checked` on a visibility check.
- cb17f53: Flows can turn a switch or checkbox on or off with `turnOn` and `turnOff`: pressed only when it is not in that state yet, and failed when it does not change. The UI tree now gives a switch or checkbox that is off `checked: false`, which it used to leave out; an element without `checked` has no known state.
- 9f29938: `turnOn` and `turnOff` take an `expect` for what else the press changes. It is not checked when the switch was already in that state, since nothing was pressed.

### Patch Changes

- b48bbea: The section `tapflow init` writes into `AGENTS.md` says the docs follow the latest release, not the latest source. Run `tapflow init` again to refresh it; your configuration is kept.
- 0111de7: The banner `tapflow` prints with no command says what it is for now: self-hosted iOS and Android app testing for the whole team, instead of simulator streaming for QA teams.
- 98750ec: `tapflow setup android` works on Linux (x64 only) like it does on Windows: it finds or installs a JDK, installs the Android SDK in `ANDROID_HOME`, `ANDROID_SDK_ROOT` or `~/Android/Sdk`, creates the AVDs, and reports whether KVM hardware acceleration is available. On arm64 it stops unless an emulator is already installed, since Google's Android SDK does not ship an emulator package for Linux arm64. Plain `tapflow setup` offers Android on Linux when `adb` is missing, and the Android agent's "not found" error suggests the Linux SDK path. Linux is community-supported; starting and streaming an Android emulator on Linux has not been verified yet.
- dee357f: When the CLI or the MCP server cannot connect to a relay on another computer from a Mac (`EHOSTUNREACH`), the error now also names the macOS setting that can cause it: System Settings > Privacy & Security > Local Network.
- Updated dependencies [ec2cb8a]
- Updated dependencies [5956865]
- Updated dependencies [811cb03]
- Updated dependencies [04a8ecf]
- Updated dependencies [ba292fb]
- Updated dependencies [539b62c]
- Updated dependencies [6fb8d17]
- Updated dependencies [ec90ccd]
- Updated dependencies [cb17f53]
- Updated dependencies [f96b32f]
- Updated dependencies [fba8923]
- Updated dependencies [91ee147]
- Updated dependencies [5b5e55d]
- Updated dependencies [98750ec]
- Updated dependencies [dee357f]
- Updated dependencies [a042024]
- Updated dependencies [ff91aac]
- Updated dependencies [623058e]
- Updated dependencies [bfe340f]
- Updated dependencies [09a22cb]
- Updated dependencies [be79033]
- Updated dependencies [9f29938]
- Updated dependencies [4e73104]
  - @tapflowio/android-agent@0.38.0
  - @tapflowio/flow-runner@0.38.0
  - @tapflowio/relay@0.38.0
  - @tapflowio/ios-agent@0.38.0
  - @tapflowio/agent-core@0.38.0

## 0.37.0

### Patch Changes

- 0b4850e: `flow import --agent` run again after a unit stopped only for a secret or the device replays the staged flows it left, without running the agent again, so the secret's name the run printed is the one the next run reads. A gate failure, a timeout, a changed source or build, or `--overwrite` still runs the agent.
- 44bae00: The MCP guide tells an agent to add a check a capture cannot record (`assertField`, `assertNotVisible`, an `assertVisible` with a timeout after a slow step) with `run_flow` while capturing, where `capture_flow` records and replays it, rather than by editing the saved YAML. The migration guide names a password's secret after the source test's environment variable. `connect_device`'s reset failure on a shut-down device and `flow import --agent`'s request say to boot it with `boot_device`, and the needs-secret line says `flow import` takes no `--secret` and what running again does: with the same source and `--build`, a flow that lacked only a secret is replayed as the agent left it, without the agent, unless `--overwrite` is given or another flow from the same file did not pass.
- c457f0e: AI Agent QA and Automation QA are stable: the MCP server, the flow format, `tapflow flow run` and Flow Runs no longer carry an Experimental label, so a tool, an argument, a flow key or what a field means no longer changes in a minor release. The `tapflow` package description now covers manual, AI agent and CI testing.
- Updated dependencies [2d9725b]
- Updated dependencies [c1c5428]
- Updated dependencies [8f25ce5]
- Updated dependencies [876a989]
- Updated dependencies [8f54ad1]
- Updated dependencies [130e3ec]
- Updated dependencies [26945e5]
- Updated dependencies [08742ac]
- Updated dependencies [2fbf6d0]
- Updated dependencies [8bee11e]
- Updated dependencies [46f48d5]
- Updated dependencies [66b9493]
- Updated dependencies [d8af1a4]
- Updated dependencies [0c88806]
- Updated dependencies [bfe923d]
- Updated dependencies [c457f0e]
  - @tapflowio/flow-runner@0.37.0
  - @tapflowio/relay@0.37.0
  - @tapflowio/ios-agent@0.37.0
  - @tapflowio/android-agent@0.37.0
  - @tapflowio/agent-core@0.37.0

## 0.36.0

### Minor Changes

- cdb02ef: A flow step `assertField: <value>` or `assertField: { value, exact, id, timeout }` checks what the focused field holds (#1486), polled until the timeout. `exact: false` checks a part of it, `id` the field's identifier. A failure says how what the field held differs from the value (empty, a prefix, other capitals, its length), never the value itself. A field that hides its text fails at once; a relay, agent or host that cannot read a field fails as the environment's.

  The relay answers `GET /api/v1/sessions/:sessionId/field` (`UiFieldRead` in protocol) to the session's holder only, with the field's identifier, placeholder, `secure` and value, never a secure field's value, and never logged. A person's session is answered to their browser's cookie only, never to their `view` PAT. A tool on the relay's own Mac, whose session is held as `anon`, is answered when the request is local and not a browser's (no cookie, Origin or `Sec-Fetch-Site`).

  `FlowDriver.readField` and `SessionDevice.readField` are optional; `RelayClient`, `SocketFlowDriver`, the MCP server's `run_flow` driver and the dashboard's Flow Capture channel implement them. `readFieldBody`, `predatesFieldRoute` and `FieldRead` are exported from both entries.

- d30e58f: `tapflow flow import --agent '<command>' --device <name> --build <id>` runs the given AI agent CLI once per Maestro flow with gaps, or per Appium, Espresso or XCUITest test file (`--from appium|espresso|xcuitest`, accepted only with `--agent`), and keeps a flow in `--out` only after tapflow's own `flow run` replays it with a reset and an install. Also `--agent-timeout`, `--limit` and `--yes`; a second run skips units already converted from an unchanged source. The summary lists the checks a converted test's flow does not carry over (`dropped` in the agent's result). Refused on Windows.

  `RelayClient.connect` takes an optional `handshakeTimeoutMs`, so a relay that accepts the connection and never completes the WebSocket upgrade fails the connect instead of holding it.

### Patch Changes

- c5a900d: `tapflow flow --help` no longer displays `(default: true)` on `--no-install`, `--no-record`, and `--no-reset`, and `tapflow logs --help` no longer duplicates `(default: 100)` on `--lines` (#1481). Runtime option defaults (`install: true`, `record: true`, `reset: true`, `lines: 100`) and `--no-*` parsing are unchanged.
- c5757d3: `tapflow flow import --from maestro` makes a flow file with no config section, or with one that names neither `appId` nor `url`, a gap, subflows included, since Maestro refuses to run such a file.
- 5934a75: Report the underlying address errors or error code when a WebSocket connection fails with Node's empty-message `AggregateError` (#1463). When no relay is listening on `ws://localhost:<port>`, Node's dual-stack lookup (`::1` and `127.0.0.1`) rejects with an `AggregateError` whose own `message` is empty, leaving `tapflow status`, `tapflow flow run`, `tapflow agent start`, and the MCP server printing a blank error after the colon. Adds a shared `formatError` helper in `@tapflowio/flow-runner` that extracts distinct sub-error details, `cause`, or `code` (falling back safely to `name` or a non-empty string) and uses it across the CLI, `RelayClient`, and MCP server connect paths.
- Updated dependencies [e0637f7]
- Updated dependencies [9a0f9d3]
- Updated dependencies [ecba2e8]
- Updated dependencies [cdb02ef]
- Updated dependencies [681ebe3]
- Updated dependencies [d30e58f]
- Updated dependencies [6b13df3]
- Updated dependencies [0af2a43]
- Updated dependencies [044eeed]
- Updated dependencies [fc5b595]
- Updated dependencies [c5757d3]
- Updated dependencies [dd68124]
- Updated dependencies [21bf39e]
- Updated dependencies [37f8606]
- Updated dependencies [6399ab6]
- Updated dependencies [19dd362]
- Updated dependencies [5934a75]
  - @tapflowio/android-agent@0.36.0
  - @tapflowio/flow-runner@0.36.0
  - @tapflowio/relay@0.36.0
  - @tapflowio/ios-agent@0.36.0
  - @tapflowio/agent-core@0.36.0

## 0.35.0

### Minor Changes

- b7f5f3c: A flow's `expect.appear` element with a `text` takes `ignoreNumbers: true`: the text matches with any numbers in place of its own, and the touch must show one such text, as it reads, on more elements than the screen before it did (#1148). Flow Capture's Edit sets it by clicking a number in a check's chip, so a check whose number differs between Match and Verify is kept instead of left out; a run's page offers the line with the key before the lines to remove. Refused on a `gone` check. A `tapflow` from 0.34.0 or earlier refuses a flow that uses it.
- 939abde: A step that failed on its `expect` carries `anchorFailure` (#1148): `not-shown` with every anchor still missing at the timeout, or `already` when the screen looked that way before the touch, and the step's whole `expect`. `tapflow flow run` sends it with the run record, the relay keeps it whole or not at all, and a run's page names each element and gives the lines to remove from the flow file, as Flow Capture writes them (`anchorsToYaml`). A step whose `expect` could not read the screen at all after the touch now fails as the environment's, instead of failing an `appear` as the app's or passing a `gone`.

### Patch Changes

- a478691: Allow the rathole tunnel client to run on Linux (x64 and arm64) relay hosts instead of hardcoding the macOS client binary, while preserving macOS x86_64/Rosetta 2 support and reporting a clear error on unsupported platforms or architectures (#1318).
- Updated dependencies [f7fdf51]
- Updated dependencies [f2dd932]
- Updated dependencies [d48ea4e]
- Updated dependencies [268f292]
- Updated dependencies [4d054fc]
- Updated dependencies [83095ef]
- Updated dependencies [e84794e]
- Updated dependencies [ab12c09]
- Updated dependencies [7e7326e]
- Updated dependencies [8e2531d]
- Updated dependencies [452dba2]
- Updated dependencies [7b9b377]
- Updated dependencies [b7f5f3c]
- Updated dependencies [8af457e]
- Updated dependencies [2085121]
- Updated dependencies [e0e7eff]
- Updated dependencies [2048d88]
- Updated dependencies [6327de8]
- Updated dependencies [ce729bf]
- Updated dependencies [41163f3]
- Updated dependencies [853ee4c]
- Updated dependencies [acf10db]
- Updated dependencies [fb018ac]
- Updated dependencies [2202964]
- Updated dependencies [dcfda22]
- Updated dependencies [4c4bccb]
- Updated dependencies [a6d177c]
- Updated dependencies [c063081]
- Updated dependencies [570cd1a]
- Updated dependencies [3896e3f]
- Updated dependencies [6e1e7e7]
- Updated dependencies [d3b39ac]
- Updated dependencies [3a6dbcf]
- Updated dependencies [2d826f4]
- Updated dependencies [b34cf1d]
- Updated dependencies [939abde]
- Updated dependencies [83740a2]
- Updated dependencies [45a3370]
- Updated dependencies [a5534c7]
- Updated dependencies [97aeb4c]
  - @tapflowio/android-agent@0.35.0
  - @tapflowio/ios-agent@0.35.0
  - @tapflowio/flow-runner@0.35.0
  - @tapflowio/relay@0.35.0
  - @tapflowio/agent-core@0.35.0

## 0.34.0

### Minor Changes

- fcdbba0: `tapflow flow import --from maestro` converts Maestro flows into tapflow flows (#1094). Every flow gets a report in `.tapflow/import/` that lists each converted step, each removed command and each gap, with its file, line and source text, in a format that names no source tool. A flow is written only when its report has no gap. `runFlow` subflows and fixed-count `repeat`s are inlined, `${NAME}` is filled from the flow's `env` or `--env`, and typed `${NAME}` becomes a secret. `@tapflowio/flow-runner` exports `convertMaestroFlow`, `isMaestroFlowFile`, `isEnvName`, the report types and `flowToYaml`.
- 1209272: `tapflow setup android` now works on Windows without Android Studio. It reuses a JDK 17+ or installs
  Temurin 21 (winget, or the checksummed zip from Adoptium), installs Google's command-line tools
  (checksummed against the repository manifest), adds only the SDK packages that are missing (retrying a dropped download up to three times), creates the
  same `tapflow-*` AVDs as on macOS, and reports what `emulator -accel-check` says. As on macOS, it asks
  before each download and install and runs only in an interactive terminal. It needs no administrator
  rights and changes no Windows features. The Android Emulator does not run on Windows on Arm, so on such a
  PC setup says so and downloads nothing.

### Patch Changes

- 321acd0: `tapflow admin init` prints the relay's own 403 message. Every 403 from `POST /api/v1/auth/init` read as an admin account already existing, so a relay refusing initialization from another host told the operator an admin existed when none did, and threw away the relay's own instruction. Only the relay's exact `Already initialized` answer keeps that banner; every other 403 prints what the relay said, a 403 without a JSON body (a proxy, say) reads `The relay refused initialization (HTTP 403).`, and the Docker hint points at `TAPFLOW_ADMIN_EMAIL` and `TAPFLOW_ADMIN_PASSWORD`, which the containerised relay reads to create the first admin — the Docker image ships only the relay, without the CLI, so the earlier advice to run the command inside the container could not be followed.
- 14a2bff: Backfills: #1197

  Depend on `ws` 8.23.0, which fixes a memory exhaustion by a peer that floods Ping frames and stops reading.

- 1258f85: Drop the matching-version reinstall suggestion when `/Applications/TapflowNetFilter.app` is gone while the network extension is still running, keeping only the extension removal steps (#1315).
- b573c00: `tapflow logs` and `tapflow admin init` reach a relay that serves HTTPS (a `tls` section in the config) from its own host: the default address is `https://localhost:<port>`. Over a loopback address (`localhost`, `127.0.0.1` or `[::1]`) the relay's certificate is not checked, as `tapflow status` already does; any other address keeps full certificate verification.
- 79ab74c: Resolve `local.dataDir` against `tapflow.config.json` using `fs.realpathSync.native` in `tapflow migrate data-dir` so equivalent spellings (`./.tapflow-data`, `.tapflow-data/`, absolute paths, and symlink aliases) are repointed to `.tapflow/data`, and warn if `TAPFLOW_DATA_DIR` still resolves to the moved directory.
- a83cd1f: The rathole server configuration uploaded with `tunnel.ssh` binds `0.0.0.0` (`[::]` for a bracketed IPv6 host, or a hostname whose first address is IPv6 where tapflow runs, since the rathole client connects to the first address only) on the port in `tunnel.serverAddr` instead of `serverAddr` itself, so the server starts on a VPS behind 1:1 NAT (AWS EC2, GCP) (#1325). The port is read from `host:port`, `a.b.c.d:port` or `[ipv6]:port`; a `serverAddr` without one fails before anything is uploaded to the VPS.
- ad8b4df: `tapflow flow run` asks the device for JPEG screenshots, which the Android agent now makes with macOS `sips`, so a large screen's screenshot stays under the relay's 5 MB limit. A flow whose screenshot was still not kept says why on the Flow Runs page; the relay records it as `screenshotNote`.
- b1f532e: A flow's video records each touch the runner sends, and the Flow Runs player draws them over the picture on the video's own clock.
- 879d34c: `tapflow status` connects to a relay that serves HTTPS. When `tapflow.config.json` has a `tls` block it now defaults to `wss://localhost:<port>` and accepts that relay's certificate on a loopback address, the way the agents already do (`isLocalhostWss`), so it lists agents on a TLS relay run on the relay host. A remote relay keeps full certificate verification.
- f6aa1c8: `tapflow status` marks a device as in use when the relay reports it busy, and names an AI client holding it. It read a field the relay never sends, so every device showed as idle.
- dfe66d3: Ctrl+C and SIGTERM wait for the tunnel to stop (5 s at most) before `tapflow start` and `tapflow relay start` exit, so the VPS-side rathole server is killed too; a second signal exits at once.
- b21f873: Windows hosts can find an Android SDK (#1100). `tapflow doctor`, `devices`, `reset` and `boot`, the
  Android agent's registration and SDK lookup, and the relay's `aapt` lookup now probe `adb.exe`, `emulator.exe`,
  `aapt.exe` and `sdkmanager.bat`, check `%LOCALAPPDATA%\Android\Sdk`, and search PATH without `which`. The agent's
  one-per-machine claim uses a named pipe on Windows.

  macOS and Linux behaviour is unchanged. Windows remains community-supported and is not verified by the maintainers.

  agent-core exports the shared helpers from `@tapflowio/agent-core/utils`: `hostExecutableName`, `findOnPath`
  and `androidSdkCandidates`.

- Updated dependencies [fe0dc39]
- Updated dependencies [870f43e]
- Updated dependencies [49b7ad8]
- Updated dependencies [1573f7c]
- Updated dependencies [6b18b4a]
- Updated dependencies [062b4ce]
- Updated dependencies [4c5a6d8]
- Updated dependencies [77ef20a]
- Updated dependencies [dca3f92]
- Updated dependencies [a86e16f]
- Updated dependencies
- Updated dependencies [14a2bff]
- Updated dependencies [5d611f4]
- Updated dependencies [beae76d]
- Updated dependencies [cd2a99f]
- Updated dependencies [64689a0]
- Updated dependencies [956bc93]
- Updated dependencies [dc06fad]
- Updated dependencies [af1c655]
- Updated dependencies [54fb477]
- Updated dependencies [a046185]
- Updated dependencies [31f10ca]
- Updated dependencies [cf26fe5]
- Updated dependencies [eb484d9]
- Updated dependencies [fb94022]
- Updated dependencies [4de1872]
- Updated dependencies [364de8a]
- Updated dependencies [4b7fe7e]
- Updated dependencies [d0e49ea]
- Updated dependencies [8e8202f]
- Updated dependencies [e37b583]
- Updated dependencies [9a514f4]
- Updated dependencies [6912cb1]
- Updated dependencies [4903ac1]
- Updated dependencies [6d8010b]
- Updated dependencies [8c99d56]
- Updated dependencies [db4d891]
- Updated dependencies [d683890]
- Updated dependencies [f5ff022]
- Updated dependencies [fcdbba0]
- Updated dependencies [0cf0505]
- Updated dependencies [02c27e2]
- Updated dependencies [e7ba642]
- Updated dependencies [b06df9c]
- Updated dependencies [7c2671d]
- Updated dependencies [50570cb]
- Updated dependencies [6e32a03]
- Updated dependencies [39b6a21]
- Updated dependencies [5ca72da]
- Updated dependencies [9b93708]
- Updated dependencies [f0b2e32]
- Updated dependencies [8af4de8]
- Updated dependencies [ff3fc41]
- Updated dependencies [7e31a23]
- Updated dependencies [7d2a7d0]
- Updated dependencies [ad8b4df]
- Updated dependencies [b1f532e]
- Updated dependencies [fbf8e04]
- Updated dependencies [043b1e4]
- Updated dependencies [e1a519f]
- Updated dependencies [0bc4a07]
- Updated dependencies [395443c]
- Updated dependencies [b21f873]
- Updated dependencies [b21f873]
  - @tapflowio/android-agent@0.34.0
  - @tapflowio/relay@0.34.0
  - @tapflowio/ios-agent@0.34.0
  - @tapflowio/agent-core@0.34.0
  - @tapflowio/flow-runner@0.34.0

## 0.33.0

### Minor Changes

- 61560fd: Flow Capture, second part (#1125). Flows gain `tapOn: [x, y]`, `longPressOn` with a point, and `inputText: { secret: NAME }`, typed from a value `tapflow flow run --secret NAME` reads from the environment and never logged. `@tapflowio/flow-runner/browser` adds the capture module the dashboard uses to turn a person's recorded steps into a flow, and `SessionChannel` gains `replayInputs` and `pasteText` for replaying them. `@tapflowio/protocol/capture` holds the record's types, and the relay keeps each gesture's last move when it thins a long record. A run missing a secret stops before a device is chosen (`run_flow` before its install), and Android's `inputText` no longer puts the typed text in an error.
- fcc3c9b: Flows can press hardware buttons (`pressButton`), hold an element (`longPressOn`) and pinch (`pinch`). A flow pressing a button the device lacks fails before its first step, as an environment failure. A button the platform never has (`back` on iOS) fails before a device is chosen when `--build` or `--parallel --platform` names the platform; one that depends on the device (`lock` on iOS) is checked against the device before the first step. `@tapflowio/protocol/buttons` holds which buttons each platform can press, read by both agents and by flow-runner. MCP `tap` takes `holdMs` for a long press. On Android's adb fallback a held touch is now a long press rather than a tap, and `flow run` ends a gesture in progress when it leaves a session.
- e741247: Flows can turn the device (`setOrientation: portrait|landscape`) and fold it (`setPosture: folded|unfolded`). Both wait until the device reports the new state; a step the device cannot do ends as an environment failure, and a `--parallel` worker keeps the device. android-agent takes down the "Swipe up to continue" lock screen a fold puts up, unless the device was locked before or has a secure lock. The UI tree response carries `interfaceTurn` on iOS, read from the app by the tree runner, and `@tapflowio/protocol/screen` turns a point from the app's interface onto the device's portrait screen, so flow steps on an iOS app drawn in landscape land where the tree says.
- bee37cc: A touch lands where the device says it reaches its element, and a flow checks what the touch brings (#1125). protocol: `ui:reach:request`/`ui:reach:response`, `ReachTarget`, `ReachResult`, `UIElement.checked`/`selected`, `fromFramePoint`. agent-core: the `reach` capability. ios-agent: the UI-tree runner's `/reach` (`isHittable` and the hit point), and switch and selection state in the tree. android-agent: the uidump jar's `reach` mode (window layer and drawing order), and `checked`/`selected`. relay: `POST /api/v1/sessions/:sessionId/reach`, run records keep a step's `reach`, `reachNote` and `effect`, and the dashboard's Verify and Flow Runs show unchecked touches and touches that changed nothing. flow-runner: `tapOn`, `longPressOn` and `pinch` press the reached point, `scroll { until }` stops only at a reachable center, steps take `expect` and flows `viewport` (a flow carrying either cannot be read by an older flow-runner), `observeEffects`, and Flow Capture's swipe and point rules use reach. mcp-server: `run_flow` presses the reached point. cli: `flow run` says which touches were not checked.

### Patch Changes

- Updated dependencies [77fccad]
- Updated dependencies [d5b62f1]
- Updated dependencies [88b037a]
- Updated dependencies [91c4443]
- Updated dependencies [9960307]
- Updated dependencies [d015a87]
- Updated dependencies [864f0dd]
- Updated dependencies [1161c17]
- Updated dependencies [3eff705]
- Updated dependencies [7f3b9f6]
- Updated dependencies [63c4d83]
- Updated dependencies [7c1e378]
- Updated dependencies [76a50f6]
- Updated dependencies [259a91f]
- Updated dependencies [9a0ac35]
- Updated dependencies [62aed39]
- Updated dependencies [0d0b9c5]
- Updated dependencies [4f315a8]
- Updated dependencies [d20f495]
- Updated dependencies [3b600c8]
- Updated dependencies [ee33923]
- Updated dependencies [9dc02e5]
- Updated dependencies [f4f59a5]
- Updated dependencies [41b8494]
- Updated dependencies [563aac1]
- Updated dependencies [44c6b4a]
- Updated dependencies [37e6c44]
- Updated dependencies [61560fd]
- Updated dependencies [ae37d23]
- Updated dependencies [6b8bb08]
- Updated dependencies [2d45442]
- Updated dependencies [5bb81f5]
- Updated dependencies [fcc3c9b]
- Updated dependencies [e741247]
- Updated dependencies [347f4c9]
- Updated dependencies [dca8ae8]
- Updated dependencies [e80f7e4]
- Updated dependencies [e1fb844]
- Updated dependencies [322ef3d]
- Updated dependencies [9a62f3f]
- Updated dependencies [ec351a7]
- Updated dependencies [19fd18e]
- Updated dependencies [1ebd418]
- Updated dependencies [843b720]
- Updated dependencies [e09397f]
- Updated dependencies [bee37cc]
- Updated dependencies [34d060d]
- Updated dependencies [dc61724]
- Updated dependencies [43cfda0]
- Updated dependencies [29e3627]
- Updated dependencies [87b4212]
- Updated dependencies [562a193]
- Updated dependencies [c3b3092]
- Updated dependencies [24a5629]
- Updated dependencies [a0cbc41]
  - @tapflowio/relay@0.33.0
  - @tapflowio/android-agent@0.33.0
  - @tapflowio/flow-runner@0.33.0
  - @tapflowio/ios-agent@0.33.0
  - @tapflowio/agent-core@0.33.0

## 0.32.0

### Patch Changes

- Updated dependencies [38f0dc5]
- Updated dependencies [355376b]
- Updated dependencies [9c12778]
- Updated dependencies [78a6545]
- Updated dependencies [ce25ceb]
- Updated dependencies [b8f7ddb]
- Updated dependencies [f967adf]
- Updated dependencies [66fa54f]
- Updated dependencies [6065c82]
  - @tapflowio/relay@0.32.0
  - @tapflowio/agent-core@0.32.0
  - @tapflowio/ios-agent@0.32.0
  - @tapflowio/android-agent@0.32.0
  - @tapflowio/flow-runner@0.32.0

## 0.31.0

### Patch Changes

- Updated dependencies [fc96414]
- Updated dependencies [3f53fb4]
- Updated dependencies [1e57d34]
- Updated dependencies [f711ddf]
- Updated dependencies [fb9850c]
- Updated dependencies [b52e7c7]
- Updated dependencies [c859f83]
- Updated dependencies [6cd0f97]
- Updated dependencies [990b959]
- Updated dependencies [d02f08a]
  - @tapflowio/relay@0.31.0
  - @tapflowio/android-agent@0.31.0
  - @tapflowio/ios-agent@0.31.0
  - @tapflowio/agent-core@0.31.0
  - @tapflowio/flow-runner@0.31.0

## 0.30.0

### Patch Changes

- Updated dependencies [16c78be]
- Updated dependencies [724835d]
- Updated dependencies [d5432ce]
  - @tapflowio/agent-core@0.30.0
  - @tapflowio/ios-agent@0.30.0
  - @tapflowio/android-agent@0.30.0
  - @tapflowio/flow-runner@0.30.0
  - @tapflowio/relay@0.30.0

## 0.29.0

### Minor Changes

- 34287be: A run decides which flows apply before it touches a device. `isEligible` in flow-runner is the one place that decides, for `tapflow flow run` and MCP's `run_flow` alike. With a build, a flow whose `appId` differs from the build's bundle id is skipped and the line names both ids; until now `appId` was read only by `clearState`, so a flow for another app ran and failed on its first selector, which read as a regression. A flow can carry `tags`, and `flow run --include-tags` / `--exclude-tags` pick by them (include is any of, exclude wins). A skipped flow is not a failure, but a run where none ran exits 2 before choosing a device, so a CI job that tested nothing does not pass. The build's bundle id is read from `GET /api/v1/builds/:id`; only a 404 is an error, and a token without `builds:write`, no token or no answer leaves the app check out with one line. The run record keeps a skipped flow and why (`skipReason`), the runs page and `list_runs` count them, and JUnit lists them as `<skipped>`. The relay migrates `flow_run_flows` to allow it. A new CLI on an older relay warns once that skipped flows are not recorded and records the rest.
- 00b8d3f: `tapflow flow run --parallel N` shares a run's flows across up to N devices (1–16) the relay chooses. Each device is leased (`device:lease`): the relay picks a device automation left up, or boots one, and resets it with the run's reset (unless `--no-reset`); the run installs the build on it and the device takes flows off one queue until none are left. Every device is held under the run's one client id, so the relay sees one run. `--platform ios|android` names the platform of a run without `--build`; with one, the relay reads the build's. `--parallel` cannot be combined with `--device` or `--session`, and a relay that cannot lease is told apart before anything waits.

  A device that cannot boot or install, or whose flow fails outside the app, leaves the run and is excluded from the run's later leases; its flow is not replayed, and the other devices go on. Flows no device ran end the run with exit code 2, as a relay with no device of the platform does. Output lines are prefixed with the device's name, each flow is recorded with the device it ran on, and each device cuts its own videos.

  `@tapflowio/flow-runner` adds `toJUnitXmlSuites`, which writes a `<testsuite>` per device, skipped flows in a `tapflow-flows (skipped)` suite and flows no device ran as `<error>` cases in a `tapflow-flows (not run)` suite, so a CI report does not read them as green; `toJUnitXml`'s output is unchanged. It also adds `leasedSessionOf(error)`, the session a lease had been given before its join or boot failed, so a caller sharing devices can keep that one out of later leases.

- c9f1ff8: The relay caps how many devices automation keeps running on each Mac (`TAPFLOW_MAX_AUTOMATED_DEVICES`, default half the Mac's memory in GB, 1–8; an Android emulator counts as two). Each session remembers who cold-booted its device (`lastBoot`), past the holder leaving. An automated cold boot past the cap shuts down the longest-running idle device automation started, once the gate lets the boot through; with none idle it is refused with the new `BootRefusalReason` `host-at-capacity`, which flow-runner and MCP wait out. An automated boot refused for `host-memory-critical` also shuts down one idle automation device, one at a time per Mac. An automation client that joined a device during a person's idle countdown restarts the countdown when it leaves.
- 1e41b29: The relay boots one device at a time per Mac. A boot holds the Mac's slot from the moment it is let through until the device has settled — its CPU flat across three reports, or a cap — because the boot is what slows the other sessions on that Mac. An automated boot (flow runner, MCP) that finds the slot taken is answered with `device:boot-error` carrying `reason: 'host-booting'`. A person's boot is never refused: it waits in the Mac's one reservation, ahead of any automated retry, for at most 60 s. While a boot holds the slot, the `session:start` CPU check is paused for that Mac. `tapflow flow run` waits out a refusal with backoff, letting go of the session while it waits, for up to `--admission-timeout` (600 s). flow-runner exports `retryAdmission`, `admissionRefusalOf` and `AdmissionRefusedError`; MCP's `boot_device` says the Mac is busy and to call it again.
- 64a7bc0: The boot gate refuses new devices on a Mac whose kernel reports critical memory pressure. Agents report `kern.memorystatus_vm_pressure_level` as `agent:resources.resources.memoryPressure` (`normal`, `warn`, `critical`; macOS only, absent elsewhere). While an agent on a Mac reports `critical`, the relay refuses automated cold boots there with `device:boot-error` `reason: 'host-memory-critical'`, and holds a person's cold boot in the reservation as it does behind another boot; the reading lapses 15 s after the last report that said so. `device:boot-waiting` carries an optional `reason` and is sent again when the wait's reason changes. flow-runner and MCP treat any `reason` on a refused boot as a busy Mac, including one they do not know (`AdmissionReason`, `'unrecognised-refusal'`), so a newer relay's reason is waited out instead of failing the run.
- c031327: A run's record can hold several devices. `POST /api/v1/runs/:id/device` takes the reporting device's `sessionId`, `deviceId` and `deviceName` and keeps one entry per session in `deviceReset.devices`, merged inside the write so devices reporting at once do not overwrite each other; the fields beside it stay the first device's. A new `POST /api/v1/runs/:id/flows/:idx/start` says which device a flow started on, so the run page shows each running flow on its device instead of guessing the first unreported one; a run from a runner that does not send it is shown as before. `GET /api/v1/runs/:id` adds `watchSessionIds`, every session the runner holds.

  `tapflow flow run` sends both. The run page lists the devices of a run on several, each with its reset, the flow it is on and its own watch link, and the runs list says how many devices a run shared.

- d310508: `tapflow flow run` resets the device before its flows, and `--no-reset` turns that off. `device:boot` takes `runReset: { uninstall, clear }` (app ids), which a relay drops rather than refusing the boot when it is malformed; the agent carries it out after the device is up and before `device:ready`, and reports `runReset: { done, failed }` there as `RunResetItem`s. iOS uninstalls the apps the run will install, clears the files of the rest, waits for `simctl bootstatus` on a cold boot, then resets the keychain, `simctl privacy` grants, pasteboard and simulated location; Android `pm clear`s every named app and clears the clipboard over gRPC. `agent-core` adds `runResetSteps`, `resetApps` and `RESETTABLE_APP_ID`, which keeps an id that is not an app id away from `adb shell`. `RelayClient.bootDevice` now returns what the ready said (`BootOutcome`). Run records gain `device_reset_json` (migration 019), written as `requested` at creation and filled from `POST /api/v1/runs/:id/device` right after the boot; the run page shows it.
- d4055b4: A run can choose which background services an iOS simulator boots with. `device:boot.payload.serviceTier` (`{ name: 'stock' | 'lean' | 'slim', keep }`) asks for a tier; the iOS agent writes exactly that tier's launchd overrides before the boot — reverting the previous one first, so a device a run left slim comes back to a person on exactly the default tier — and restarts a running device that is on another tier. A boot that asks for none gets `agent.lean`'s tier, as before. Each device reports its current tier on register and on `device:ready`, and the relay counts a restart onto another tier as a cold boot for the per-Mac boot gate. `tapflow flow run --service-tier slim --keep push,photos` asks for it; flow-runner exports `parseServiceTier` and `SERVICE_FEATURES`; agent-core exports `sameServiceTier`. `LeanStore.apply` is now private: change a device's tier through `setTier`.

### Patch Changes

- 0e18ee1: Follow-ups to service tiers. **The feature list is renamed from `allow` to `keep`** (`serviceTier.keep`, `tapflow flow run --keep push,photos`) before any release carried it: "allow push" read as granting the app a permission. `--service-tier stock --keep ...` is refused, since stock switches nothing off. The run record keeps the tier a run asked for (`serviceTier`, migration 018), and the run page shows it. The dashboard marks a running device a run left slim (**Most services off**) and says in the info card that a restart turns its services back on. `tapflow doctor` counts devices by tier (`on (2 devices: 1 lean, 1 slim now)`). And a simulator whose override marker cannot be read is put back on its plist defaults for every label a tier can touch, instead of having its current overrides recorded as the originals and left off for good: `LeanStore` takes the managed labels as its second constructor argument (`MANAGED_LABELS`).
- Updated dependencies [259f8c7]
- Updated dependencies [7830e81]
- Updated dependencies [1445649]
- Updated dependencies [fe644c9]
- Updated dependencies [c5acd02]
- Updated dependencies [34287be]
- Updated dependencies [00b8d3f]
- Updated dependencies [c9f1ff8]
- Updated dependencies [1e41b29]
- Updated dependencies [64a7bc0]
- Updated dependencies [17aa45f]
- Updated dependencies [0d4a09c]
- Updated dependencies [5d774ab]
- Updated dependencies [26f0c11]
- Updated dependencies [c031327]
- Updated dependencies [d310508]
- Updated dependencies [0e18ee1]
- Updated dependencies [d4055b4]
- Updated dependencies [486b1d3]
  - @tapflowio/android-agent@0.29.0
  - @tapflowio/relay@0.29.0
  - @tapflowio/ios-agent@0.29.0
  - @tapflowio/flow-runner@0.29.0
  - @tapflowio/agent-core@0.29.0

## 0.28.1

### Patch Changes

- Updated dependencies [5f7c3c8]
- Updated dependencies [03376b0]
- Updated dependencies [ded265b]
- Updated dependencies [841397a]
- Updated dependencies [41c45c4]
- Updated dependencies [9548211]
- Updated dependencies [d3c30f7]
- Updated dependencies [97f50f0]
- Updated dependencies [3b5c4df]
- Updated dependencies [a38fe51]
  - @tapflowio/relay@0.28.1
  - @tapflowio/android-agent@0.28.1
  - @tapflowio/ios-agent@0.28.1
  - @tapflowio/agent-core@0.28.1
  - @tapflowio/flow-runner@0.28.1

## 0.28.0

### Minor Changes

- 708fb82: `tapflow flow run` records each run on the relay (`/api/v1/runs`) when it has a token: flows, steps, failure screenshots, device, build and CI context (provider, branch, commit, link to the CI run). Recording never changes the result or exit code; `--no-record` turns it off. A cancelled run leaves its session and exits 130 (SIGINT) or 143 (SIGTERM). `RelayClient.clientId` is now readable, so a run record can name its runner.
- 1f4ace9: A recorded `tapflow flow run` now sends each flow's video to the relay beside the run record, cut from the device stream the runner already receives; a run's page on the dashboard plays it. Video never changes a run's result: it has its own queue, a refused or slow video call prints one line and the record carries on, and at the end of a run the record is sent first. The runner asks iOS agents for H.264 while recording. flow-runner exports `VideoTap`, `RelayClient.setStreamListener`, a `bootDevice` option `acceptH264`, and an engine option `onStep`.
- 56f42c4: `tapflow token set` stores the token the MCP server and `tapflow flow run` read from `~/.config/tapflow/credentials.json`, from a hidden prompt or stdin, after checking it with the relay; it is stored for `--relay`, else `TAPFLOW_RELAY_URL`, else `ws://localhost:4000` — the clients' own default. `tapflow token status` lists the relays with a stored token and whether each still works, without printing tokens. A refused token's message names the command. flow-runner exports `writeCredential` (atomic, other relays kept, symlinked or foreign-owned files refused), `listCredentials`, `CredentialFileError` and `PAT_PATTERN`.
- 9b10eb4: Dashboard: a watch page (`/automation/sessions/<id>`) shows, read-only, the device an AI client is driving; it is reached through the link below, and the QA session's device list says which AI client holds a device. `connect_device` returns `watchUrl`, and `tapflow flow run` prints it outside CI. The relay sends `watchUrl` only when it knows an address teammates can open (a tunnel or `relay.url`); otherwise the client builds the link from the relay address it dialled.
- 70f73ea: Dashboard: a Flow Runs page (`/automation/runs`), listed in the sidebar once a run is recorded, lists `tapflow flow run`'s records, opening on CI runs, filterable by source, status, flow name and build; a run's page shows each flow's steps, failure message and screenshot, separates app failures from environment problems, and offers **Watch the device** while the run is in progress. The relay's `flow` filter now matches part of a name, ignoring the case of ASCII letters. `tapflow flow run` prints the run's page link when it ends, outside CI.
- ce73d00: A recorded `tapflow flow run` now keeps the screen each passed flow ended on, as the evidence that it passed, and the dashboard's Flow Runs page shows it under the flow. The flow runner's engine takes `captureLastScreen` and returns `lastScreenshot`; it is off by default, so MCP's `run_flow` is unchanged.
- e54cf56: A `tapOn` that matches nothing or several elements carries up to three suggested lines on its failed step (`StepResult.suggestions`), each verified to tap exactly one element on the screen it failed on. `tapflow flow run` prints them as `try:` lines and records them; the relay stores them whole (an over-long one is dropped, never cut) and the run page shows them with a copy button; `get_run` passes them to an agent. Not for `assertVisible`. An input field is suggested by its `id`, never its label.
- a25002d: The MCP server and `tapflow flow run` read their token from `--token`, then `TAPFLOW_TOKEN`, then a credentials file (`~/.config/tapflow/credentials.json`, `XDG_CONFIG_HOME` or `TAPFLOW_TOKEN_FILE`) keyed by relay origin. A token the relay refuses is re-read from the file and retried once, and the MCP server reconnects with a rotated token on its next tool call, so replacing a token no longer means re-registering the server. The MCP server no longer requires a token to start: the relay decides, and a refused connection exits naming the relay and the fix. Every 401 says which relay refused which token and how to fix it. flow-runner exports `resolveToken`, `fetchWithToken`, `tokenRefusal` and `TokenSource`; `RelayClient` also takes a `TokenSource`.

### Patch Changes

- 63ec021: The published packages carry the license texts they need. `tapflow` includes `LICENSE`, which `files` already listed but which was missing from the package directory. `@tapflowio/android-agent` and `@tapflowio/ios-agent` add `LICENSE-APACHE-2.0` and a `NOTICE` for the Apache-2.0 code they ship: scrcpy-server and the Android Emulator's `emulator_controller.proto` in the Android agent, logic derived from baguette in the iOS agent.
- 7f39641: `tapflow doctor` and `tapflow setup ios` find an Xcode that is not at `/Applications/Xcode.app`: the one `xcode-select -p` points into, then `/Applications/Xcode.app`, then the first `/Applications/Xcode*.app` with a `Contents/Developer`. A bundle named after its version, as `xcodes` installs it (`Xcode-27.0.0.app`), was reported as not installed, and `setup ios` tried to re-select `/Applications/Xcode.app`. On a Mac where no Xcode has been selected yet, `doctor` now says to select the one it found rather than running `xcodebuild`, which would raise the Command Line Tools install dialog. When the Xcode it found is already selected and still fails, it suggests accepting the licence and running first launch instead of selecting it again.
- 9b68ce4: `session:start` takes `stream: false` from a client that does not read the device stream, and the relay then sends that holder no frames (video or audio); watchers are unaffected. The MCP server always joins this way, and the flow runner does when no stream listener is set before joining (`tapflow flow run` without video recording). An older relay drops the key and keeps sending.
- e59056e: Each iOS simulator gets its own UI-tree runner, so reading one device no longer stops another device's runner. The runner picks a free port itself, announces it, and answers `/health` with a token the agent passed, so a runner left on a port by another agent is never read from. The built runner is rebuilt when its sources or Xcode change. `tapflow agent start` and `tapflow start` disconnect their agents on `SIGTERM` as they do on Ctrl+C, so no runner outlives it.
- f0ef61f: `tapflow setup ios` no longer says Xcode can only be installed from the App Store. It still opens the App Store, and also names https://developer.apple.com/xcode/.
- acaf4dc: A session's watchers get `watch:action`: what its holder did, built by the relay from the input and app commands it passed on (tap or swipe at the gesture's end, key with character keys unnamed, button on release, typing as a character count, launch, install, clear-state, open-url without the URL) and from the holder's optional `session:activity` label. flow-runner exports `activityLabel(step)`, a step's name with typed text, URLs and character keys left out, and `onStep` carries it on a step's start; `RelayClient.activity` sends it. `tapflow flow run` and the MCP server's `run_flow` send one per step. The watch page lists the last 100 and marks taps and swipes on the device.
- Updated dependencies [1314039]
- Updated dependencies [708fb82]
- Updated dependencies [1f4ace9]
- Updated dependencies [63ec021]
- Updated dependencies [56f42c4]
- Updated dependencies [9b10eb4]
- Updated dependencies [bc20841]
- Updated dependencies [c3887a3]
- Updated dependencies [be7a7cd]
- Updated dependencies [399a5ae]
- Updated dependencies [81aebb6]
- Updated dependencies [0a191c6]
- Updated dependencies [d9ec399]
- Updated dependencies [70f73ea]
- Updated dependencies [6f9b9b4]
- Updated dependencies [6f3b8a8]
- Updated dependencies [ce73d00]
- Updated dependencies [aba23d1]
- Updated dependencies [9b68ce4]
- Updated dependencies [03fa46f]
- Updated dependencies [8e304d6]
- Updated dependencies [e59056e]
- Updated dependencies [0c32562]
- Updated dependencies [e4b34fd]
- Updated dependencies [ccdbe40]
- Updated dependencies [b057ec2]
- Updated dependencies [3c01784]
- Updated dependencies [d17a75f]
- Updated dependencies [0344864]
- Updated dependencies [e54cf56]
- Updated dependencies [0cb1d82]
- Updated dependencies [a25002d]
- Updated dependencies [acaf4dc]
  - @tapflowio/android-agent@0.28.0
  - @tapflowio/flow-runner@0.28.0
  - @tapflowio/ios-agent@0.28.0
  - @tapflowio/relay@0.28.0
  - @tapflowio/agent-core@0.28.0

## 0.27.1

### Patch Changes

- Updated dependencies [ff34894]
- Updated dependencies [036c681]
- Updated dependencies [fa0bd54]
- Updated dependencies [9750e0e]
- Updated dependencies [4447d2d]
- Updated dependencies [0d4742a]
- Updated dependencies [c675625]
- Updated dependencies [ce820c5]
  - @tapflowio/ios-agent@0.27.1
  - @tapflowio/android-agent@0.27.1
  - @tapflowio/agent-core@0.27.1
  - @tapflowio/relay@0.27.1
  - @tapflowio/flow-runner@0.27.1

## 0.27.0

### Patch Changes

- Updated dependencies [751fc4b]
- Updated dependencies [7cda6f7]
- Updated dependencies [58963d8]
- Updated dependencies [66ef530]
- Updated dependencies [c2028ae]
- Updated dependencies [fed0255]
- Updated dependencies [55b05fc]
- Updated dependencies [0b3f690]
- Updated dependencies [8d6c985]
- Updated dependencies [6411c57]
- Updated dependencies [4cf9ecc]
- Updated dependencies [cb39bf4]
- Updated dependencies [6f9c923]
- Updated dependencies [c214eed]
- Updated dependencies [89f0d13]
- Updated dependencies [6fef0b8]
- Updated dependencies [fe47586]
- Updated dependencies [421715e]
- Updated dependencies [5c24af2]
- Updated dependencies [cd8f128]
- Updated dependencies [751fc4b]
- Updated dependencies [7af2259]
- Updated dependencies [d0c3a88]
- Updated dependencies [b8ce411]
- Updated dependencies [2c5b184]
- Updated dependencies [57e91d3]
- Updated dependencies [1b3f024]
- Updated dependencies [cf88fd9]
  - @tapflowio/agent-core@0.27.0
  - @tapflowio/relay@0.27.0
  - @tapflowio/android-agent@0.27.0
  - @tapflowio/flow-runner@0.27.0
  - @tapflowio/ios-agent@0.27.0

## 0.26.1

### Patch Changes

- Updated dependencies [4ecf4d5]
  - @tapflowio/relay@0.26.1
  - @tapflowio/android-agent@0.26.1
  - @tapflowio/ios-agent@0.26.1
  - @tapflowio/agent-core@0.26.1
  - @tapflowio/flow-runner@0.26.1

## 0.26.0

### Patch Changes

- Updated dependencies [e8b187a]
- Updated dependencies [c104870]
- Updated dependencies [f8ea0ac]
- Updated dependencies [c23b00d]
- Updated dependencies [f71578c]
  - @tapflowio/relay@0.26.0
  - @tapflowio/ios-agent@0.26.0
  - @tapflowio/android-agent@0.26.0
  - @tapflowio/agent-core@0.26.0
  - @tapflowio/flow-runner@0.26.0

## 0.25.0

### Minor Changes

- 761db41: `tapflow logs` reads the relay on this machine, `http://localhost:<local.port>`, instead of `relay.url`, because the relay now serves its log buffer only to its own host. A `403` prints what to run on the relay machine instead of "Could not reach relay", and any other error status is named. `--relay` still picks another URL on the same machine.

  `tapflow agent start` leaves out its "create a PAT with the agent scope" hint when the relay refuses the token because its owner is no longer an Admin; the relay's reason says what to do instead. Every other refusal keeps the hint.

  When the local relay answers `403` (a Docker relay sees the host as remote), `tapflow logs` points at `docker compose logs`; when nothing answers and `relay.url` is set, it says that `relay.url` is not read and the command belongs on the relay host.

### Patch Changes

- d1a22da: `tapflow flow run --session` no longer tells you to find the session id in `tapflow status`, which prints none. Its help, and the error for a `--device` name that matches more than one device, now point at the MCP server's `list_devices`, the one command that lists session ids.
- Updated dependencies [e466590]
- Updated dependencies [761db41]
- Updated dependencies [761db41]
- Updated dependencies [9751c9c]
- Updated dependencies [853a2aa]
  - @tapflowio/relay@0.25.0
  - @tapflowio/flow-runner@0.25.0
  - @tapflowio/android-agent@0.25.0
  - @tapflowio/ios-agent@0.25.0
  - @tapflowio/agent-core@0.25.0

## 0.24.0

### Minor Changes

- bcc7c8e: Lean mode on Android emulators. With `agent.lean` on, the agent keeps four bundled Google apps disabled — the Google app, YouTube, YouTube Music and Digital Wellbeing — which start on their own at boot. Measured on an API 34 emulator, the guest takes about 350 MB, just under a fifth, less of the Mac's memory. The emulator returns memory only when it exits, so the apps stay disabled while Lean mode is on, and the saving starts from an emulator's second boot through tapflow; turning Lean mode off brings them back at the next boot. Photos, Messages, Gmail and Maps stay on because apps open images, texts, mail and maps through them. An emulator that is already running when a session asks for it is left as it is. `tapflow init` now asks wherever adb is installed, and `tapflow doctor` shows the setting per platform.
- 2700746: Lean mode for iOS simulators. With `agent.lean: true` in `tapflow.config.json` (or `TAPFLOW_LEAN=on`), the agent turns off a fixed list of background services — Siri and Apple Intelligence background work, iCloud Keychain and backup, Health app and HomeKit, photo analysis, Screen Time, iMessage and FaceTime, Continuity, telemetry and similar — on each simulator it boots, and puts them back when it shuts the simulator down. Measured on iOS 27, a simulator uses about a quarter less memory. Wallpaper, widgets and the services apps commonly call (push, StoreKit, CloudKit, HealthKit, the photo picker, universal links and others) stay on; an app that needs one on the list should run with Lean mode off. `tapflow init` asks on a Mac (default off) and `tapflow doctor ios` reports it. iOS 18.5 or later. Android emulators get their own Lean mode in this release: four bundled Google apps kept disabled.
- 5407be5: **`tapflow migrate` runs every migration an install still needs.** It checks each one, lists what applies, asks once in a terminal and runs without asking elsewhere, and stops at the first failure with exit 1. Today that is `data-dir`, when the install has a `.tapflow-data/` with data in it, and `net-filter`, when the iOS network filter is installed but out of date or not filtering. A Mac that never installed the filter is left alone. `tapflow migrate data-dir` and `tapflow migrate net-filter` work as before.

  **Builds still install after their data directory moves** ([#836](https://github.com/jo-duchan/tapflow/issues/836)). The relay stored each build's full path, so after `tapflow migrate data-dir` every build uploaded before it failed to install with "cannot read this build file", and expired ones were removed from the list while their files stayed on disk. The relay now finds the file in its current `uploads/builds/` first and falls back to the stored path.

  `tapflow migrate data-dir` refuses while something is listening on the relay's port, since a running relay would put later uploads back into `.tapflow-data/`. It also rewrites `tapflow.config.json` before the move and puts it back if the move fails, where a config it could not write used to leave the data moved and the config pointing at the old directory.

- 9f3a141: **tapflow keeps one install per machine, in `~/.tapflow`.** `tapflow init` writes the configuration there instead of the directory you happened to be standing in, and every command finds the same install: `TAPFLOW_HOME` when it is set, the current directory when it already is an install, and `~/.tapflow` otherwise. `tapflow start` and `tapflow relay start` print the install directory, the configuration file and the data directory they resolved. Existing installs keep running where they are, and nothing moves.

  `init` also writes an `AGENTS.md` — a tapflow section between `<!-- tapflow:begin -->` markers, leaving anything you wrote outside them alone — and, when the directory is tapflow's own, a `CLAUDE.md` containing `@AGENTS.md`. A coding agent opened in the install directory then answers tapflow questions from the documentation, with the configuration and `tapflow doctor` in reach. Running `init` again keeps the configuration and refreshes only that section.

  Every CLI command used to leave a `jwt-secret` file in whatever directory it ran in, including `tapflow --version`: the relay created it when its configuration module loaded, and the CLI loads every command at startup. The relay creates it when it starts now.

### Patch Changes

- e03c9da: `tapflow flow run` now exits 2 when every failed flow failed for environmental reasons (relay, agent or session level: a refused input with an environmental reason, a session lost to an agent restart, a dropped relay connection). Those used to reach CI as exit 1, reading as product regressions on the dashboards that rely on the 1-vs-2 distinction. Selector, assertion and other product failures still exit 1, successful runs still exit 0, and a run with both kinds keeps exit 1 so a real regression is never masked by a blip. The engine carries the kind on the flow result, so consumers never branch on prose; `run_flow` (MCP) now also returns `failureKind` and classifies input refusals the same way as the CLI. Fractional `durationMs` values (e.g. 250.5) stay valid as on 0.23.0.
- Updated dependencies [a5630d8]
- Updated dependencies [0a29931]
- Updated dependencies [75660db]
- Updated dependencies [ad39cd2]
- Updated dependencies [eb6fb90]
- Updated dependencies [e03c9da]
- Updated dependencies [2a96beb]
- Updated dependencies [6b71a1d]
- Updated dependencies [bcc7c8e]
- Updated dependencies [2700746]
- Updated dependencies [5407be5]
- Updated dependencies [2f66f31]
- Updated dependencies [96bd914]
- Updated dependencies [cc4676d]
- Updated dependencies [9f3a141]
- Updated dependencies [adc07d2]
  - @tapflowio/android-agent@0.24.0
  - @tapflowio/relay@0.24.0
  - @tapflowio/flow-runner@0.24.0
  - @tapflowio/agent-core@0.24.0
  - @tapflowio/ios-agent@0.24.0

## 0.23.0

### Minor Changes

- 3b63307: `tapflow migrate net-filter` and `tapflow setup ios` now finish an install that stopped at macOS approval in the same run. Until now they printed where to approve the network extension and exited with the filter switched off, so even someone who approved straight away had to run the command a second time before iOS network control worked.

  In an interactive terminal the command now offers to open the approval screen — the Network Extensions sheet with tapflow's switch in it — and **the question itself says what a yes leads to**: once the switch is on, tapflow turns the filter on, and connections the Mac already has open may drop, SSH sessions included. It then waits up to two minutes for the switch and turns the filter on, naming the content-filtering question macOS may ask at that point. It will not switch on over a simulator somebody started while it waited, and when it declines it says whether the filter is off. It never claims the window opened, because nothing can check that: the path to the screen is printed alongside.

  Without an interactive terminal — stdin as well as stdout, since a prompt reading an empty stdin ends the command with no output at all — or when the offer is declined or nobody switches it on in time, the banner now says to run the command again rather than to check with `tapflow doctor ios`, which only led back to the same instruction.

  How to remove the network extension changed too. `tapflow doctor ios`, `tapflow setup ios` and `tapflow migrate net-filter` all suggested `systemextensionsctl uninstall` for an extension whose app is gone from `/Applications`, and macOS refuses that command on any Mac with System Integrity Protection on. They now give the steps that work: switch the filter off with the binary inside the package (the exact command is printed), remove the extension in System Settings, and restart the Mac to finish.

- 57a244e: `tapflow setup ios` and `tapflow migrate net-filter` now say what the network-filter install is waiting on, instead of printing nothing while it runs. The install can take up to three minutes, and the silence read as a hang.

  Each step is named as it starts: checking what the Mac already has, taking the current filter out of the path, copying, activating, and confirming that a filter came back up. The activation line carries the approval warning **before** macOS asks, because the host binary reports "needs user approval" only by exiting 120 seconds later — a synchronous install cannot read that in between, so a warning afterwards would describe a wait that is already over.

  `tapflow setup ios` reports the first check too, on the path where it then _skips_ the install. That is the common case — a Mac that is already set up — and it decides it from the same four probes, so it was the half of the silence a report inside the installer could never reach.

- 7d703ad: `tapflow setup` now exits 1 when it prints `SETUP INCOMPLETE`. It returned 0 whatever the banner said, so anything that chained on it — `tapflow setup ios && tapflow agent start`, a provisioning run, a Makefile — carried on against a Mac that was not set up. A person reads the banner and a script reads the code, and the two disagreed. This is stricter than `tapflow doctor`, which passes a check that only warns and so reports a Mac with no simulator runtime as fine — the two answer different questions, one whether the Mac is usable and one whether the work got done.

  Only pending work counts. A step that reports a note while still being fine — the audio permission on a run that cannot ask, a host that is not macOS — leaves the run complete and the code 0. Declining an install at a prompt does count, because the environment is then just as unready as if nothing had asked. The network filter is the exception: it is an optional feature rather than part of a working Mac, so declining it leaves the run complete, while a non-interactive run that could never ask reports it as pending.

  The banner, the results list and the new-terminal hint all still print first.

  Migrate: a script that should carry on past an incomplete setup needs `;` or `|| true` where it used `&&`, or `|| true` on the line itself under `set -e`.

- 7877bc9: Tunnel traffic no longer counts as local. The relay opens a loopback-only tunnel port (`TAPFLOW_TUNNEL_PORT`) where every connection must authenticate, and `tapflow start` and `tapflow relay start` open it on 4001 whenever a tunnel is configured (4002 when the relay itself runs on 4001). The CLI points the rathole client at it, warns when `tailscale serve` forwards to the relay port or `tailscaled` runs in userspace-networking mode, and stops rathole clients left behind by an exited tapflow process.

### Patch Changes

- 4638949: `tapflow migrate net-filter` and `tapflow setup ios` now offer the approval screen **before** the install, and open it the moment macOS starts waiting for approval. The offer used to come only after the two-minute approval wait had run out, and on macOS 27 those two minutes were where people got lost: macOS's own prompt highlights OK, which closes it without approving anything, and a rerun shows no prompt at all because macOS does not ask twice about a request already waiting.

  The offer is made when no tapflow extension is approved yet (a first install, a rerun over a waiting request, a reinstall after removing it), and only in an interactive terminal. It carries the same warning as before about connections dropping when the filter goes on. A yes is not asked for again after the wait, and a no is not repeated. Pressing Ctrl-C or Esc at the question stops the command with nothing installed (`setup ios` skips the step), since the question comes before anything has changed. When macOS was not expected to ask, the offer after the wait is unchanged. The activation line now tells people to choose Open System Settings rather than OK.

- ef22d67: `tapflow setup` no longer ends at exit 0 with nothing after the question when stdin is empty. Every prompt in setup decided whether it could ask by reading `stdout` alone, so a run whose output is a terminal but whose input is not — `tapflow setup ios </dev/null`, or a wrapper that leaves stdin closed — drew the prompt and waited on a promise that never settles. The process then left the event loop and exited **0**: no results list, no `SETUP INCOMPLETE` banner, and every step after the one that asked never ran. A Mac that is already set up reached it at the audio-permission step, which is offered on every macOS 14.2+ run, so the network filter install behind it was silently skipped.

  A session now counts as interactive only when both ends are a terminal, decided in one place that the setup steps, `tapflow init`, `tapflow admin init` and the network filter's approval all read. `tapflow admin init` had the same unguarded prompts and is the command self-hosting points headless servers at, so a provisioning script got exit 0 and no admin account; it now says a terminal is required and exits 1.

  Two consequences worth knowing. Answers piped into stdin — `yes | tapflow setup android` — no longer reach the prompts, and the steps print what to run instead. That idiom was never whole: measured over three questions, clack answers the first from the pipe and then never settles again, so the run died the same silent death one step later. And a pty on both ends with nobody holding the other end (`ssh -tt host 'tapflow setup ios' </dev/null`, `docker run -t` without `-i`) reads as a terminal on both descriptors, so it is unchanged: no test of the file descriptors separates it from a person who has not typed yet.

- Updated dependencies [00dcb7f]
- Updated dependencies [e63e410]
- Updated dependencies [9d4cfd5]
- Updated dependencies [7877bc9]
  - @tapflowio/ios-agent@0.23.0
  - @tapflowio/agent-core@0.23.0
  - @tapflowio/android-agent@0.23.0
  - @tapflowio/relay@0.23.0
  - @tapflowio/flow-runner@0.23.0

## 0.22.0

### Minor Changes

- 7359488: **iOS input and streaming find SimulatorKit where Xcode 27 put it** ([#797](https://github.com/jo-duchan/tapflow/issues/797)). Xcode 27 moved `SimulatorKit.framework` out of the developer directory (`Contents/Developer/Library/PrivateFrameworks/`) into `Contents/SharedFrameworks/`. The touch and screen-capture helpers knew only the old location, so on a Mac whose only Xcode is 27 they could not start: no input reached the simulator and no stream opened. On a Mac where Xcode 27 is selected and an older Xcode is also in `/Applications`, they fell back to that Xcode's SimulatorKit instead; whether that worked against Xcode 27's simulator service was not tested. Both locations are now checked on the selected Xcode before any other Xcode is, and each helper logs the SimulatorKit it is about to load.

  **Bezels come back on every iPad and most iPhones.** Xcode 27 no longer lists a device's screen size in its `profile.plist` and publishes it in `capabilities.plist` instead, so a device whose frame is assembled from nine slices rather than one image lost its bezel. That is most of them: on Xcode 27, 104 of 129 device types — every iPad, Apple Watch and iPod touch, and the iPhone 6s through 13, 14, 14 Plus, SE, 16e and 17e. The 14 Pro models, Air, and every iPhone 15, 16, 17 and 18 model other than 16e and 17e draw their frame from one image and never lost it. The size is now read from either file; on Xcode 27.0 each of those 104 carries one, and on Xcode 26 it is read exactly as before.

### Patch Changes

- a12ff53: **The invite link the dashboard copies is the one the invitation email carries** ([#788](https://github.com/jo-duchan/tapflow/issues/788)). The email was built from the relay's configured address, while the dialog rebuilt the link from whatever address your browser was on — so on the Vite dev server it copied `localhost:3001`, and an admin working on the relay Mac copied `localhost:4000`. The dialog now shows the relay's link. The same applies to "Copy link to comment" and to the relay address in the agent command under Settings → Tokens: with `TAPFLOW_RELAY_URL` (or `relay.url`) set, all three use it. With nothing set they keep your browser's address, except that a browser on `localhost` gets the relay's LAN address, which the agent command already did. The invite response gains an `inviteUrl` field, `null` when the relay has no address a teammate can open.

  **A tunnel's address is the one it actually got** ([#794](https://github.com/jo-duchan/tapflow/issues/794)). Choosing Tailscale in `tapflow init` leaves `publicUrl` empty and `tapflow start` detects the MagicDNS name, but only the startup banner ever used it — invitations still pointed at `localhost:4000`. The tunnel now starts before the relay and hands over what it got, so invitations, dashboard links and the CORS allowlist use the detected address, and a tunnel that fails to start no longer leaves its configured address in any of them. A tunnel address is for teammates' browsers: the agent command uses `relay.url`, never the tunnel, so an agent on the relay's own network does not stream through it. If the port is already taken, the command now stops before touching the tunnel, rather than restarting a running instance's rathole server on its way to failing.

  **Running the relay image without `TAPFLOW_RELAY_URL` is said out loud.** The relay logs a warning at startup when it runs in a container with no address a teammate can open, since invitations then point at `localhost`. Inside a container it also stops offering its bridge address (such as `172.17.0.2`) as the LAN address for the agent command.

  **The invite dialog no longer claims a copy that did not happen.** It said "copied" even when the browser refused, and on a plain-HTTP page, which has no clipboard API, it reported the invitation itself as failed. The invite link, a new token and the agent command now sit in read-only fields that take focus, so on such a page they can be selected and copied by keyboard, and the invite dialog states its outcome to screen readers, which cannot hear a toast behind an open dialog. "Copy & close" on a new token no longer does nothing on a plain-HTTP page.

- Updated dependencies [e2123d5]
- Updated dependencies [0699c26]
- Updated dependencies [a12ff53]
- Updated dependencies [7359488]
  - @tapflowio/relay@0.22.0
  - @tapflowio/ios-agent@0.22.0
  - @tapflowio/android-agent@0.22.0
  - @tapflowio/agent-core@0.22.0
  - @tapflowio/flow-runner@0.22.0

## 0.21.0

### Patch Changes

- 676641f: An iOS app that reads `SCNetworkReachability` is now told when its simulator is taken off the network. Taking a device offline already stopped its traffic, and an app built on `NWPathMonitor` drew its offline state correctly — but Alamofire's `NetworkReachabilityManager` and the older `Reachability.swift` read a different API, and that one kept answering "reachable" while every request failed. The offline screen a tester came to check never appeared.

  The fix answers that API too, and **re-fires the callback the library is actually listening on** rather than only changing what a poll would return: a consumer caches what its callback last told it and never polls, so faking the getter alone moves a number nobody reads. Both ways of scheduling that callback are covered — a dispatch queue and a run loop.

- Updated dependencies [400f887]
- Updated dependencies [7f8ba98]
- Updated dependencies [da074d3]
- Updated dependencies [801d360]
- Updated dependencies [676641f]
- Updated dependencies [15e98fc]
- Updated dependencies [253e94c]
- Updated dependencies [26f79c3]
- Updated dependencies [cc8de63]
- Updated dependencies [913a675]
- Updated dependencies [9bcb989]
- Updated dependencies
- Updated dependencies [bd7a9f5]
- Updated dependencies [7d8eb4e]
  - @tapflowio/ios-agent@0.21.0
  - @tapflowio/android-agent@0.21.0
  - @tapflowio/relay@0.21.0
  - @tapflowio/agent-core@0.21.0
  - @tapflowio/flow-runner@0.21.0

## 0.20.1

### Patch Changes

- a6ab06d: TLS startup instructions now use the certificate-resolved hostname for remote agent connections instead of leaving a misleading host placeholder.
- 06db7d9: **Replacing the iOS network filter no longer takes the Mac's network down with it.** The filter is a
  content filter, so every new connection on the Mac waits for the provider to decide, not only the
  simulator's. `migrate net-filter` replaced the extension while that configuration stayed switched on,
  which killed the process that decides and left new connections waiting for an answer nobody would
  give. Measured on 2026-09-02: the Mac's own traffic timed out and a restart was the only way back.
  Already-open connections kept working, so the visible symptom was a dead browser next to things that
  carried on.

  The replace now switches the filter off first and `--install` turns it back on. The window that
  remains was measured across ~300 probes on a same-version disable/enable cycle: about four seconds of
  raised latency, no failures, because the kernel passes traffic for a provider that has not applied
  its settings yet. That cycle did not swap the provider process, so a real replacement is **expected**
  to behave the same way over a longer window rather than measured to.

  The disable runs before the activation, and the binary asked to perform it is the one this
  package shipped rather than whatever was already installed. **A later entry in this same release
  moves a second disable ahead of the copy too**, because the copy into `/Applications` turned out
  not to be as inert as this paragraph originally claimed: macOS runs the extension from its own
  directory, which is why it keeps filtering for an app you deleted, but the copy still prompts it
  to restart on its own schedule. The shipped order is now off, copy, off, activate. Asking
  whatever was already installed would have been wrong twice over: a build older than the flag
  does not refuse it, it falls through to writing `isEnabled = true`, and a Mac whose app had been
  deleted had nothing to ask while its extension was still activated and filtering.

  **It also refuses while devices are in use.** Booted simulators, attached emulators and a relay
  serving on `:4000` all count, because the filter is host-wide and the person affected is not
  necessarily the person at the keyboard. `--ignore-running-devices` replaces it anyway;
  `tapflow migrate data-dir` rejects that flag rather than ignoring it. The gate sits in the shared
  install routine, so `tapflow setup ios` is covered too.

  **And a filter that was switched off is no longer reported as up to date.** `systemextensionsctl`
  describes the system extension, not `NEFilterManager.isEnabled`, so a Mac interrupted between the
  disable and the install had the right app, the right activated extension, no filter, and `doctor ios`
  all green — with the only thing that would restore it being the run that had just declined to do
  anything. Being current now means enforcing as well as matching, in all three places that ask:
  `doctor ios` says the filter is switched off and names the command that turns it back on, and neither
  `migrate net-filter` nor `setup ios` reports a stopped filter as nothing to do.

- 49f95e4: Keep iOS network control working after the filter is upgraded, and stop the upgrade from taking the Mac's network down.

  Replacing the network filter's system extension leaves the previous one holding the XPC service name, so the new provider could not vend its listener and `--confirm` answered "no listener" while the filter was enforcing normally. The agent read that as "not confirmed" and the dashboard's **Take device offline** control went unavailable on every Mac that had upgraded. It now falls back to the provider's own state file, which is the channel the CLI already preferred.

  The upgrade also switches the filter off _before_ it copies the app into `/Applications`, not only before activating it. Copying the app makes macOS restart the filter session on its own timing, and a filter session going down arms a kernel-wide IP drop — that is what took a Mac's network down for 2m34s on 2026-09-02, and the previous ordering was winning the race by 69 milliseconds.

  Also: the provider publishes a rule change immediately instead of waiting for its next idle pulse, its state file names which provider wrote it, and a listener that fails to start now says so rather than logging success.

- 3ead059: **`tapflow migrate net-filter` now checks that the filter actually came back before saying it did.**
  The host binary's exit 0 means macOS did not refuse the change, which is smaller than "it works" —
  the configuration reaches the provider afterwards with nothing coming back — and by that point the
  command has switched the filter off in order to replace it safely. So a run could report _iOS network
  control is available now_ over a Mac where nothing was filtering.

  It now waits, up to thirty seconds, for a filter to report itself running — one that started _after_
  the install, not the previous provider's last heartbeat — and leaves as soon as one does.
  `tapflow setup ios` does the same when it installs the filter.

  When none appears the command says so and **exits non-zero** instead of claiming success, because
  that state is the one where the configuration is switched on and nothing is answering for it. Usually
  it is simply still starting, and `tapflow doctor ios` will say so a moment later; if new connections
  on the Mac have stopped, the command names the `--off` that takes the filter out of the path.

- 79d5c1b: **A release that changes nothing but the filter's host binary no longer replaces the system
  extension.** `build.sh` stamped one `CFBundleVersion` into the host app and the extension alike, so
  any rebuild bumped both and macOS replaced a running provider — which interrupts every new connection
  on the Mac until the replacement is up. Three of the six filter rebuilds so far touched nothing
  outside `Host/` and paid that for nothing.

  The extension now keeps its version when its own inputs are unchanged. Those inputs are everything
  except `Host/`, `project.yml` and `build.sh` included, because both change what the extension binary
  is without touching a line of Swift — and an extension that changed without its version changing is
  replaced **silently**, leaving the old provider running with every check green.

  **The first rebuild after this still bumps it once**, since `build.sh` is itself an extension input.
  That is one replace, and the change that made a replace survivable landed first.

  **Two versions means the checks that compare them had to be told apart.** `isNetFilterCurrent` and
  `tapflow doctor ios` were comparing the host app's version against the extension macOS runs, which
  only ever agreed because one number was written into both. Left alone, doctor would have reported a
  Mac whose `/Applications` app is stale as fully healthy — and that binary is the agent's own path to
  the filter, so an older one meets flags it does not understand. Doctor now names the app when only
  the app is behind, and says to run `tapflow migrate net-filter`.

  **And an install it cannot judge is refused rather than guessed at.** macOS keeps an extension
  enforcing when its container app is deleted; the extension's version used to stand in for the host's,
  and now only gives a lower bound. In that state tapflow says so and names both remedies instead of
  replacing a filter that may be newer than the one it carries.

- Updated dependencies [a2be8e0]
- Updated dependencies [3d2aade]
- Updated dependencies [49f95e4]
- Updated dependencies [79d5c1b]
- Updated dependencies [07d4b40]
- Updated dependencies [da07ac4]
- Updated dependencies [ea2b5cc]
- Updated dependencies [916b02a]
  - @tapflowio/ios-agent@0.20.1
  - @tapflowio/relay@0.20.1
  - @tapflowio/android-agent@0.20.1
  - @tapflowio/agent-core@0.20.1
  - @tapflowio/flow-runner@0.20.1

## 0.20.0

### Minor Changes

- 964c145: Check the hook's symbols before use, and stop telling a tester to launch an app they already launched

  Two halves of the same failure. Before a launch: `doctor ios` now reads the iPhoneSimulator SDK's
  export stubs and warns if this Xcode no longer provides a symbol the injected library rebinds — the
  install is all-or-none, so one missing symbol takes iOS network control down, and a tester would find
  out by launching an app and reading a dead control. Reading only: no simulator is booted, installed to
  or launched into.

  After a launch: a library that is present and armed but never loaded by dyld writes no verdict, and
  that was reported as `awaiting-app` — "launch an app through tapflow", to someone who had, for the life
  of the session. Once a launch has had time to report and none has arrived, it now says the injection
  could not be confirmed rather than asking again for something already done.

  **Which is an observation, not a proof.** Nothing was seen, and that is why the answer changed: the
  alternative was to keep asserting the one thing known to be false. It is a deadline, and the reason set
  says so where a consumer reads it.

### Patch Changes

- 6d20bba: Advertise the first teammate-ready DNS host from an imported TLS certificate in relay startup output, preferring a concrete SAN over `localhost`. DNS SANs take precedence over the legacy subject CN; certificates with unusable DNS SANs keep the safe `localhost` fallback and now explain it with a warning.
- f04c2e7: Stop a second tapflow agent from putting the first one's devices back online, and refuse the configuration that made it possible.

  The iOS filter rule is host-wide, and the agent wrote its **whole** offline set on every run — so the host replaced the rule with it. `arm()` runs on every device boot, and a freshly started agent knows of no offline device: starting a second agent therefore put every device the first had taken offline back online, silently, while that tester watched an offline control over an app whose traffic was working. The rule is now changed by a delta the caller names, so an agent removes nothing it was not asked about. The cleanup the whole-set write provided is kept in a more precise form: arming a device names that device, so a rule left behind by a dead process is cleared when that device next boots.

  `tapflow agent start` also refuses when a tapflow agent for the same platform is already running on the Mac, and says so. One agent manages every simulator on its machine — the relay already treats two as one, since agent identity there is the machine's hardware id plus the platform — so the second one was never a supported setup; it just failed later and without a sentence. Nothing changes for the ordinary case of many simulators and many testers on one agent.

  And the filter's container app now exits non-zero on an argument it does not recognise. It used to fall through to writing an empty rule, so a newer agent asking an older installed app a question it could not answer — `--confirm` — did not get a refusal, it **erased the rule**.

- d4a5965: Ship the iOS network filter with tapflow, and give the CLI the three commands that install, migrate and check it.

  The filter is the one layer of the offline toggle that lives on the Mac, and until now tapflow did not distribute it — the feature was complete and unusable by anyone who could not build and sign it themselves. The signed, notarized app now travels inside `@tapflowio/ios-agent`, so `tapflow setup ios` offers it on a new machine — asked for, like every other install that command performs — and `tapflow migrate net-filter` covers a machine set up before the feature existed, or one where setup was declined.

  `tapflow doctor ios` reports three things separately: installed, approved, and **running the version this tapflow carries**. The third is not the same question as the first two — replacing an extension finishes only on restart, so the app on disk can be current while macOS still runs the old one, and that is exactly the state where the dashboard says the Mac is not set up. The version comparison therefore reads what macOS has activated rather than what is in `/Applications`.

  Installing refuses to replace a newer filter than the one it carries: `/Applications` holds one copy for the whole Mac while each install judges it by its own dependencies, so an older checkout would otherwise downgrade the filter a newer agent depends on.

- cb04a51: Write the injected library's verdict file atomically, so a healthy app stops reporting that its state could not be confirmed.

  The library wrote the file with `fopen(path, "w")`, which truncates it in place. The agent reads that file on every `state()` call — the relay triggers one on `device:ready`, on a viewer's re-join and after every toggle — so a read landing inside the write is reachable on a session where nothing is wrong, and what it gets is half a file. The reader cannot tell that from a real answer, so the network control reported `state-unconfirmed` for no cause. It now writes beside the target and `rename`s onto it: a reader sees the whole old file or the whole new one.

  The dylib is a committed prebuilt with no recorded build recipe, so `packages/ios-agent/build-nethook.sh` now holds one. Its flags were recovered from the committed binary rather than remembered, and confirmed by a rebuild whose every section matched byte for byte.

  Two things that were invisible now report. `bin/libtapflow-nethook.dylib` is a committed prebuilt, and every test that exercised the network hook injected a _fake_ path — so editing the source and shipping the previous binary was silent. It is now recorded against its sources like the network filter next door, with the difference stated in the guard: a failure here is the contributor's to fix, because no signing key is involved.

  And the library itself had no diagnosis at all. `DYLD_INSERT_LIBRARIES` naming a path that does not exist is ignored by dyld without a word, so a damaged install launched the app unhooked and wrote no verdict — leaving the control asking the tester to launch an app through tapflow, for the whole session, while the app they launched was running in front of them. `tapflow doctor ios` now reports the library, and the agent says so instead of asking for something already done.

- Updated dependencies [6d20bba]
- Updated dependencies [9d0df7d]
- Updated dependencies [becbe77]
- Updated dependencies [ca397f4]
- Updated dependencies [f04c2e7]
- Updated dependencies [3f18f70]
- Updated dependencies [04c7090]
- Updated dependencies [fee8244]
- Updated dependencies [d4a5965]
- Updated dependencies [cb04a51]
- Updated dependencies [5e2fcc5]
- Updated dependencies [7152b21]
- Updated dependencies [d238c34]
- Updated dependencies [f497d0a]
- Updated dependencies [faeaae9]
- Updated dependencies [4901c8c]
- Updated dependencies [964c145]
- Updated dependencies [df94718]
- Updated dependencies [17c5787]
- Updated dependencies [ecf34dd]
- Updated dependencies [2bac3f4]
- Updated dependencies [1823117]
- Updated dependencies [636caf5]
- Updated dependencies [d238c34]
- Updated dependencies [7f44ff7]
  - @tapflowio/relay@0.20.0
  - @tapflowio/agent-core@0.20.0
  - @tapflowio/android-agent@0.20.0
  - @tapflowio/ios-agent@0.20.0
  - @tapflowio/flow-runner@0.20.0

## 0.19.0

### Minor Changes

- e55371c: **Requires Node.js ≥ 22.** Node 20 reached end of life on 2026-04-30 and no longer receives security patches.

  Three declarations disagreed about what was supported, and none of them matched what was actually run. The manifests said `>=20.12.0`, the documentation said "≥ 20" — meaning 20.0.0 — and CI ran 20 while Docker ran 22 and the release job ran 24. There was also a band that was declared but unusable: every `undici` 7.x requires Node `>=20.18.1`, so 20.12 through 20.17 could not complete a development install regardless of what the manifests promised.

  The floor is now 22 everywhere, and 22 is a version that will be tested rather than merely claimed — CI runs the suite on both 22 and 24. That is the part that had been missing: `>=20.12.0` was declared for a year and never once exercised on 20.12, which is how it drifted below what the dependency tree already required.

  `tapflow`, `@tapflowio/flow-runner` and `@tapflowio/mcp-server` declared no `engines` at all and now do. `tapflow` is the package installed with `npm i -g`, so until now the CLI announced no Node requirement to the people most likely to need it.

  `tapflow doctor` moves with it and reports `Node ≥ 22 required` below the floor. Without that change it would have printed a green check on Node 20 while the package manifest called the same version unsupported.

  Node 22 is supported until 2027-04-30; Node 24 is the active LTS. Containers and the published image now run 24.

### Patch Changes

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

- Updated dependencies [a5466b9]
- Updated dependencies [c9bad6e]
- Updated dependencies [d63811f]
- Updated dependencies [15593db]
- Updated dependencies [42987e1]
- Updated dependencies [2bf043f]
- Updated dependencies [87cd901]
- Updated dependencies [c67a690]
- Updated dependencies [edfc65d]
- Updated dependencies [252262b]
- Updated dependencies [4d4fe13]
- Updated dependencies [57981a1]
- Updated dependencies [17a7484]
- Updated dependencies [513b17b]
- Updated dependencies [b5ea86d]
- Updated dependencies [c7d0064]
- Updated dependencies [d4d68a0]
- Updated dependencies [a669e0a]
- Updated dependencies [36160cb]
- Updated dependencies [ef2dac8]
- Updated dependencies [e55371c]
- Updated dependencies [e8b29b8]
- Updated dependencies [96b8ce8]
- Updated dependencies [3f903c8]
- Updated dependencies [7ad6343]
- Updated dependencies [c007606]
- Updated dependencies [1123d63]
- Updated dependencies [0c63c1b]
- Updated dependencies [a97efa9]
- Updated dependencies [5ab537d]
- Updated dependencies [e84a2ea]
- Updated dependencies [b459157]
- Updated dependencies [2317d50]
- Updated dependencies [760e27a]
  - @tapflowio/agent-core@0.19.0
  - @tapflowio/ios-agent@0.19.0
  - @tapflowio/android-agent@0.19.0
  - @tapflowio/relay@0.19.0
  - @tapflowio/flow-runner@0.19.0

## 0.18.0

### Patch Changes

- Updated dependencies [2aebd34]
- Updated dependencies [f4235e5]
- Updated dependencies [971e375]
- Updated dependencies [76a00e7]
- Updated dependencies [bd9eb37]
- Updated dependencies [7637be3]
- Updated dependencies [bd6e64f]
- Updated dependencies [a391b85]
- Updated dependencies [273c016]
- Updated dependencies [535c726]
  - @tapflowio/relay@0.18.0
  - @tapflowio/ios-agent@0.18.0
  - @tapflowio/android-agent@0.18.0
  - @tapflowio/agent-core@0.18.0
  - @tapflowio/flow-runner@0.18.0

## 0.17.0

### Patch Changes

- Updated dependencies [eaa78ac]
- Updated dependencies [eaa78ac]
- Updated dependencies [661356e]
- Updated dependencies [eaa78ac]
- Updated dependencies [eaa78ac]
  - @tapflowio/android-agent@0.17.0
  - @tapflowio/relay@0.17.0
  - @tapflowio/ios-agent@0.17.0
  - @tapflowio/agent-core@0.17.0
  - @tapflowio/flow-runner@0.17.0

## 0.16.0

### Minor Changes

- Flow-runner reliability and MCP session lifecycle.

  - **flow-runner: retry transient ui-tree query errors while polling.** Wait steps (`tapOn` / `assertVisible` / `assertNotVisible`) no longer fail the instant a query throws — e.g. the app not being in the foreground yet right after `launchApp`. The poll loop distinguishes transient failures (foreground race, idle timeout, network) from permanent ones (bad request, auth, missing session) and retries the transient ones until the step deadline, so waits are truly condition-based (no `sleep` workarounds). A stalled query is also bounded by an abort signal so it can't block past the deadline.
  - **flow-runner: `role` and `index` selector disambiguators.** The object-form selector takes two new optional fields — `role` (narrow by element kind, e.g. `{ label, role: button }` when a button and its inner text share a label) and `index` (0-based, pick the Nth remaining match, e.g. `{ role: cell, index: 2 }` for a label-less row). Additive: bare-string and `{ id }` / `{ label }` selectors are unchanged; the object form now needs at least one of `id` / `label` / `role`.
  - **mcp: `run_flow` installs the build before replaying** when `buildId` is set (parity with `tapflow flow run --build`), so `clearState` / `launchApp` find the app present; pass `install: false` to skip.
  - **mcp: `shutdown_device` tool** — powers a session's booted simulator/emulator down to free resources or force a cold boot, distinct from `disconnect_device` (which only leaves the session, keeping the device running).
  - Security: pinned `axios`, `protobufjs`, `body-parser`, and `js-yaml` past their advisories via `pnpm.overrides`.

### Patch Changes

- Updated dependencies
  - @tapflowio/flow-runner@0.16.0
  - @tapflowio/agent-core@0.16.0
  - @tapflowio/ios-agent@0.16.0
  - @tapflowio/android-agent@0.16.0
  - @tapflowio/relay@0.16.0

## 0.15.0

### Minor Changes

- Unify project state under a single `.tapflow/` root and harden Android build ingestion.

  - **Breaking — default data directory moved** from `.tapflow-data/` to `.tapflow/data/`, unifying all project state under one `.tapflow/` root (`data/` runtime, `flows/` committed, `artifacts/` screenshots). Existing installs keep working without action — a pinned `local.dataDir` is honored and a config-less default install keeps reading a pre-existing `.tapflow-data/`. Run `tapflow migrate data-dir` once to unify the layout (atomic rename, no data loss; repoints `local.dataDir` and updates `.gitignore`). Docker: remount your data volume at `/app/.tapflow/data`.
  - **Breaking — stricter APK ingestion.** `POST /api/v1/builds` now returns `400` for an `.apk` uploaded with `app_id` when the relay can't read the APK's package name (Android build-tools / `aapt` missing, or the archive is unreadable), instead of storing an unversioned build under that app. Install build-tools with `tapflow setup android`, or omit `app_id` to file the build separately.
  - Added `tapflow migrate data-dir`, an Android `build-tools` install in `tapflow setup android`, and an `aapt (build-tools)` check in `tapflow doctor`.
  - `tapflow flow run` writes failure screenshots to `.tapflow/artifacts/` by default, matching the `--artifacts` help text.
  - Fixed: an `.apk` with unreadable metadata is no longer merged into an unrelated app or false-promoted to platform `both`; `tapflow doctor` and the relay now share the same `aapt` search paths.

### Patch Changes

- Updated dependencies
  - @tapflowio/relay@0.15.0
  - @tapflowio/android-agent@0.15.0
  - @tapflowio/ios-agent@0.15.0
  - @tapflowio/agent-core@0.15.0
  - @tapflowio/flow-runner@0.15.0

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
  - @tapflowio/ios-agent@0.14.0
  - @tapflowio/android-agent@0.14.0
  - @tapflowio/relay@0.14.0
  - @tapflowio/flow-runner@0.14.0

## 0.13.0

### Minor Changes

- Outbound webhooks for build review-status changes

  The relay now POSTs to registered URLs when a build's review status transitions to `Done` or `Rejected`, so review outcomes can flow into Slack or the next CI step. Endpoints are registered at runtime via the REST API (`/api/v1/webhooks`, `builds:write` scope) or declared in `tapflow.config.json` (`webhooks`, with signing secrets read from env vars). Deliveries carry metadata only — never app binaries — and are HMAC-SHA256 signed (`X-Tapflow-Signature`) when a secret is set. Registration blocks loopback and cloud-metadata addresses.

### Patch Changes

- Updated dependencies
  - @tapflowio/relay@0.13.0
  - @tapflowio/android-agent@0.13.0
  - @tapflowio/ios-agent@0.13.0
  - @tapflowio/agent-core@0.13.0

## 0.12.0

### Patch Changes

- Updated dependencies
  - @tapflowio/relay@0.12.0
  - @tapflowio/ios-agent@0.12.0
  - @tapflowio/android-agent@0.12.0
  - @tapflowio/agent-core@0.12.0

## 0.11.1

### Patch Changes

- Patch js-yaml to 3.15.0 to address CVE-2026-53550, and bump the npm minor/patch dependency group.
- Updated dependencies
  - @tapflowio/ios-agent@0.11.1
  - @tapflowio/agent-core@0.11.1
  - @tapflowio/android-agent@0.11.1
  - @tapflowio/relay@0.11.1

## 0.11.0

### Minor Changes

- 0c2b82c: Simulator audio output (device → browser) is now **on by default** for both iOS and Android. Opt out with `TAPFLOW_AUDIO=off` — one env for both platforms (`agent start --ios/--android` already selects the platform). The no-degradation contract (audio yields to video) keeps the video path safe whether audio is on or off.

  **iOS**: simulator processes are host processes, so tapflow taps the whole simulator's process tree with a Core Audio process tap (macOS 14.2+) — app audio + WebKit `WebContent` (web audio, e.g. YouTube in Safari) + system sounds, with no device routing, no dylib injection, no host-output hijack, on any signed build. The tap stays current as processes spawn and start/stop audio (process-tree polling + a Core Audio process-object listener); each simulator is isolated (no cross-bleed); the sim's own volume is reflected; and the host (agent Mac) stays muted so audio goes only to the browser. The audio-capture permission is primed at `tapflow agent start` — re-run it if browser audio is silent.

  **Android**: emulator audio is captured over gRPC `streamAudio`. Unlike iOS, the emulator also plays to the host Mac (it has no host-output-only mute) — use the Mac's own volume to silence it.

  Capture normalizes to 44100/Stereo/S16 and rides the existing `CODEC_AUDIO` transport. The capture runs in a small signed helper (`audiotap-helper`, iOS) launched via LaunchServices so it holds its own one-time audio-recording grant.

### Patch Changes

- 3377bfe: Fix the package type entrypoint for npm consumers (#345). `exports.types` now points at the published `dist/*.d.ts` instead of `src/` — which isn't shipped in the tarball (`files` ships only `dist`/`bin`), so consumers couldn't resolve the package's types.

  The monorepo moves to **TypeScript project references** (each lib package gets `composite: true` + `references`, plus a root solution `tsconfig.json`). `typecheck`/`build` run via `tsc -b`, so workspace typecheck stays build-light (incremental, no manual dist build) while the published packages expose correct types from `dist`. No runtime or public API changes.

- d6da20c: Clarify the Android setup/doctor PATH refresh guidance when the SDK rc block already exists but the current shell has not loaded it.
- a0d3eac: Add a `tapflow doctor` check that warns when the default relay port 4000 is already occupied.
- Updated dependencies [2af1938]
- Updated dependencies [2af1938]
- Updated dependencies [6bd8ebe]
- Updated dependencies [0c2b82c]
- Updated dependencies [3377bfe]
  - @tapflowio/android-agent@0.11.0
  - @tapflowio/ios-agent@0.11.0
  - @tapflowio/agent-core@0.11.0
  - @tapflowio/relay@0.11.0

## 0.10.0

### Minor Changes

- Build review status is now decoupled from the storage deletion lifecycle (#258). Marking a build **Done** no longer schedules it for deletion — `status_label` is a pure review state, and purge keys off a new nullable `delete_after` timestamp instead of `completed_at`. Deletion is an explicit action via `POST /api/v1/builds/:id/schedule-deletion` (and `DELETE …/schedule-deletion` to cancel); the response and build payloads now include `delete_after`. Migration `012` adds the column and grandfathers builds already on the old `completed_at` clock (`delete_after = completed_at + TTL`) so upgrades keep reclaiming disk. The dashboard shows a deletion-countdown badge separate from the status column with explicit schedule/cancel actions.

### Patch Changes

- 9864d2d: Build-upload validation errors are now returned in English, matching the rest of the API (previously the `.app.zip` format, missing-`.app`-directory, and device-only-slice messages were Korean only). Internal code comments are unchanged.
- `tapflow setup` now reports per-step state — `found` / `created` / `repaired` — instead of a binary result, so you can see which prerequisites were already in place versus newly provisioned. Android SDK environment registration that was already present is now reported as `repaired` rather than `found`.
- c3ea54c: The iOS screen-capture helper now reports a `capture-wait` metric under `TAPFLOW_STREAM_METRICS=1` — the polling gap between an IOSurface change and when the frame is encoded, emitted as `info: capture-wait avg/max/n` per 150-sample window. Diagnostic only; capture behavior is unchanged.
- d1b36a9: The relay now runs a WebSocket heartbeat (ping/pong, 30s) over every socket and terminates one that misses a pong window, so dead agent/browser/stream sockets (Wi-Fi loss, sleep, cable pull) are detected promptly instead of lingering until the TCP timeout. Termination reuses the existing close cleanup, evicting stale sessions and clearing the duplicate "Stale" card.
- Updated dependencies
- Updated dependencies [9864d2d]
- Updated dependencies [c3ea54c]
- Updated dependencies [d1b36a9]
  - @tapflowio/relay@0.10.0
  - @tapflowio/ios-agent@0.10.0
  - @tapflowio/android-agent@0.10.0
  - @tapflowio/agent-core@0.10.0

## 0.9.2

### Patch Changes

- Wire TLS into the all-in-one `tapflow start` so LAN teammates get secure-context streaming (Smooth/WebCodecs) — previously only `relay start` served HTTPS. The co-located agent accepts the localhost `wss://` cert only, while external relays keep full verification.

  Include `--token` in the agent connect hint for remote relays, and unify the stream-quality tier label to "Smooth".

- Updated dependencies
  - @tapflowio/agent-core@0.9.2
  - @tapflowio/android-agent@0.9.2
  - @tapflowio/ios-agent@0.9.2
  - @tapflowio/relay@0.9.2

## 0.9.1

### Patch Changes

- The relay now loads `.tapflow-data/.env` before reading its config, so every secret can live in that file — not just DNS/ACME tokens. `JWT_SECRET`, the SMTP password, and the tunnel token are all picked up from `.env` now. Precedence is shell env > `.env` > config file (a shell variable still overrides the file). `TAPFLOW_DATA_DIR` is the one exception, since it decides where `.env` lives.
- Updated dependencies
  - @tapflowio/relay@0.9.1
  - @tapflowio/android-agent@0.9.1
  - @tapflowio/ios-agent@0.9.1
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
- Updated dependencies
- Updated dependencies [da68b9e]
- Updated dependencies [37f1aae]
  - @tapflowio/relay@0.9.0
  - @tapflowio/android-agent@0.9.0
  - @tapflowio/ios-agent@0.9.0
  - @tapflowio/agent-core@0.9.0

## 0.8.2

### Patch Changes

- 859f9e3: Harden the relay for public and proxied exposure:

  - A per-install JWT secret is generated and persisted automatically when `JWT_SECRET` is unset, replacing the shared development default.
  - Authentication endpoints apply rate limiting with exponential backoff.
  - Bootstrap (`auth/init`) is restricted to localhost — on headless servers, run `tapflow admin init` on the relay host.
  - New `TAPFLOW_TRUSTED_PROXIES` resolves the real client IP from `X-Forwarded-For` when the relay runs behind a same-host reverse proxy.

- Updated dependencies [859f9e3]
  - @tapflowio/relay@0.8.2
  - @tapflowio/android-agent@0.8.2
  - @tapflowio/ios-agent@0.8.2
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

- Updated dependencies [80f4d78]
- Updated dependencies [129b5b1]
- Updated dependencies [6e4801a]
  - @tapflowio/ios-agent@0.8.1
  - @tapflowio/relay@0.8.1
  - @tapflowio/agent-core@0.8.1
  - @tapflowio/android-agent@0.8.1

## 0.8.1-next.0

### Patch Changes

- Updated dependencies [80f4d78]
- Updated dependencies [129b5b1]
  - @tapflowio/ios-agent@0.8.1-next.0
  - @tapflowio/relay@0.8.1-next.0
  - @tapflowio/android-agent@0.8.1-next.0
  - @tapflowio/agent-core@0.8.1-next.0

## 0.8.0

### Minor Changes

- 2552e53: feat(cli): add `tapflow doctor --json` and diagnose adb installed-but-not-in-PATH

  - `tapflow doctor --json` emits machine-readable `{ ok, common, ios, android }` with no ANSI color, exiting 1 on failure — usable from CI and automation without screen-scraping.
  - `doctor` now detects adb present in a standard SDK location (`$ANDROID_HOME`, `$ANDROID_SDK_ROOT`, `~/Library/Android/sdk`, `~/Android/Sdk`) but missing from PATH, instead of silently dropping the entire Android section. It surfaces an `adb (not in PATH)` warning hinting `tapflow setup android`.

- 5bd3381: fix(cli): `doctor` shows Android even without adb, and adds `doctor [platform]`

  `tapflow doctor` no longer hides the Android section when adb is not found — it surfaces an `adb not found → tapflow setup android` warning so people setting up an Android-only agent can still diagnose it. Added `tapflow doctor ios|android` to check a single platform (mirrors `tapflow setup [platform]`); omit the argument to check all.

- 3991d68: feat(cli): setup android bootstraps a self-contained SDK (JDK + cmdline-tools), no Android Studio

  `tapflow setup android` no longer relies on Android Studio (whose `.app` install doesn't include the SDK, breaking unattended setup). Instead it builds a self-contained SDK at `~/Library/Android/sdk`:

  - installs a JDK via Temurin when missing (required by sdkmanager)
  - bootstraps `cmdline-tools;latest` + `platform-tools` + `emulator` + a `google_apis` system image into the SDK with `sdkmanager --sdk_root`, auto-accepting licenses
  - registers `ANDROID_HOME` and platform-tools/emulator on PATH
  - creates the form-factor AVD set with the SDK's own avdmanager

  Because cmdline-tools live inside the SDK, the avdmanager resolves the SDK root automatically — fixing the "Valid system image paths are: null" failure caused by a brew/SDK path split. Verified end-to-end on a clean Mac.

- 78743d4: feat(cli): add `tapflow setup android` — guided Android environment setup

  `tapflow doctor` diagnoses problems; `tapflow setup android` fixes them. It walks through the required Android dependencies and applies fixes where safe:

  - **Homebrew** — checks `which brew`, prints the install URL if missing (cannot auto-install).
  - **adb** — if present in PATH it passes; if found in a standard SDK location but missing from PATH it registers the `platform-tools` directory in your shell rc (`.zshrc`/`.bashrc`) inside an idempotent marker block; if absent it runs `brew install android-platform-tools`.
  - **Android Studio** — checks `/Applications/Android Studio.app`; since the cask is large (~1GB+) it asks for confirmation before `brew install --cask android-studio`, and skips with guidance in non-interactive shells.
  - **Emulator** — reports running emulators and hints how to start an AVD.

  Each step is idempotent — re-running on a configured machine prints ✓ and makes no changes.

- e21902e: feat(cli): `tapflow setup` can install Homebrew after confirmation

  When Homebrew is missing, `tapflow setup android` (and upcoming `setup ios`) now offers to install it via the official script after an explicit confirmation prompt, instead of only printing the install URL. In non-interactive shells it still just prints guidance — no remote script runs without consent. This makes Homebrew the shared first step for all platform setups.

- 64d9a59: feat(cli): add `tapflow setup ios` and unify the setup command

  `tapflow setup ios` guides iOS environment setup: Homebrew → Xcode → Xcode activation → Simulator.

  - **Xcode** — since Xcode is App-Store-only, an interactive flow opens the App Store and waits for you to finish installing, then re-checks. Non-interactive shells print the App Store link instead.
  - **Xcode activation** — detects the "installed but not usable" case (active developer dir on CommandLineTools, missing license, or first-launch) and prints the exact `sudo xcode-select -s …` / `xcodebuild -license accept` / `-runFirstLaunch` commands (these need sudo, so setup guides rather than auto-runs them).
  - **Simulator** — boots the first available simulator if none is running.

  The `setup` command now takes an optional platform: `tapflow setup ios`, `tapflow setup android`, or `tapflow setup` to auto-detect and run every supported platform (iOS on macOS, Android when adb is found).

  Closes #144 (and completes #142 together with `setup android`).

- 3b5b28e: feat(cli): setup completes in one run; doctor reflects on-demand boot

  `tapflow setup` is now an end-to-end interactive wizard instead of stopping to print manual commands:

  - runs sudo steps directly after confirmation (`xcode-select -s`, `xcodebuild -license accept`, `-runFirstLaunch`) — no more "run this and re-run setup" loop.
  - iOS: downloads the simulator runtime when no device exists.
  - Android: when no AVD exists, installs a `google_apis` system image once and creates a set of 4 AVDs across form factors (compact / phone / large / tablet) so the device list is comparable to iOS. Device ids are chosen per-environment from candidates; ABI matches the host arch.
  - no longer boots devices — relay boots on-demand when a QA Session connects, so setup only ensures a bootable device/AVD exists.
  - `tapflow setup` (no argument) offers to set up Android even when adb isn't found, and ends with a `SETUP COMPLETE` / `SETUP INCOMPLETE` summary banner (per-platform ready state).

  `tapflow doctor` now passes when a simulator device or AVD _exists_ (any state) rather than requiring a _running_ one, matching the on-demand boot model.

### Patch Changes

- 4f957e1: fix(cli): doctor reports missing adb as a failure, consistent with Xcode

  `tapflow doctor` now marks a missing adb as a failure (✗) — the same as a missing Xcode — instead of a warning, so a clean machine shows its checks uniformly. `tapflow setup android` resolves it.

- 629741f: fix(cli): doctor AVD is a failure (not a warning) when the SDK/emulator is absent

  On a clean machine, `tapflow doctor` showed Android SDK/adb as ✗ but AVD as ⚠. AVD now mirrors iOS Simulator: a missing SDK/emulator is a failure (✗, `tapflow setup android`), while a present emulator with no AVD stays a warning (⚠). The emulator is resolved from the SDK directory.

- a593b9a: fix(cli): doctor no longer triggers the macOS "install Command Line Tools" popup

  On a Mac without Xcode, `tapflow doctor` called `xcodebuild`/`xcrun`, which makes macOS pop up the Command Line Tools installer. doctor now checks for `/Applications/Xcode.app` first (no popup) and only invokes those tools when Xcode is present — otherwise it reports "Install Xcode / run tapflow setup ios" directly.

- fc98ebd: feat(cli): setup highlights "open a new terminal" after registering ANDROID_HOME/PATH

  When `tapflow setup android` adds `ANDROID_HOME`/PATH to your shell rc, the current shell doesn't pick them up — so running `tapflow doctor` right away showed confusing adb/AVD warnings. setup now prints a clear "open a new terminal (or run `exec zsh`), then `tapflow doctor`" note after the summary banner, only when the env was just registered.

  - @tapflowio/agent-core@0.8.0
  - @tapflowio/ios-agent@0.8.0
  - @tapflowio/android-agent@0.8.0
  - @tapflowio/relay@0.8.0

## 0.8.0-next.4

### Patch Changes

- a593b9a: fix(cli): doctor no longer triggers the macOS "install Command Line Tools" popup

  On a Mac without Xcode, `tapflow doctor` called `xcodebuild`/`xcrun`, which makes macOS pop up the Command Line Tools installer. doctor now checks for `/Applications/Xcode.app` first (no popup) and only invokes those tools when Xcode is present — otherwise it reports "Install Xcode / run tapflow setup ios" directly.

  - @tapflowio/agent-core@0.8.0-next.4
  - @tapflowio/ios-agent@0.8.0-next.4
  - @tapflowio/android-agent@0.8.0-next.4
  - @tapflowio/relay@0.8.0-next.4

## 0.8.0-next.3

### Patch Changes

- 629741f: fix(cli): doctor AVD is a failure (not a warning) when the SDK/emulator is absent

  On a clean machine, `tapflow doctor` showed Android SDK/adb as ✗ but AVD as ⚠. AVD now mirrors iOS Simulator: a missing SDK/emulator is a failure (✗, `tapflow setup android`), while a present emulator with no AVD stays a warning (⚠). The emulator is resolved from the SDK directory.

- fc98ebd: feat(cli): setup highlights "open a new terminal" after registering ANDROID_HOME/PATH

  When `tapflow setup android` adds `ANDROID_HOME`/PATH to your shell rc, the current shell doesn't pick them up — so running `tapflow doctor` right away showed confusing adb/AVD warnings. setup now prints a clear "open a new terminal (or run `exec zsh`), then `tapflow doctor`" note after the summary banner, only when the env was just registered.

  - @tapflowio/agent-core@0.8.0-next.3
  - @tapflowio/ios-agent@0.8.0-next.3
  - @tapflowio/android-agent@0.8.0-next.3
  - @tapflowio/relay@0.8.0-next.3

## 0.8.0-next.2

### Minor Changes

- 3991d68: feat(cli): setup android bootstraps a self-contained SDK (JDK + cmdline-tools), no Android Studio

  `tapflow setup android` no longer relies on Android Studio (whose `.app` install doesn't include the SDK, breaking unattended setup). Instead it builds a self-contained SDK at `~/Library/Android/sdk`:

  - installs a JDK via Temurin when missing (required by sdkmanager)
  - bootstraps `cmdline-tools;latest` + `platform-tools` + `emulator` + a `google_apis` system image into the SDK with `sdkmanager --sdk_root`, auto-accepting licenses
  - registers `ANDROID_HOME` and platform-tools/emulator on PATH
  - creates the form-factor AVD set with the SDK's own avdmanager

  Because cmdline-tools live inside the SDK, the avdmanager resolves the SDK root automatically — fixing the "Valid system image paths are: null" failure caused by a brew/SDK path split. Verified end-to-end on a clean Mac.

### Patch Changes

- 4f957e1: fix(cli): doctor reports missing adb as a failure, consistent with Xcode

  `tapflow doctor` now marks a missing adb as a failure (✗) — the same as a missing Xcode — instead of a warning, so a clean machine shows its checks uniformly. `tapflow setup android` resolves it.

  - @tapflowio/agent-core@0.8.0-next.2
  - @tapflowio/ios-agent@0.8.0-next.2
  - @tapflowio/android-agent@0.8.0-next.2
  - @tapflowio/relay@0.8.0-next.2

## 0.8.0-next.1

### Minor Changes

- 5bd3381: fix(cli): `doctor` shows Android even without adb, and adds `doctor [platform]`

  `tapflow doctor` no longer hides the Android section when adb is not found — it surfaces an `adb not found → tapflow setup android` warning so people setting up an Android-only agent can still diagnose it. Added `tapflow doctor ios|android` to check a single platform (mirrors `tapflow setup [platform]`); omit the argument to check all.

- 3b5b28e: feat(cli): setup completes in one run; doctor reflects on-demand boot

  `tapflow setup` is now an end-to-end interactive wizard instead of stopping to print manual commands:

  - runs sudo steps directly after confirmation (`xcode-select -s`, `xcodebuild -license accept`, `-runFirstLaunch`) — no more "run this and re-run setup" loop.
  - iOS: downloads the simulator runtime when no device exists.
  - Android: when no AVD exists, installs a `google_apis` system image once and creates a set of 4 AVDs across form factors (compact / phone / large / tablet) so the device list is comparable to iOS. Device ids are chosen per-environment from candidates; ABI matches the host arch.
  - no longer boots devices — relay boots on-demand when a QA Session connects, so setup only ensures a bootable device/AVD exists.
  - `tapflow setup` (no argument) offers to set up Android even when adb isn't found, and ends with a `SETUP COMPLETE` / `SETUP INCOMPLETE` summary banner (per-platform ready state).

  `tapflow doctor` now passes when a simulator device or AVD _exists_ (any state) rather than requiring a _running_ one, matching the on-demand boot model.

### Patch Changes

- @tapflowio/agent-core@0.8.0-next.1
- @tapflowio/ios-agent@0.8.0-next.1
- @tapflowio/android-agent@0.8.0-next.1
- @tapflowio/relay@0.8.0-next.1

## 0.8.0-next.0

### Minor Changes

- 2552e53: feat(cli): add `tapflow doctor --json` and diagnose adb installed-but-not-in-PATH

  - `tapflow doctor --json` emits machine-readable `{ ok, common, ios, android }` with no ANSI color, exiting 1 on failure — usable from CI and automation without screen-scraping.
  - `doctor` now detects adb present in a standard SDK location (`$ANDROID_HOME`, `$ANDROID_SDK_ROOT`, `~/Library/Android/sdk`, `~/Android/Sdk`) but missing from PATH, instead of silently dropping the entire Android section. It surfaces an `adb (not in PATH)` warning hinting `tapflow setup android`.

- 78743d4: feat(cli): add `tapflow setup android` — guided Android environment setup

  `tapflow doctor` diagnoses problems; `tapflow setup android` fixes them. It walks through the required Android dependencies and applies fixes where safe:

  - **Homebrew** — checks `which brew`, prints the install URL if missing (cannot auto-install).
  - **adb** — if present in PATH it passes; if found in a standard SDK location but missing from PATH it registers the `platform-tools` directory in your shell rc (`.zshrc`/`.bashrc`) inside an idempotent marker block; if absent it runs `brew install android-platform-tools`.
  - **Android Studio** — checks `/Applications/Android Studio.app`; since the cask is large (~1GB+) it asks for confirmation before `brew install --cask android-studio`, and skips with guidance in non-interactive shells.
  - **Emulator** — reports running emulators and hints how to start an AVD.

  Each step is idempotent — re-running on a configured machine prints ✓ and makes no changes.

- e21902e: feat(cli): `tapflow setup` can install Homebrew after confirmation

  When Homebrew is missing, `tapflow setup android` (and upcoming `setup ios`) now offers to install it via the official script after an explicit confirmation prompt, instead of only printing the install URL. In non-interactive shells it still just prints guidance — no remote script runs without consent. This makes Homebrew the shared first step for all platform setups.

- 64d9a59: feat(cli): add `tapflow setup ios` and unify the setup command

  `tapflow setup ios` guides iOS environment setup: Homebrew → Xcode → Xcode activation → Simulator.

  - **Xcode** — since Xcode is App-Store-only, an interactive flow opens the App Store and waits for you to finish installing, then re-checks. Non-interactive shells print the App Store link instead.
  - **Xcode activation** — detects the "installed but not usable" case (active developer dir on CommandLineTools, missing license, or first-launch) and prints the exact `sudo xcode-select -s …` / `xcodebuild -license accept` / `-runFirstLaunch` commands (these need sudo, so setup guides rather than auto-runs them).
  - **Simulator** — boots the first available simulator if none is running.

  The `setup` command now takes an optional platform: `tapflow setup ios`, `tapflow setup android`, or `tapflow setup` to auto-detect and run every supported platform (iOS on macOS, Android when adb is found).

  Closes #144 (and completes #142 together with `setup android`).

### Patch Changes

- @tapflowio/agent-core@0.8.0-next.0
- @tapflowio/ios-agent@0.8.0-next.0
- @tapflowio/android-agent@0.8.0-next.0
- @tapflowio/relay@0.8.0-next.0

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
  - @tapflowio/ios-agent@0.7.0
  - @tapflowio/android-agent@0.7.0
  - @tapflowio/relay@0.7.0

## 0.6.1

### Patch Changes

- Updated dependencies
  - @tapflowio/android-agent@0.6.1
  - @tapflowio/agent-core@0.6.1
  - @tapflowio/ios-agent@0.6.1
  - @tapflowio/relay@0.6.1

## 0.6.0

### Patch Changes

- Updated dependencies
  - @tapflowio/agent-core@0.6.0
  - @tapflowio/android-agent@0.6.0
  - @tapflowio/ios-agent@0.6.0
  - @tapflowio/relay@0.6.0

## 0.5.1

### Patch Changes

- Updated dependencies [c469362]
  - @tapflowio/android-agent@0.5.1
  - @tapflowio/agent-core@0.5.1
  - @tapflowio/ios-agent@0.5.1
  - @tapflowio/relay@0.5.1

## 0.5.0

### Minor Changes

- H.264 streaming pipeline with automatic codec negotiation.

  - iOS streams H.264 by default (VideoToolbox encoder), cutting bandwidth ~10× vs JPEG (~16–27 KB/frame vs ~235 KB) for noticeably lower latency. Android streaming moves to a runtime decoder layer.
  - The browser advertises its decode capability (`acceptH264`) at boot; the agent picks H.264 only when the client can decode it, otherwise falls back to JPEG — no black screens on older browsers.
  - Tiered browser decoders: HTTPS → WebCodecs, plain-HTTP LAN → WASM (tinyh264), both WebGL2-rendered.

  Backward compatible: the envelope codec/keyframe marker reuses a previously zero flag byte, so older clients read frames as JPEG and the relay forwards payloads untouched. Agents without `acceptH264` (version skew) default to JPEG. Opt out of H.264 anytime with `TAPFLOW_IOS_CODEC=jpeg`.

- 267447c: feat(cli): `tapflow start` now reads the tunnel config from `tapflow.config.json` and prints the public URL in the startup banner.

  Previously only `tapflow relay start` brought up the tunnel (Tailscale/rathole). Now the local all-in-one `tapflow start` starts the tunnel too, auto-detecting the Tailscale MagicDNS hostname (or tailnet IP) and showing a `Public :` URL in the banner. Tunnel startup logic was consolidated into `lib/tunnel-runner.ts`.

### Patch Changes

- Updated dependencies
  - @tapflowio/agent-core@0.5.0
  - @tapflowio/ios-agent@0.5.0
  - @tapflowio/relay@0.5.0
  - @tapflowio/android-agent@0.5.0

## 0.4.1

### Patch Changes

- 17b8615: fix: path traversal in /uploads/ and unauthenticated WebSocket access
- Updated dependencies [17b8615]
  - @tapflowio/agent-core@0.4.1
  - @tapflowio/ios-agent@0.4.1
  - @tapflowio/android-agent@0.4.1
  - @tapflowio/relay@0.4.1

## 0.4.0

### Minor Changes

- feat!: tapflow init redesign, Tailscale tunnel, web onboarding, and UX improvements

### Patch Changes

- Updated dependencies
  - @tapflowio/agent-core@0.4.0
  - @tapflowio/ios-agent@0.4.0
  - @tapflowio/android-agent@0.4.0
  - @tapflowio/relay@0.4.0

## 0.3.1

### Patch Changes

- Fix mcp-server release: add publishConfig for experimental tag and public access
- Updated dependencies
  - @tapflowio/agent-core@0.3.1
  - @tapflowio/ios-agent@0.3.1
  - @tapflowio/android-agent@0.3.1
  - @tapflowio/relay@0.3.1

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
  - @tapflowio/ios-agent@0.3.0
  - @tapflowio/android-agent@0.3.0
  - @tapflowio/relay@0.3.0

## 0.2.2

### Patch Changes

- Updated dependencies [306d859]
  - @tapflowio/relay@0.2.2
  - @tapflowio/android-agent@0.2.2
  - @tapflowio/ios-agent@0.2.2
  - @tapflowio/agent-core@0.2.2

## 0.2.1

### Patch Changes

- fix: WebSocket backpressure, Android pinch via scrcpy multi-touch, dashboard skeleton visibility
- Updated dependencies
  - @tapflowio/agent-core@0.2.1
  - @tapflowio/relay@0.2.1
  - @tapflowio/ios-agent@0.2.1
  - @tapflowio/android-agent@0.2.1

## 0.2.0

### Minor Changes

- Add typed errors, CLI install banner, and dashboard toast feedback

  - **typed errors** (`agent-core`): `ValidationError`, `PlatformError`, `AuthError` exported from `@tapflowio/agent-core`; key runtime throw sites updated for typed `instanceof` handling (#63)
  - **CLI install banner**: `postinstall` prints success banner after global npm install (suppressed in CI / non-TTY / local workspace); `tapflow` with no args shows version banner and quick-start commands (#90)
  - **dashboard toast feedback**: sonner toasts on all key mutation flows — token create/revoke/copy, workspace/profile/password/app settings, app creation, build upload; `confirm()` replaced with `AlertDialog`; `toast.promise` for upload progress (#91)

### Patch Changes

- Updated dependencies
  - @tapflowio/agent-core@0.2.0
  - @tapflowio/ios-agent@0.2.0
  - @tapflowio/android-agent@0.2.0
  - @tapflowio/relay@0.2.0

## 0.1.0

### Patch Changes

- a27f220: fix(ci): use --tag alpha for changeset publish in pre mode
- f13bd85: **Breaking change**: default `dataDir` renamed from `.tapflow` to `.tapflow-data`.

  If you have an existing `.tapflow/` directory, either rename it to `.tapflow-data/` or set `dataDir: ".tapflow"` in `tapflow.config.json` to keep using the old path.

- Updated dependencies [f13bd85]
  - @tapflowio/relay@0.1.0
  - @tapflowio/android-agent@0.1.0
  - @tapflowio/ios-agent@0.1.0
  - @tapflowio/agent-core@0.1.0

## 0.1.0-alpha.8

### Patch Changes

- fix(ci): use --tag alpha for changeset publish in pre mode
  - @tapflowio/agent-core@0.1.0-alpha.8
  - @tapflowio/ios-agent@0.1.0-alpha.8
  - @tapflowio/android-agent@0.1.0-alpha.8
  - @tapflowio/relay@0.1.0-alpha.8

## 0.1.0-alpha.7

### Patch Changes

- f13bd85: **Breaking change**: default `dataDir` renamed from `.tapflow` to `.tapflow-data`.

  If you have an existing `.tapflow/` directory, either rename it to `.tapflow-data/` or set `dataDir: ".tapflow"` in `tapflow.config.json` to keep using the old path.

- Updated dependencies [f13bd85]
  - @tapflowio/relay@0.1.0-alpha.7
  - @tapflowio/android-agent@0.1.0-alpha.7
  - @tapflowio/ios-agent@0.1.0-alpha.7
  - @tapflowio/agent-core@0.1.0-alpha.7

## 0.1.0-alpha.2

### Patch Changes

- fix(release): correct build filter name for CLI package and add npm README thumbnail
  - @tapflowio/agent-core@0.1.0-alpha.2
  - @tapflowio/ios-agent@0.1.0-alpha.2
  - @tapflowio/android-agent@0.1.0-alpha.2
  - @tapflowio/relay@0.1.0-alpha.2
