---
title: CLI Reference
description: "Every tapflow CLI command and flag: doctor, setup, init, admin init, start, relay start, agent start, devices, boot, reset, status, logs, build upload, build latest, flow run, flow import, token and the migrate commands, with defaults and exit codes."
---

# CLI Reference

Every `tapflow` command, its options and defaults, what it prints when it stops, and its exit codes. For the order a first install runs them in, see [Quick Start](/get-started/quick-start). Every command also takes `--help` and `--version`.

## Installation

::: code-group

```sh [npm]
npm install -g tapflow
```

```sh [yarn]
yarn global add tapflow
```

```sh [pnpm]
pnpm add -g tapflow
```

:::

To update:

```sh
npm update -g tapflow
```

If you installed with pnpm, run `pnpm add -g tapflow@latest` instead.

## Which relay a command connects to {#relay-address}

Commands that talk to a relay do not all pick its address the same way. `--relay` always takes precedence. Without it:

| Command | Address used |
|---|---|
| `agent start`, `status`, `admin init` | `relay.url` from `tapflow.config.json` (`TAPFLOW_RELAY_URL` overrides it), else this machine at `local.port` (4000 by default) |
| `logs` | This machine at `local.port`. `relay.url` is not read. |
| `build upload`, `build latest`, `flow run` | `ws://localhost:4000`. Neither `relay.url` nor `TAPFLOW_RELAY_URL` is read. |
| `token set`, `token status` | `TAPFLOW_RELAY_URL`, else `ws://localhost:4000`. `relay.url` is not read. |

`status` uses `wss://` for this machine when the config has a `tls` section. `admin init` and `logs` turn a `ws://` address into `http://` and `wss://` into `https://`. When they fall back to this machine (`logs` always does; `admin init` only without `relay.url`), the address is `https://localhost:<port>` if the config has a `tls` section and `http://localhost:<port>` otherwise.

## `tapflow doctor`

Check whether this machine can run tapflow. Omit the platform to check iOS (on macOS) and Android, or pass `ios` or `android` to check one.

```sh
tapflow doctor
tapflow doctor ios
tapflow doctor android
```

| Option | Description |
|--------|-------------|
| `[platform]` | `ios` or `android`. Omitted, iOS is checked on macOS only and Android always. |
| `--json` | Print `{ ok, common, ios, android }` as JSON with no colors. A platform that was not checked is `null`. |

A simulator or AVD does not need to be booted for these checks; it is booted when a session needs it.

- **Common**: the Node.js version (22.14 or later, or 23.6 or later on Node.js 23), and whether port 4000 is free. The port check looks at 4000 whatever `local.port` is, and fails when the port is already in use, by a running relay too.
- **iOS** (macOS only): Xcode, `xcrun simctl`, a simulator, the network filter, the network hook, the network hook's symbols, and Lean mode. When Xcode is missing or not selected, only Xcode, the network filter and the network hook are checked. On another OS, `tapflow doctor ios` prints one warning, `iOS testing requires macOS.`
- **Android**: the Android SDK, adb, aapt (build-tools), an AVD, and Lean mode. A missing SDK is a failure; a missing AVD is a warning.

The network filter is the extension [iOS network control](/testing/network-control) needs. Its lines are warnings, because a session works without it. The **Network filter** line says whether it is installed, approved and switched on. Once it is installed and approved, a second line, **Network filter version**, compares the app in `/Applications` and the extension inside it with the versions this tapflow carries and names the one that is out of date. A replaced extension keeps running its old version until the Mac restarts, and the version line then says it is waiting for a restart. Installing, approving and recovering the filter is in [iOS network extension](/operate/network-extension).

The network hook is the library tapflow injects into an app to take it offline. When it is missing, the app still starts with no error, but the network control keeps asking you to launch the app through tapflow even after you have. The hook comes with tapflow, so a missing hook means the install is damaged: reinstall tapflow. It is a warning too.

Exits with `1` when any check fails. A check that only warns does not count as a failure. `--json` exits the same way.

