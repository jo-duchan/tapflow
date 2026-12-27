---
title: Install & agents
description: "A relay that does not start after an install with npm 12 or pnpm 10, an agent that stops at start or will not connect to the relay, tapflow doctor failures and what each line asks you to do, and a relay that uses a configuration or database you did not expect."
---

# Install & agents

Fixes for a tapflow agent that will not start or connect, for `tapflow doctor` failures, and for a relay that reads a configuration you did not expect. How to start and connect an agent is in [Agents](/operate/agents).

## The relay does not start after an install {#install-scripts-blocked}

If `tapflow start` or `tapflow relay start` stops with `Could not locate the bindings file`, your package manager blocked the install scripts tapflow needs. npm 12 and later and pnpm 10 and later block them by default, and the install still ends as a success.

These scripts download the relay's database driver and make the programs that control devices executable. On a Mac that runs only an agent, the agent starts without them, but its iOS simulators do not work properly. Allow the scripts when you install tapflow. To repair an install that is already broken, run the same command:

::: code-group

```sh [npm]
npm install -g tapflow \
  --allow-scripts=better-sqlite3,@tapflowio/ios-agent,@tapflowio/android-agent,@tapflowio/audiotap-helper
```

```sh [pnpm]
pnpm add -g --force tapflow \
  --allow-build=better-sqlite3 \
  --allow-build=@tapflowio/ios-agent \
  --allow-build=@tapflowio/android-agent \
  --allow-build=@tapflowio/audiotap-helper
```

:::

The pnpm command needs pnpm 10.4 or later. On pnpm 10.0 to 10.3, update pnpm first.

Use this command to update tapflow too, instead of `npm update -g tapflow`. npm applies the permission only to the command you pass it to. npm and pnpm may still list `tapflow` and `protobufjs` as blocked. tapflow works without those two scripts, so you do not need to run the command they suggest.

## The relay cannot load its database module {#database-module}

If the relay stops with `Could not load the database module`, the message names your system and ends with the reason in parentheses. The relay comes with this module for macOS, Linux and Windows on x64 and arm64. On Linux it needs glibc 2.34 or later, or musl.

If your system is one of these, the installed files are missing or damaged. Install tapflow again.

On another system, such as Debian 11 or 32-bit ARM Linux, install version 12 of the module beside tapflow with npm. The relay uses it when its own cannot load:

```sh
npm install -g tapflow better-sqlite3@12
```

With npm 12 or later, add `--allow-scripts=better-sqlite3`. This version is built for one major version of Node.js, so run the command again after you move to another.

If the relay stops with `Node.js 22.14 or later is required`, update Node.js.

## The agent stops when it starts {#agent-connection-issues}

### AGENT ALREADY RUNNING {#agent-already-running}

`tapflow agent start` stops with **AGENT ALREADY RUNNING** when a tapflow agent for that platform is already running on this machine. Use that agent: it already offers the devices it was started with, and several people can each test on their own device at the same time. A machine runs one agent per platform, even when the first one was started by another macOS account. To start a new one, stop the running agent first.

### CLAIM LEFT BY ANOTHER ACCOUNT {#claim-left-by-another-account}

No agent is running, but an agent that another macOS account ran left its file in `/tmp` behind, and this account cannot delete it. Delete the file the message names, `/tmp/tapflow-agent-ios.sock` or `/tmp/tapflow-agent-android.sock`, as that account or with `sudo rm`. Then start the agent again.

### NO PLATFORM AVAILABLE {#no-platform-available}

On Linux or Windows, the agent runs only Android, and it did not find `adb` on `PATH`. Run `tapflow doctor android` and follow the `adb` line ([below](#adb-not-found)).

## The agent cannot connect to the relay {#agent-cannot-connect-to-the-relay}

When the agent cannot connect, `tapflow agent start` prints **IOS CONNECTION FAILED** or **ANDROID CONNECTION FAILED** with the reason, and exits. If one platform has already connected, the other's failure is printed as a warning and the agent keeps running. Find the reason below.

| The reason says | What to do |
|---|---|
| `connect ECONNREFUSED`, `relay handshake timed out after 10000ms`, or another network error | Check that the relay is running, that `--relay` has the relay host's address and port, and that this machine can reach that address. |
| `relay rejected the WebSocket upgrade (HTTP …)` | Something answered at that address but refused the WebSocket connection. Check the port, and any proxy between the agent and the relay. |
| `Unauthorized: agents need a PAT with 'agent' scope` | The token is missing, wrong, expired or revoked. Every connection other than `localhost` on the relay host needs an Agent-type token (scope `agent`). Create one and pass it with `--token` ([Connect to a relay on another host](/operate/agents#remote-relay-authentication)). |
| `Unauthorized: this agent token's owner is no longer an Admin` | The member who created the token is no longer an Admin. An Admin creates a new Agent-type token. |
| `Forbidden`, or `Forbidden: this token lacks the 'view' scope needed for device sessions` | The token is not an Agent-type token, for example an API-type token (scope `view, builds:write`). Create one with the type **Agent**. |

If the command says **INVALID CONFIG** with `--relay must start with ws:// or wss://`, the address has no scheme or the wrong one. Use `ws://` for a relay that serves plain HTTP and `wss://` for one that serves HTTPS. The agent command that `tapflow relay start` prints, and the one in the dashboard's **Agent** token dialog, already use the relay's scheme. For a relay that serves plain HTTP, `tapflow relay start` prints `<host>` where the relay host's address goes, so replace it.

### It connected, then keeps reconnecting {#agent-keeps-reconnecting}

An agent that has connected once reconnects by itself after every drop, waiting up to 30 seconds between tries, and logs `relay disconnected (…) — reconnecting in …`. A short drop needs nothing from you.

If the drop was logged with `Unauthorized: this token was revoked or has expired, or its owner was removed`, and every try after it fails with `reconnect failed: … agents need a PAT with 'agent' scope`, the agent will not get back in. Its token was revoked or has expired, or its owner was removed. When a member finishes a password reset, all of their tokens are revoked ([Tokens stopped working after a password reset](/troubleshooting/accounts#tokens-revoked-by-reset)). Stop the agent, and start it with a new Agent-type token.

## `tapflow doctor` failures {#tapflow-doctor-failures}

Run `tapflow doctor` on the machine that runs the devices. Each line that fails (`✗`) or warns (`⚠`) is followed by what to do. Only failures make doctor end with **SOME CHECKS FAILED**. The lines below need more than the printed hint.

### Port 4000 {#port-4000}

`Port 4000` fails whenever something holds port 4000. Doctor checks port 4000 whatever port the relay is set to use.

- If the relay on this Mac uses port 4000, the relay is what holds it. Ignore this line, or run doctor with the relay stopped. Do not run the `lsof -ti:4000 | xargs kill` it suggests: that stops the relay.
- Otherwise, the line matters only if you want to run a relay on port 4000 on this machine. In that case, find what holds the port with `lsof -i :4000` and decide whether to stop it.

### Xcode {#xcode}

<a id="xcode-not-found-—-xcode-is-not-installed"></a>
<a id="xcode-not-found-—-xcode-is-installed-but-xcode-select-is-not-configured"></a>

The `Xcode` line fails with one of three messages:

| Message | What to do |
|---|---|
| `Install Xcode from https://developer.apple.com/xcode/ or the Mac App Store. Or run: tapflow setup ios` | Install Xcode from the Mac App Store. `tapflow setup ios` opens the App Store page and waits while you install it. |
| `Xcode is installed but xcode-select is not configured. Run: sudo xcode-select -s …` | Run the printed command. It names the Xcode doctor found, such as `/Applications/Xcode-27.0.0.app` installed by `xcodes`. |
| `Xcode is selected but not set up. Run: sudo xcodebuild -license accept && sudo xcodebuild -runFirstLaunch` | Run the printed command, which accepts the license and finishes Xcode's first launch. |

Run `tapflow doctor` again to check that the line passes.

### iOS on Linux or Windows {#all-ios-checks-fail}

iOS simulators run only on macOS. On Linux or Windows, plain `tapflow doctor` shows no iOS lines, and `tapflow doctor ios` shows one warning, `iOS testing requires macOS.` Run the iOS agent on a Mac.

### Simulator {#no-simulator-is-running}

A simulator does not have to be running. The agent boots one when someone opens it. The `Simulator` line warns only when the Mac has no simulator at all (`No simulator available. Run: tapflow setup ios`). It fails with `Could not query simulators. Is Xcode installed?` when the simulator tools do not answer, which usually goes with an `Xcode` failure above.

To see which simulators the agent can offer, and to boot one yourself:

```sh
tapflow devices
tapflow boot "iPhone 16 Pro"
```

### adb {#adb-not-found}

The `adb` line can warn or fail:

- `adb (not in PATH)` is a warning: `adb` is in the Android SDK but not on `PATH`, so `tapflow agent start` skips Android. Open a new terminal, or run `exec $SHELL`, and run `tapflow doctor` again. If it still warns, add the SDK's `platform-tools` directory to `PATH` in your shell profile (`~/.zshrc` or `~/.bashrc`) and open a new terminal. On macOS, with the SDK in its default place:

  ```sh
  export ANDROID_HOME=$HOME/Library/Android/sdk
  export PATH=$PATH:$ANDROID_HOME/platform-tools
  ```

  On Linux, the default SDK is `~/Android/Sdk`:

  ```sh
  export ANDROID_HOME=$HOME/Android/Sdk
  export PATH=$PATH:$ANDROID_HOME/platform-tools
  ```

  On Windows, add the SDK's `platform-tools` directory to your user `Path` in Environment Variables, then open a new terminal.

- `adb not found. Run: tapflow setup android` is a failure: doctor found `adb` neither on `PATH` nor in the Android SDK. Run `tapflow setup android`.

## `tapflow init` says CONFIG KEPT {#tapflow-init-says-config-kept}

The install already has a `tapflow.config.json`, so `tapflow init` kept it and only created or updated the tapflow section of `AGENTS.md`, and created a `CLAUDE.md` that imports it where there was none and the directory belongs to tapflow. If a `CLAUDE.md` already exists without `@AGENTS.md` in it, init leaves it as it is and tells you to add that line. To replace the configuration with a new one, run `tapflow init --force`. To change one setting, edit the file.

## The relay uses a configuration or database you did not expect {#the-relay-is-using-a-configuration-or-database-you-did-not-expect}

`tapflow start` and `tapflow relay start` print the install directory, the configuration file and the data directory they use. A command uses the install that `TAPFLOW_HOME` names. When `TAPFLOW_HOME` is not set, it uses the current directory if that holds an install, and `~/.tapflow` otherwise ([Which install a command uses](/operate/configure#which-install-a-command-uses)). So a command run from a directory with an older install uses that install. Set `TAPFLOW_HOME` to choose the install yourself.

- `TAPFLOW_HOME is …, which does not exist`: the variable names a directory that is not there. Create it, fix the variable, or run `tapflow init`.
- `Failed to parse tapflow.config.json — using defaults`: the file is not valid JSON, so the relay ignores all of it. Fix the file and restart.