The fix for each failing check is in [`tapflow doctor` failures](/troubleshooting/install-and-agents#tapflow-doctor-failures). See [Environment Setup](/operate/environment-setup) for the full workflow.


## `tapflow setup`

Install what a platform needs on this machine. Omit the platform to detect it, or pass `ios` or `android`.

```sh
tapflow setup
tapflow setup ios
tapflow setup android
```

| Option | Description |
|--------|-------------|
| `[platform]` | `ios` or `android`. Omitted: iOS on macOS, Android when `adb` is found. On macOS, Linux or Windows without `adb`, an interactive terminal is asked whether to set up Android too. |

Setup asks before installing Homebrew, the JDK, an iOS simulator runtime and the network filter, before the Xcode steps that need sudo, before requesting audio permission, before installing the Android SDK on Linux or Windows, and before creating Android emulators, and installs only in an interactive terminal (stdin and stdout both terminals). On macOS the Android SDK tools and packages are installed without asking, and their licenses accepted. Anywhere else it installs nothing and lists what is missing. On macOS it installs Homebrew first when it is missing; Linux and Windows do not use Homebrew.

- **iOS**: opens the App Store page for Xcode and waits, then selects Xcode, accepts the license and runs its first launch (`sudo`), downloads an iOS simulator runtime, asks for the audio recording permission, and installs the network filter.
- **Android on macOS**: installs a JDK, installs an SDK at `~/Library/Android/sdk` (command-line tools, platform-tools, the emulator and a system image, without Android Studio), and creates the AVDs `tapflow-compact`, `tapflow-phone`, `tapflow-large` and `tapflow-tablet`. When any AVD already exists, it creates none.
- **Android on Linux**: installs a JDK and puts the SDK at `ANDROID_HOME`, `ANDROID_SDK_ROOT`, or `~/Android/Sdk` when neither is set. An existing SDK gets only the packages it is missing. If you have AVDs of your own and no `tapflow-*` AVD, it creates none; if some `tapflow-*` AVDs exist, it offers to create the missing ones. After asking, it adds `ANDROID_HOME` and the SDK's tool folders to `~/.bashrc` or `~/.zshrc` when your shell is bash or zsh; for another shell it prints the lines to add by hand. Setup ends by checking KVM hardware acceleration. `unzip` is needed to extract the command-line tools. It needs an x64 host: Google's Android SDK does not ship an emulator package for Linux arm64, so setup stops on arm64 unless the emulator is already installed, and the AVDs use an `x86_64` system image.
- **Android on Windows**: the SDK goes to `%LOCALAPPDATA%\Android\Sdk`, or to `ANDROID_HOME` or `ANDROID_SDK_ROOT` when one is set, and an SDK already there gets only the packages it is missing. Setup adds `ANDROID_HOME` and the SDK's tool folders to your user environment, leaves `%VARIABLE%` entries in your user PATH as they are, and says what to set by hand if writing them fails. If you have AVDs of your own and no `tapflow-*` AVD, it creates none; if some `tapflow-*` AVDs exist, it offers to create the missing ones. It ends by saying whether the emulator has hardware acceleration. On Windows on Arm it says the emulator does not run there and downloads nothing.

The network filter is installed the same way as [`tapflow migrate net-filter`](#tapflow-migrate-net-filter), macOS approval included, after you agree to install it. Outside an interactive terminal it is not installed, and setup ends with `SETUP INCOMPLETE`. To install it later, or after declining, run that command.

On macOS and Linux, after setup sets `ANDROID_HOME` and adds the SDK's tool folders to `PATH`, open a new terminal (or run `exec $SHELL`) before `tapflow doctor`. On Windows, open a new terminal.

Exits with `0` when every step is ready, and with `1` when it prints `SETUP INCOMPLETE`. That is stricter than `doctor`: a step setup was asked to do and could not finish counts, even if `doctor` would only warn. When no platform is detected, it warns and exits with `0`.

See [Environment Setup](/operate/environment-setup) for the full workflow.


## `tapflow init`

Set up this machine's install directory: `~/.tapflow`, unless `TAPFLOW_HOME` or the current directory says otherwise ([Which install a command uses](/operate/configure#which-install-a-command-uses)). `init` creates the directory when it is missing and writes:

- `tapflow.config.json`.
- `AGENTS.md` and `CLAUDE.md`, which a coding agent reads (conditions below).
- `<data directory>/.env`, only when you choose a DNS provider for the certificate.

```sh
tapflow init
```

| Option | Description |
|--------|-------------|
| `--tunnel <provider>` | `tailscale` or `rathole`. Skips every question. |
| `--force` | Write a new `tapflow.config.json` over the existing one |

In an interactive terminal with no `--tunnel`, it asks for a tunnel. With no tunnel, it asks about streaming (HTTP or HTTPS) and, for HTTPS, where the certificate comes from. On macOS, or where `adb` is found, it also asks about Lean mode. The answers go to `tunnel`, `tls` and `agent.lean`. Outside an interactive terminal with no `--tunnel`, it writes a configuration with no tunnel. Every question is explained in [Configure tapflow](/operate/configure).

- `CLAUDE.md` is created only when the install directory is tapflow's own (such as `~/.tapflow`) and has none. When the install directory is your home directory, neither `AGENTS.md` nor `CLAUDE.md` is written.
- Running it again keeps the configuration and refreshes the tapflow section of `AGENTS.md` (`CONFIG KEPT`). `--force` writes a new configuration.
- `--tunnel` on an install that already has a configuration stops with `CONFIG EXISTS` and exits with `1`, because the configuration would be kept and the flag ignored. Add `--force` to write a new configuration with that tunnel. An unknown `--tunnel` value exits with `1` too.

Output on a new install with `--tunnel tailscale`:

```text
  ┌───────────────────────────────────────────────────────────────────────┐
  │  ✓  CONFIG CREATED                                                    │
  └───────────────────────────────────────────────────────────────────────┘
     Install dir: /Users/you/.tapflow (default)
     tapflow.config.json created.
     Tunnel: tailscale
     AGENTS.md created for your coding agent.
     CLAUDE.md created (imports AGENTS.md).
     Ask your coding agent about tapflow from here: cd /Users/you/.tapflow
     Next: tapflow start
```

Without a tunnel the `Tunnel:` line is left out. When `init` creates or updates a `.gitignore` in a git repository, a line saying so follows `tapflow.config.json created.`

To set up the install somewhere else:

```sh
TAPFLOW_HOME=/var/lib/tapflow tapflow init
```


## `tapflow admin init`

Create the first Admin account from the terminal, on a relay host where no browser is available. Otherwise create it on the dashboard's `/setup` page, which the dashboard opens on first launch.

```sh
tapflow admin init
```

| Option | Description |
|--------|-------------|
| `--relay <url>` | Relay URL. Default: [`relay.url`, else this machine](#relay-address). |

The relay must be running. The command asks for an email and a password of at least 8 characters, so it needs an interactive terminal; without one (in CI, for example) it exits with `1`.

The relay creates the first account only for a request from its own machine (localhost), so run the command on the relay host. A relay that refuses the request answers `403`, and the CLI then prints `Already initialized` even when the refusal was because the request came from another machine. On a relay host whose `relay.url` names another address, pass `--relay https://localhost:<port>` when the config has a `tls` section (the relay serves HTTPS only), and `--relay http://localhost:<port>` otherwise. The default address is `https://localhost:<port>` for a relay with a `tls` section, but only when `relay.url` is empty: a `relay.url` is always used as it is. Over a loopback address (`localhost`, `127.0.0.1` or `[::1]`) the command does not check the relay's certificate; any other address is checked. Do not use the relay's own domain from this machine: it is not this machine, so the relay refuses it. In a Docker container, which has no CLI, use [Create the first Admin account in a Docker container](/reference/configuration#create-the-first-admin-account-in-a-docker-container-tapflow-admin-email).

```text
◇  Admin email
│  admin@yourteam.com
│
◇  Password
│  ▪▪▪▪▪▪▪▪

  ✓  Creating admin account...

  ┌────────────────────────────────────────┐
  │  ✓  Admin account created              │
  └────────────────────────────────────────┘
     Email: admin@yourteam.com

  →  Open http://localhost:4000 to sign in
```

Exits with `1` when the relay cannot be reached or refuses, and with `0` when you cancel a prompt.


## `tapflow start`

Start the relay and the agent together on one machine. When no platform is available, it starts the relay alone.

```sh
tapflow start
```

| Option | Description |
|--------|-------------|
| `--platform <ios\|android\|all>` | Platforms to start. Default: every platform this machine can run. An unknown value stops with `UNKNOWN PLATFORM`. |
| `--device <name>` | Offer only the device whose name or ID matches exactly: an iOS simulator's name or UDID, an Android AVD's name or `avd:<AVD name>`. Default: every device. A device is booted when a session needs it. |

The agent connects to the relay on this machine at `local.port`. Unlike `agent start`, `start` does not check for another agent already running on this machine. It exits with `0` on Ctrl+C and `143` on `SIGTERM`.

::: info For team deployments
If the relay runs on a separate server, use `tapflow relay start` and `tapflow agent start` instead.
:::


## `tapflow relay start`

Start the relay only, for a relay on its own host.

```sh
tapflow relay start
```

| Option | Default | Description |
|--------|---------|-------------|
| `--port <n>` | `local.port` (4000 by default) | Port to listen on, 1–65535 |
| `--tunnel <provider>` | — | Only checked, never used to pick the tunnel: the `tunnel` section of `tapflow.config.json` picks it and starts it, with or without this flag. When you pass `--tunnel` with no `tunnel` section, or with a value other than `tailscale` or `rathole`, the command stops with `TUNNEL CONFIG ERROR`. |

With a `tunnel` section, the relay brings up that tunnel as it starts. Without `TAPFLOW_TUNNEL_TOKEN`, a `rathole` tunnel does not start: the relay warns and runs without it. With `tunnel.ssh`, tapflow installs the rathole server on the VPS when it is missing there and restarts it every time the relay starts.

When the tunnel is up, its public URL is printed in the banner (`Public :`). If the tunnel fails, the relay keeps running without it.

Exits with `1` when it cannot start (`INVALID CONFIG`, `TUNNEL CONFIG ERROR`, a port in use, a certificate it cannot load), and with `0` on Ctrl+C.

Every `tunnel` key, with examples, is in [Tunnel](/reference/configuration#tunnel), and the full setup is in [External access](/operate/external-access).


## `tapflow agent start`

Start the agent only and connect it to a relay. It does not start a relay.

```sh
tapflow agent start --relay ws://192.168.x.x:4000 --token tflw_pat_xxxxxxxx
```

| Option | Default | Description |
|--------|---------|-------------|
| `--relay <url>` | [`relay.url`, else this machine](#relay-address) | The relay's WebSocket address, starting with `ws://` or `wss://`. Any other scheme, including a `relay.url` written as `http://` or `https://`, stops with `INVALID CONFIG`. The default for this machine is `ws://` even when the relay serves HTTPS, so on such a relay pass `--relay wss://localhost:<port>`. |
| `--platform <ios\|android\|all>` | every available platform | iOS is available on macOS, Android wherever `adb` is on `PATH`. An unknown value stops with `UNKNOWN PLATFORM`. |
| `--device <name>` | all devices | Offer only the device whose name or ID matches exactly: an iOS simulator's name or UDID, an Android AVD's name or `avd:<AVD name>`. |
| `--token <pat>` | `TAPFLOW_AGENT_TOKEN` | An Agent-type token (scope `agent`), needed for any connection other than `localhost` on the relay host. The option wins over the variable. See [Connect to a relay on another host](/operate/agents#remote-relay-authentication). |

A machine runs one agent per platform. What stops it from starting:

| Banner | Cause |
|---|---|
| `AGENT ALREADY RUNNING` | An agent for the same platform is running on this machine. |
| `CLAIM LEFT BY ANOTHER ACCOUNT` | Another macOS account on this Mac left an agent claim behind. |
| `NO PLATFORM AVAILABLE` | Neither platform can run on this machine. |
| `<PLATFORM> CONNECTION FAILED` | The first platform could not connect. The banner gives the reason. |

Each of these exits with `1`. A platform that fails after another has connected is only a warning, and the connected one keeps running. The agent exits with `0` on Ctrl+C and `143` on `SIGTERM`. To keep it running, see [Start the agent](/operate/agents#start-the-agent).


## `tapflow devices`

List the simulators and emulators on this machine, booted and available. Always exits with `0`, including when there are none (`NO DEVICES FOUND`).

```sh
tapflow devices
```


## `tapflow boot`

Boot a simulator by name or UDID, or an emulator by AVD name. iOS simulators are searched first (on macOS), then Android AVDs, through the `emulator` on `PATH`.

```sh
# iOS
tapflow boot "iPhone 16 Pro"
tapflow boot 822F00B0-D9CF-4B78-8EDD-6322974E4079

# Android (AVD name)
tapflow boot Pixel_8
```

An Android AVD starts in the background; run `tapflow devices` to see when it is up. If the device is already booted, the command exits with `0`. A name that matches nothing stops with `DEVICE NOT FOUND` and exits with `1`. So does a simulator that fails to boot.

`tapflow boot` starts the device directly, without the agent, so the agent does not apply [Lean mode](/reference/configuration#lean-mode-agent) at that boot. Android apps that Lean mode disabled earlier stay disabled inside the emulator.


## `tapflow reset`

Shut down every iOS simulator and every Android emulator on this machine, including devices teammates are using in a session.

```sh
tapflow reset
```

It asks first (`[y/N]`). An answer starting with `y` goes ahead; anything else prints `Aborted.` It always exits with `0`.


## `tapflow status`

List the agents connected to the relay and their devices. A device in use is marked `◉` and counted in the active sessions. When an AI agent or a flow run is using it, the line also names the signed-in user and the client, such as `← ann@example.com (mcp)`. A client that connected on the relay host without signing in shows as `local`. A device a teammate is using is marked without a name.

```sh
tapflow status
```

| Option | Default | Description |
|--------|---------|-------------|
| `--relay <url>` | [`relay.url`, else this machine](#relay-address) | Relay WebSocket URL. On the relay host, pass `ws://localhost:<port>` (or `wss://localhost:<port>` for a relay that serves HTTPS) when `relay.url` names another address. |

`tapflow status` sends no token, so the relay answers it only over `localhost` on the relay host. A relay in Docker cannot answer it: the image has no CLI, and a CLI outside the container counts as another machine. Over a loopback `wss://` address (`localhost`, `127.0.0.1` or `[::1]`) it does not check the relay's certificate; any other address is checked. It gives up after 5 seconds with no answer and exits with `1`.

```text
  Connecting to ws://localhost:4000…

  ● agent  ◉ in use  ○ idle

  ● mac-mini-office.local  (iOS)
      ◉  iPhone 16 Pro  ← ann@example.com (mcp)
      ◉  iPhone 15
      ○  iPhone 14

  1 agent(s) · 3 device(s) · 2 active session(s)
```



## `tapflow logs`

Show the recent log entries the relay keeps in memory. Only some events go there; the relay's full output is in the terminal or service that runs it.

```sh
tapflow logs
```

| Option | Default | Description |
|--------|---------|-------------|
| `--relay <url>` | `http://localhost:<local.port>`, or `https://localhost:<local.port>` when the config has a `tls` section | The relay on this machine. Set it when the relay runs on another port. `relay.url` is not read. |
| `--lines <n>` | `100` | Number of entries to show, at most 500 |

The relay shows these entries only to its own host, so run the command there. On a relay that serves HTTPS it connects to `https://localhost:<port>` and, over a loopback address (`localhost`, `127.0.0.1` or `[::1]`), does not check the relay's certificate; any other address is checked. From another machine it gets `403`, and the CLI says what to run on the relay host instead. Under Docker, a CLI outside the container counts as another machine; use `docker compose logs relay`. Exits with `1` when the relay cannot be reached or refuses.

## `tapflow build upload`

Upload a build to the relay and print its ID, which `tapflow flow run --build` takes. The upload appears in [App Center](/testing/app-center) like any other.

```sh
RELAY=ws://192.168.0.10:4000
BUILD_ID=$(tapflow build upload MyApp.app.zip --relay "$RELAY" --label main)
tapflow flow run .tapflow/flows/*.yaml --relay "$RELAY" --build "$BUILD_ID"
```

Give both commands the same `--relay`, because an ID belongs to the relay the build was uploaded to. For a relay on this machine at port 4000, leave it out.

The file is an `.app.zip`, `.tar.gz` or `.tgz` with a simulator build for iOS, or an `.apk` for Android ([what CI can upload](/operate/ci-distribution#prerequisites)). Only the ID goes to standard output. Progress and errors go to standard error, so a script can keep the ID in a variable.

| Option | Default | Description |
|--------|---------|-------------|
| `--relay <url>` | `ws://localhost:4000` | Relay URL. Does not read `relay.url` or `TAPFLOW_RELAY_URL`. |
| `--token <token>` | `TAPFLOW_TOKEN`, then the [token file](/ai-agents/mcp-server#token-file) | An API-type token (`view, builds:write`) whose owner is not a Viewer. Required even for a relay on this machine. |
| `--label <text>` | — | A note on the build, such as its branch name. `build latest --label` finds the build by it. A label over 100 characters is cut. |
| `--status <status>` | — | The [review status](/testing/app-center#review-status) the build starts with: `Backlog`, `In Progress`, `Done` or `Rejected` |

Exits with `2` when the file cannot be read, there is no token, the relay cannot be reached or refuses the build, or an option is unknown, invalid or empty.

## `tapflow build latest`

Print the ID of the newest build on the relay that matches the options. Use it to run flows on a build another job uploaded, such as a nightly one.

```sh
tapflow build latest --platform ios --app com.example.app --label main
```

| Option | Default | Description |
|--------|---------|-------------|
| `--relay <url>`, `--token <token>` | as `build upload` | The relay to look on, and a token with the `builds:write` scope |
| `--platform <platform>` | — | Only `ios` or only `android` builds |
| `--app <id>` | — | Only builds of the app with this bundle ID or package name |
| `--label <text>` | — | Only builds whose label is exactly this. `main` does not match `main-2`. |
| `--status <status>` | — | Only builds with this review status now, such as `Done` for the most recently uploaded approved build |

When the matching builds belong to more than one app, or to one app on both platforms, it exits with `2` instead of choosing, and lists the `--platform` and `--app` values to choose from. Add `--platform` and `--app` in CI, so another app's upload cannot stop the job. It also exits with `2` when no build matches, there is no token, the relay cannot be reached or refuses the token, or an option is unknown, invalid or empty.

## `tapflow flow run`

Replay saved flow files with no AI model. How to write them is in the [Flow Reference](/automation/flows).

By default the run first resets the device it uses. On iOS that reset covers the keychain and some privacy permissions of every app on the device, not only yours, so on a device a person is using pass `--no-reset` ([what is reset](#flow-run-reset)).

```sh
tapflow flow run .tapflow/flows/login-smoke.yaml
```

| Option | Default | Description |
|--------|---------|-------------|
| `--relay <url>` | `ws://localhost:4000` | Relay WebSocket URL. Does not read `relay.url` or `TAPFLOW_RELAY_URL`. |
| `--token <token>` | `TAPFLOW_TOKEN`, then the [token file](/ai-agents/mcp-server#token-file) | Personal access token (PAT) for a remote relay. `view` is enough to run. Recording the run and checking which app `--build` is also need `builds:write`, which an API-type token (`view, builds:write`) has. |
| `--session <id>` | — | Target session ID (from the MCP server's `list_devices`). Use it when several devices share a name and `--device` cannot pick one. |
| `--device <name>` | — | Target device by name. Boots it when it is shut down. |
| `--build <id>` | — | Build under test. Installed before the run and launched by the `launchApp` step. |
| `--no-install` | — | Run without installing `--build`, to re-run against a build that is already installed |
| `--junit <path>` | — | Where to write a JUnit XML report |
| `--result <path>` | — | Where to write the exit code, run ID and link, and flow counts as JSON. See [Result file](#flow-run-result-file). |
| `--summary <path>` | — | Markdown file to add a table of the results to, such as `"$GITHUB_STEP_SUMMARY"`. See [Summary](#flow-run-summary). |
| `--dashboard-url <url>` | — | Address the dashboard opens at, for the link to the run's page. With it, the link is printed in CI too. |
| `--artifacts <dir>` | `.tapflow/artifacts` | Directory for failure screenshots |
| `--timeout <seconds>` | `10` | Default wait per selector (seconds, at most 2147483.647) |
| `--service-tier <tier>` | the agent's setting | Background services the device boots with: `stock` (all on), `lean`, or `slim` (almost all off). A device running on another tier is restarted. iOS 18.5 and later; no effect on Android or on older runtimes. See [Service tiers](#flow-run-service-tier). |
| `--keep <features>` | — | Features to keep on under `--service-tier` (comma-separated), such as `push,photos` |
| `--admission-timeout <seconds>` | `600` | Longest wait for each device the run takes, while another device boots on the same Mac, the Mac is critically short of memory, every automation device the Mac allows is in use, or it is over its CPU or memory limit (seconds). Past it, a run without `--parallel` stops with exit code `2`. In a `--parallel` run, only that device's share stops; the other devices can still run its flows, and the exit code comes from the flows' results. |
| `--no-record` | — | Do not record this run on the relay |
| `--no-reset` | — | Skip the reset before the run. Installing the build still replaces the app and its data, and a different service tier still restarts the device. See [Device reset](#flow-run-reset). |
| `--include-tags <tags>` | — | Run only flows tagged with at least one of these (comma-separated) |
| `--exclude-tags <tags>` | — | Skip flows tagged with any of these (comma-separated). Wins over `--include-tags`. |
| `--parallel <n>` | — | Share the flows across up to `n` devices (1–16) the relay chooses. See [Parallel runs](#flow-run-parallel). |
| `--platform <platform>` | — | The platform of a `--parallel` run without `--build`: `ios` or `android` |
| `--retries <n>` | `0` | Run a flow that failed on the app again, up to `n` times (0–3). A flow that then passes is reported as flaky. See [Retrying a failed flow](/automation/flows#retries). |
| `--fail-on-flaky` | — | Exit with `1` when a flow passed only on a retry. Needs `--retries`. |
| `--secret <name>` | — | An environment variable an `inputText: { secret: NAME }` step may type. Repeat it for each. See [Secrets](/automation/flows#secrets). |

Without `--parallel`, `--session` or `--device`, it uses the booted device when exactly one is booted. With none booted, or more than one, it stops with an environment error.

### Service tiers {#flow-run-service-tier}

`--service-tier slim` boots the device with almost every background service off, so its boot takes less CPU from the other sessions on the same Mac. It also turns off push, StoreKit, Wallet, photos, contacts, widgets, Spotlight and on-device models, so name what your app needs with `--keep`: `push`, `storekit`, `app-store`, `universal-links`, `spotlight`, `siri`, `icloud`, `keychain-sync`, `contacts`, `calendar`, `reminders`, `mail`, `photos`, `health`, `homekit`, `imessage`, `widgets`, `wallet`, `maps`, `weather`, `news`, `game-center`, `find-my`, `screen-time`. A device running on another tier is restarted with the tier you ask for. Without the option, the device boots as the agent is set (`agent.lean`), the same as when a person picks it.

### Device reset {#flow-run-reset}

Before the flows run, the device is reset so a run does not start from the state an earlier run left. On iOS, the build the run installs is uninstalled first when the relay can say which app it is (a token with `builds:write`), which also removes its notification and privacy permissions. The apps the flows name in `appId`, and the build under `--no-install` (which is not uninstalled), have their data cleared. When the relay cannot say which app the build is, the build is cleared only if a flow names it in `appId`. On iOS the keychain, the privacy permissions `simctl privacy` manages, the pasteboard and the simulated location are reset too, for every app on the device, so point a run at a device a person is using only if that is acceptable. Root certificates added with `simctl keychain add-root-cert` stay trusted. On Android the reset clears the data of the build and the apps the flows name, and the clipboard of an emulator streaming over gRPC (the default). The run prints what it reset, and warns when the agent or relay version cannot reset. Pass `--no-reset` to keep the device as it is.

### Waiting for a boot {#flow-run-admission}

A Mac boots one device at a time, because a booting device slows the other sessions on that Mac. When another device is booting, the run releases its session, waits, and tries again, printing why it is waiting. A boot a person started goes ahead of a waiting run.

### Parallel runs {#flow-run-parallel}

With `--parallel 3`, the relay chooses up to three devices of the platform and gives them to the run: devices an earlier run left up first, then devices it boots. It never picks a device a person is using, or one a person left and can still come back to. Each device is reset (unless `--no-reset`) and has the build installed, then takes flows one at a time until none are left, so a slow flow holds up only its own device. The platform comes from the `--build` build, or from `--platform` when there is none, and `--parallel` cannot be combined with `--device` or `--session`. A device that fails to boot or install, whose flow fails for a reason outside the app, or that cannot be [brought back online](/automation/flows#going-offline) after a flow, leaves the run and the others go on; that flow is not given to another device. With [`--retries`](/automation/flows#retries), a flow that failed on the app is run again on the device it failed on. Each device's lines are prefixed with its name, and the JUnit report has a `<testsuite>` per device. Flows no device ran are reported as errors and end the run with exit code `2`, or `1` when another flow failed on the app or, with `--fail-on-flaky`, was flaky.

### Skipped flows, exit codes and records {#flow-run-results}

With `--build`, a flow whose `appId` differs from that build's bundle ID is skipped rather than run. So is a flow the tag options filter out. A skipped flow does not count as a failure, but when no flow runs at all, the run stops with exit code `2` before choosing a device. See [Choosing flows](/automation/flows#choosing-flows).

The exit codes (`0` passed, `1` a product failure, `2` an environment or usage problem, `130`/`143` cancelled) are a contract CI can rely on. What each one covers is in [Exit codes](/automation/flows#exit-codes).

With a token that has `builds:write` and an owner who is not a Viewer, the run is recorded on the relay unless you pass `--no-record`. Recording never changes the exit code. See [Run records](/automation/flows#run-records).

### Result file {#flow-run-result-file}

`--result result.json` writes what the run came to, for a script or CI step that acts on it:

```json
{
  "exitCode": 1,
  "runId": "f9b21b61-b567-4141-9221-bfe5fb837f76",
  "runUrl": "https://tapflow.example.com/automation/runs/f9b21b61-b567-4141-9221-bfe5fb837f76",
  "flows": { "total": 5, "passed": 3, "flaky": 1, "failed": 1, "skipped": 1, "notRun": 0 }
}
```

- `runId` is the run's record on the relay, or `null` when the run was not recorded.
- `runUrl` is the run's page on the dashboard. It is `null` when the run was not recorded. Without `--dashboard-url`, it is also `null` in CI and when the run ended before it got a device.
- `passed`, `failed`, `skipped` and `notRun` add up to `total`. `flaky` counts the flows in `passed` that passed only on a [retry](/automation/flows#retries).
- `notRun` counts flows with no result, because the run stopped before them or was cancelled.

The file is also written when the run fails before any flow starts, or is cancelled. An earlier result at that path is deleted when the run starts. If the path holds any other file, the run stops with `2` and leaves it alone. When the command line itself is refused, as with an unknown option, no file is written and an earlier one stays, so check the exit code before you read the file. When the file cannot be written, a run that would exit with `0` exits with `2`.

### Summary {#flow-run-summary}

`--summary summary.md` adds a Markdown table of the results to a file. Use it with a CI service that shows Markdown on the job's page, such as GitHub Actions with `$GITHUB_STEP_SUMMARY`. The table has each flow's result, time and failure reason, with failed flows first. The run's page is linked below the table when `runUrl` has a value, and the run ID is given otherwise. The relay's address is left out of flow names and failure reasons, unless the relay runs on the same machine. The link shows the dashboard's address.

The table is added to the end of the file and nothing is deleted. If the file cannot be written when the run starts, or its path ends in `.yaml` or `.yml` like a flow file's, the run stops with `2`. If writing fails after the run, a warning is printed and the exit code stays as it is.

## `tapflow flow import`

Convert Maestro flows into tapflow flows. Without `--agent`, nothing is run and no relay is needed. With `--agent`, your own AI agent CLI finishes each flow the conversion could not, as well as each Appium, Espresso or XCUITest test file. A flow is kept only after `tapflow flow run` replays it from a reset.

```sh
tapflow flow import --from maestro .maestro/
```

| Option | Default | Description |
|--------|---------|-------------|
| `--from <format>` | — | Format of the flows to convert. Required. `maestro`, or with `--agent` also `appium`, `espresso` or `xcuitest`, whose test files are given to the AI agent with nothing converted first. For these, a directory makes every source file under it that looks like a test a unit, so name the directory that holds the specs, not one with page objects or config. |
| `--out <dir>` | `.tapflow/flows` | Where converted flows are written: inside the working directory, and not inside `.tapflow/import`. Each keeps its path relative to the inputs. |
| `--env <KEY=VALUE>` | — | Value for `${KEY}` in the source flows. Repeat for more than one. A flow's own `env` wins over it, as in Maestro. |
| `--overwrite` | — | Replace the flow files and reports that an earlier import of the same flows wrote. Without it, if an output already exists, the import stops before writing anything. With `--agent`, its own reports and outputs that would not change are written again without it, and a finished flow that would land on another file is reported rather than stopping the import. `--overwrite` also runs the AI agent again on every flow with gaps and every test file, including those it already finished. Without it, when the AI agent finished a flow or test file and its only unfinished flows waited for a secret or for the device, the next run with the same source and `--build` replays those flows as the agent left them, without running the agent. A file you wrote yourself is never replaced. See the warning below. |
| `--agent <command>` | — | Your AI agent CLI, such as `'claude -p'`, run once per flow or test file left to finish. It needs the tapflow MCP server configured. The request goes to its standard input. If the command contains `{request}`, that is replaced with the request file's path instead. macOS and Linux only. |
| `--device <name>`, `--build <id>` | — | With `--agent`, required: the device every test is captured and replayed on, and the build to install. Each replay resets the device first, since `flow import` does not take `--no-reset`. See [Device reset](#flow-run-reset). |
| `--relay <url>`, `--token <token>` | as `flow run` | With `--agent`, the relay the replays and the device wait use. Configure your AI agent's MCP server for the same relay, since the AI agent reaches the device through that server. `--token` does not reach the MCP server, so when the relay needs a token, configure one there too. |
| `--agent-timeout <minutes>` | `20` | With `--agent`, how long one AI agent run may take before it is stopped. |
| `--limit <n>` | — | With `--agent`, run the AI agent on at most this many flows or test files. Run again to go on; finished ones are skipped. One replayed without the agent counts too. |
| `--yes` | — | With `--agent`, start without asking. Without it, the import shows how many runs it will start and asks first, and stops when it cannot ask (no terminal). |

A `.yaml` or `.yml` file given on the command line is one flow to convert, and so is each such file directly in a given directory. `config.yaml` is not read, so its `flows` patterns and tag filters do not narrow the import. A subflow kept beside the flows is converted as a flow of its own unless you name the flows to import. `runFlow` subflows are inlined into the flow that runs them. Every YAML file there is read as a Maestro flow, so name the directory that holds the flows rather than the repository root.

Every flow gets a report in `.tapflow/import/`, at the flow file's path with `.report.json` in place of `.yaml`: a flow written to `.tapflow/flows/ios/login.yaml` is reported in `.tapflow/import/ios/login.report.json`, and one written to `e2e/login.yaml` in `.tapflow/import/e2e/login.report.json`. A flow file is written only when the report has no gap, because a flow missing a command could pass without the assertion that command made. See [Importing Maestro flows](/automation/flows#importing-maestro-flows) for what converts and what the report holds.

::: warning An earlier flow can stay in place
With `--overwrite`, a flow that now has a gap (a command that could not be converted) gets only a new report. The flow file from the earlier import stays, and `flow run` still runs that older version. Check the exit code and the reports after every re-import.
:::

| Exit code | Meaning |
|-----------|---------|
| `0` | Every flow converted |
| `1` | At least one flow has a gap. Its report and the output say which commands. With `--agent`: at least one flow or test file is not finished (a replay failed, an AI agent run timed out, a flow was not kept, or `--limit` left it out), or you answered no when asked to start. |
| `2` | Usage error, a missing input, an output that already exists without `--overwrite`, a flow or report the import did not write, two outputs on one path, an output on a source file, or a write that failed. A failed write leaves the files written before it. With `--agent`, also no `--yes` when there is no terminal to ask in, and an AI agent command that fails to start. |
| `130` | An `--agent` run was interrupted (Ctrl-C, SIGTERM, or the terminal closed). |

## `tapflow token set`

Store a token in the [token file](/ai-agents/mcp-server#token-file) the MCP server, `tapflow flow run` and `tapflow build` read. The relay is asked first, and a token it does not accept is not stored.

```sh
tapflow token set --relay wss://tapflow.example.com
```

| Option | Default | Description |
|--------|---------|-------------|
| `--relay <url>` | `TAPFLOW_RELAY_URL`, then `ws://localhost:4000` | The relay the token is for. Use the address the MCP server and `flow run` connect to. Does not read `relay.url`. |

- In a terminal it asks for the token with a hidden prompt. With no terminal on stdin, as in CI, it reads the first line of stdin (`echo "$TOKEN" | tapflow token set`). It never takes the token as an argument.
- It checks that the token has the `view` scope. Recording runs also need `builds:write`, which is not checked.
- A token for the same relay is replaced, and other relays' tokens are kept. The file is created readable and writable by you only (`600`).
- Exits with `1` when the relay address is not a URL, the relay cannot be reached or refuses the token, the token is missing or malformed, or the file cannot be written.

## `tapflow token status`

List the relays the token file has a token for, and check whether each token still works. The relay the MCP server connects to by default (`TAPFLOW_RELAY_URL`, else `ws://localhost:4000`) is marked `← current`. Tokens are never printed. Always exits with `0`.

```sh
tapflow token status
```

| Option | Default | Description |
|--------|---------|-------------|
| `--relay <url>` | `TAPFLOW_RELAY_URL`, then `ws://localhost:4000` | The relay to mark as current |

## `tapflow migrate`

Run every migration this install still needs, after an upgrade.

```sh
tapflow migrate
```

It lists the migrations that apply:

- `data-dir`, when the install directory has a `.tapflow-data/` with data in it.
- `net-filter`, on macOS, when the iOS network filter is installed but older than this tapflow, installed but not switched on, or installed but not activated. A Mac that never installed the filter is left alone, because the filter is optional.

In an interactive terminal it shows the list and asks once. Anywhere else (CI, a provisioning script) it prints the list and runs it without asking. The `net-filter` step can still stop to ask about the macOS approval.

Migrations run in order. The first one that fails stops the rest and exits with `1`. Nothing to do, or a step you cancel, exits with `0`. When both `.tapflow-data/` and `.tapflow/data/` exist, `data-dir` is reported and skipped, because only you can tell which one holds your data. `net-filter` is reported and skipped the same way when the filter app was deleted but its extension is still running; `tapflow doctor ios` explains that state.

`--ignore-running-devices` is refused here. Run `tapflow migrate net-filter --ignore-running-devices` for that.

## `tapflow migrate data-dir`

Move a legacy `.tapflow-data/` into `.tapflow/data/`. Run it once after upgrading; running it again is safe.

```sh
tapflow migrate data-dir
```

Stop the relay first. If something is listening on the relay's port (`local.port`, or `TAPFLOW_PORT`), the command stops with `STOP THE RELAY FIRST` and moves nothing, because a relay running during the move would put later uploads back into `.tapflow-data/`. A relay started on another port with `--port` is not detected, so stop that one yourself.

What it does:

- Renames `.tapflow-data/` to `.tapflow/data/` in one filesystem rename, with no copy and no half-moved state.
- Points `local.dataDir` in `tapflow.config.json` at `.tapflow/data` when it resolves to `.tapflow-data` against the config file's directory (including `./.tapflow-data`, `.tapflow-data/`, an absolute path, or a symlink). Any path pointing elsewhere or failing to resolve is left unchanged, and if `TAPFLOW_DATA_DIR` still points to the moved directory, the command prints a warning.
- Adds `.tapflow/data/` and `.tapflow/artifacts/` to `.gitignore`, creating it only inside a git repository.

Existing installs keep working without it: a `local.dataDir` you set is honored, and an install with no config keeps reading `.tapflow-data/`. If the two paths are on different filesystems, or both already exist, the command stops and prints the manual step. The config is rewritten before the move and put back if the move fails; if it cannot be put back, the command prints the value to set it back to. `--ignore-running-devices` is refused.

## `tapflow migrate net-filter`

Install or update the iOS network filter on a Mac that is already set up. macOS only; on another OS it prints `NOTHING TO MIGRATE`. On a new Mac, `tapflow setup ios` installs it. The full procedure, with approval and recovery, is in [iOS network extension](/operate/network-extension).

```sh
tapflow migrate net-filter
tapflow migrate net-filter --ignore-running-devices
```

It copies the signed extension that came with `@tapflowio/ios-agent` into `/Applications` and asks macOS to activate it. macOS asks you to approve it at the Mac, in **System Settings → General → Login Items & Extensions → Network Extensions**; no command can approve it.

- **Before installing**, it refuses (`DEVICES ARE IN USE`) while a simulator is booted, an emulator is attached or a relay is serving on port 4000, because switching the filter on interrupts new connections on the Mac. `--ignore-running-devices` installs anyway. It also refuses (`MIGRATION REFUSED`) to replace a filter newer than the one it carries, because `/Applications` holds one copy for the whole Mac.
- **When the Mac has no activated tapflow extension**, an interactive terminal is asked first whether to open the approval screen when macOS asks. The question says switching the filter on can drop open connections, SSH included. Ctrl+C or Esc at the question stops with nothing installed and exits with `0`.
- **Approval**: the command waits up to 2 minutes for you to approve.
  - Approved in that time: the filter switches on and the install finishes.
  - Not approved yet, in an interactive terminal: it asks about the approval screen if it did not before, and waits up to 2 more minutes. Approved then: it checks for devices again (unless `--ignore-running-devices`) and switches the filter on.
  - Otherwise (you declined the offer, the run is not in an interactive terminal, or the extra 2 minutes ran out): it ends with `APPROVAL NEEDED`. Approve the extension and run the command again.
- **Replacing** an installed filter switches it off first, so new connections on the Mac keep working during the replace. If the command fails partway and leaves the filter off, it says so: the Mac's network works then, and iOS network control does not until you run the command again. A replaced extension usually finishes only after a restart (`RESTART TO FINISH`).
- **Confirming**: it waits up to 30 seconds for the filter to report itself running. When nothing reports, it prints `INSTALLED, BUT NOTHING IS FILTERING YET` and exits with `1`. Usually the filter is still starting, and `tapflow doctor ios` says so a moment later. If new connections on the Mac have stopped working, see [The Mac lost its network while the filter was being replaced](/operate/network-extension#network-lost-on-replace).

| Result | Exit code | What to do |
|---|---|---|
| `NETWORK FILTER INSTALLED`, `ALREADY UP TO DATE` | `0` | Nothing |
| `APPROVAL NEEDED` | `0` | Approve the extension, then run the command again to switch the filter on |
| `RESTART TO FINISH` | `0` | Restart the Mac |
| `INSTALLED, BUT NOTHING IS FILTERING YET` | `1` | Run `tapflow doctor ios` a moment later |
| `DEVICES ARE IN USE`, `MIGRATION REFUSED`, a failure | `1` | Follow the banner |

`APPROVAL NEEDED` and `RESTART TO FINISH` exit with `0` before the install has finished: the new filter is not approved, or the previous version keeps running until the restart. A script should not read `0` as the new filter running. Run `tapflow doctor ios` afterwards to check the filter's state.

## Related {#related}

- [Quick Start](/get-started/quick-start): the commands in the order a first install runs them
- [Configuration](/reference/configuration): the config file and environment variables the commands read
- [Troubleshooting](/troubleshooting): find a symptom, or read the relay's logs
