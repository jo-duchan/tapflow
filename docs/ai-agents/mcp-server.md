---
title: MCP Server
description: "Install @tapflowio/mcp-server so an AI agent can test your app on tapflow's devices, and watch the device it drives in a browser."
---

# MCP Server

With `@tapflowio/mcp-server`, an AI agent such as Claude Code or Codex can use the iOS simulators and Android emulators your team runs with tapflow: boot them, install a build, read the screen, and tap and type on it.

You can then ask the AI agent to test your app, to [save that test as a flow](/ai-agents/agent-flow-capture), or to [repair a flow that failed in CI](#fix-a-failed-run).

Install and register the MCP server on the computer where you run the AI agent. The relay, the tapflow server that serves the dashboard, needs no setup for this, but that computer must be able to reach it. If it cannot yet, ask your operator or see [External access](/operate/external-access).

The AI agent reads screenshots, UI trees and the text it types through the MCP server and sends them to its model. If the AI agent uses a cloud model, as Claude Code and Codex usually do, that data leaves your network. Do not ask it to test with data that must stay on your network. The MCP server also saves the screenshots it takes in a temporary directory on that computer.

<a id="when-to-use-this"></a>

## Prerequisites

- A tapflow relay that the AI agent's computer can reach.
- A **personal access token (PAT)** created in the dashboard: **Settings → Tokens → New token**, Type **API** (`view, builds:write`). The Tokens page is shown to Admins, Developers and QA.

## Installation

```sh
npm install -g @tapflowio/mcp-server
```

## Setup

Every client registers the same command, `tapflow-mcp`. The examples pass the relay address and the token as environment variables. If you [keep the token in a file](#token-file), leave `TAPFLOW_TOKEN` out. The examples use `ws://localhost:4000`, a relay on the same computer. If the relay runs on another computer, use that computer's address instead: the `wss://` address you set up with [External access](/operate/external-access), or `ws://<host>:4000` on a network you trust. Over `ws://`, the token crosses the network unencrypted.

### Claude Code

Register tapflow with the `claude mcp add` command:

```sh
claude mcp add tapflow \
  --env TAPFLOW_RELAY_URL=ws://localhost:4000 \
  --env TAPFLOW_TOKEN=tflw_pat_your_token_here \
  -- tapflow-mcp
```

This registers tapflow for you only (`--scope local`, the default). If you share the registration with the team with `--scope project`, which saves it to `.mcp.json` in the repository, drop the `TAPFLOW_TOKEN` line and [keep the token in a file](#token-file) instead, because everyone who has the repository can read `.mcp.json`.

### Codex {#codex}

Register tapflow with the `codex mcp add` command:

```sh
codex mcp add tapflow \
  --env TAPFLOW_RELAY_URL=ws://localhost:4000 \
  --env TAPFLOW_TOKEN=tflw_pat_your_token_here \
  -- tapflow-mcp
```

### Other MCP clients (Cursor, VS Code) {#other-mcp-clients-cursor-vs-code-codex}

Any MCP-compatible client can use tapflow. Clients that use the `mcpServers` shape, such as Cursor, take the entry below. Where the file lives depends on the client, so see its documentation.

```json
{
  "mcpServers": {
    "tapflow": {
      "command": "tapflow-mcp",
      "env": {
        "TAPFLOW_RELAY_URL": "ws://localhost:4000",
        "TAPFLOW_TOKEN": "tflw_pat_your_token_here"
      }
    }
  }
}
```

### Check the connection {#check-connection}

Ask the AI agent to list the devices it can use through tapflow. If `list_devices` returns devices, the MCP server reached the relay. Then ask for a test, as in [Typical workflow](#typical-workflow).

### Long tool calls {#long-tool-calls}

Some tool calls take minutes. `boot_device` and `install_app` wait for the device, `run_flow` installs its build and runs every step, and `capture_flow` resets the device and replays the flow, usually twice. If your client gives up on such a call before it returns, raise the client's tool call timeout in its settings.

For a client that asks for progress, the MCP server sends a progress notification every 10 seconds until the call returns, and `run_flow` and `capture_flow` describe each step in them. A client that restarts its timeout on each notification keeps waiting.

## Environment variables

| Variable | Description | Default |
|----------|-------------|---------|
| `TAPFLOW_RELAY_URL` | Relay WebSocket URL | `ws://localhost:4000` |
| `TAPFLOW_TOKEN` | The PAT from [Prerequisites](#prerequisites). When it is set and not empty, the [token file](#token-file) is not read | (none) |
| `TAPFLOW_TOKEN_FILE` | Path of the token file | See [Keep the token in a file](#token-file) |

## Keep the token in a file {#token-file}

Without `TAPFLOW_TOKEN`, the MCP server reads its token from a file, so the token stays out of the MCP registration and out of the repository. Store one with `tapflow token set`, giving `--relay` the same address as `TAPFLOW_RELAY_URL`:

```sh
tapflow token set --relay ws://localhost:4000
```

It asks for the token (or reads it from stdin), checks it with the relay, then saves it under that relay's entry. Without `--relay`, it uses the shell's `TAPFLOW_RELAY_URL`, or `ws://localhost:4000`, which may not be the address in the MCP registration. On a computer without the `tapflow` CLI, write the file by hand in the shape below.

```json
{
  "version": 1,
  "relays": {
    "http://localhost:4000": { "token": "tflw_pat_your_token_here" }
  }
}
```

- The MCP server looks for the file in this order: the path in `TAPFLOW_TOKEN_FILE`, then `$XDG_CONFIG_HOME/tapflow/credentials.json`, then `~/.config/tapflow/credentials.json`. The file is on the computer that runs the MCP server, not on the relay host.
- Each relay has its own token, keyed by the relay address's origin. Write `ws://` as `http://` and `wss://` as `https://`. `localhost`, `127.0.0.1` and `[::1]` share one entry per scheme: `http://localhost:<port>` for a `ws://` relay and `https://localhost:<port>` for a `wss://` relay.
- The file holds a token, so keep it at mode `600`, readable only by you. The MCP server warns when other users can read it (not checked on Windows).

A `TAPFLOW_TOKEN` that is set takes precedence over the file, and the MCP server does not fall back to the file even when the relay refuses that token. To move a registered `TAPFLOW_TOKEN` into the file, remove it from the MCP registration.

To replace a token, write the new one to the file. You do not need to register again or restart. When the relay refuses a request, the MCP server retries it once if the file then holds a different token. If the MCP server reaches the relay from another computer, the relay closes the connection as soon as the token is revoked and releases the sessions it held. The next tool call reconnects with the token from the file, and the AI agent has to call `connect_device` again.

::: details Without a token, on the relay host
<a id="without-a-token"></a>

On the relay host itself, an MCP server connected straight to the relay's own port can connect to devices and send input without a token, but it cannot read the screen. These tools need one: `screenshot`, `query_ui_tree`, `tap` with `element`, `run_flow` steps that find an element or check a field's value (`assertField`), `capture_flow`, `list_builds`, `list_runs` and `get_run`. While a capture is open, `type_text` reads the screen to check whether the field is a secure text field. Without a token it cannot check, so the captured flow keeps the text it types only as a [secret](/ai-agents/agent-flow-capture#secrets), by name. So the [typical workflow](#typical-workflow) needs a token there too.

Anywhere else, including through a tunnel or from a container, even when the address is `localhost`, the relay refuses a connection without a token. When that refusal arrives on the MCP server's first request, the MCP server exits. Its error says which relay refused, where the token came from, and how to fix it.
:::

## How it connects

```text
AI agent (Claude Code, etc.)
    ↓  MCP protocol (stdio)
@tapflowio/mcp-server
    ↓  WebSocket + REST
tapflow relay
    ↓  WebSocket
tapflow agent (iOS · Android)
```

The MCP server runs as a local process on the AI agent's computer and talks to your self-hosted relay. The relay passes the requests on to the tapflow agent at the bottom. The tapflow agent is the process that runs the simulators and emulators, usually on a Mac. On Linux or Windows it can run Android emulators only, a setup the maintainers do not test ([Linux](/operate/requirements#linux) · [Windows](/operate/requirements#windows)).

::: aside
In these docs, "agent" alone means the tapflow agent.
:::

## Typical workflow

Once it is registered, ask the AI agent something like "test the login screen". It typically calls the tools in this order:

```text
get_testing_guide  → read what to cover and how to report (once, before testing)
list_devices       → get available devices and sessionIds
connect_device     → connect to the device and get the watch link
boot_device        → boot the device and wait until it is ready (only if it is off)
install_app        → install the build (its buildId from list_builds)
launch_app         → launch the app
query_ui_tree      → read the screen (screenshot only for something visual)
tap / swipe / ...  → interact
query_ui_tree      → check the result → repeat
disconnect_device  → release the device for others
```

The guidance tells the AI agent to call `boot_device` only when the device is off. If the device is already running, `connect_device` starts its screen for the watch link. If it cannot, its result has a `watchNote` that says what to do, usually to call `boot_device`. This needs the relay and MCP server from this release. With an older relay, `connect_device` does neither, and the AI agent has to call `boot_device` on a running device too for the watch page to show it. To save the test as a flow, the AI agent opens a capture first, with `connect_device` and `capture: true`, then runs the test, and ends with `list_captured_steps` and `capture_flow` before `disconnect_device`. See [AI Agent Flow Capture](/ai-agents/agent-flow-capture).

While the AI agent is connected, a teammate who opens the QA Session's device list sees the device as in use, with **AI agent is driving it** as the reason. Once the AI agent releases the device with `disconnect_device`, others can use it.

## What the AI agent is told {#agent-guidance}

A request as short as "test the login screen" is enough, because the MCP server gives the AI agent guidance on what to cover: inputs, screen states, navigation and the app's lifecycle. The guidance comes in two pieces:

- **Server instructions**, which the MCP server sends once when the AI agent connects: the order of the tools, reading the screen with `query_ui_tree` rather than screenshots, releasing the device when done, and what a refused boot or an unconfirmed input means.
- **`get_testing_guide`**, a tool that the server instructions tell the AI agent to call before it tests: which cases to cover, what these tools cannot test, how to check a finding before calling it a bug, how to save a verified test as a flow, and the report format. With `topic: "flows"`, it returns how to capture, edit and replay a flow, and the steps a flow can use. With `topic: "migration"`, it returns how to move tests written for another tool into flows.

::: details Which clients receive the server instructions
Claude Code and VS Code add the server instructions to the AI agent's context, and Gemini CLI does in trusted folders. Codex reads only their first 512 characters. For clients that take none of them, `connect_device`'s description repeats the two rules that matter most: call `get_testing_guide` before testing, and call `disconnect_device` when done.
:::

## Watch the device an AI agent drives {#watch-the-device}

When the AI agent starts testing, it is instructed to give you a link to watch the device it drives, live. If you do not get one, ask it for the `watchUrl`.

A teammate can watch if they are signed in to the dashboard and their browser can open the link's address ([How the link address is chosen](#watch-link-address)). Up to four watch pages (browser tabs) can be open on one device at a time. The dashboard has no list of watch pages, so the link is the only way in. Watching is read-only, with no sound. Everyone watching sees a verified flow's YAML, which holds typed text and opened URLs as they are. A secret appears in it only by name ([Secrets](/ai-agents/agent-flow-capture#secrets)).

**Agent activity** beside the device lists what the AI agent does, in the order it happens:

- Each tap or swipe is also drawn on the device in blue as it arrives. A swipe draws a line from where it started to where it lifted.
- Typed text shows only as a count of characters. An opened URL and a pressed character key are listed without their value.
- When a flow runs through `run_flow` or `tapflow flow run`, or `capture_flow` replays a captured flow to verify it, each step is a row with the actions taken in it underneath. Steps start open and can be collapsed.
- While the AI agent captures a flow, its own actions are grouped in **Test** rows, and each `capture_flow` replay is a **Verify · try N** row with the flow's name and the result. When the replay passes, the row offers the flow's YAML with **Copy YAML** and **Download**, unless the YAML is too large to send. When it fails, the row names the step it stopped at, or says the reset failed, and offers no YAML. A Test row closes when a Verify follows it. If the device's tapflow agent is older than 0.34, Test rows start at the first replay.
- The log keeps the latest 100 entries and is not stored, so it starts when you open the page. A Verify row's result and YAML stay until you close the page.

If the AI agent's connection drops, the page keeps the last frame and waits for it to come back. It also waits when the AI agent's client was closed without `disconnect_device`. The watch ends when the AI agent releases the device (`disconnect_device`) or someone else, a teammate or another AI agent, starts using the device. The last frame and the log then stay until you close the page.

::: details How the link address is chosen
<a id="watch-link-address"></a>

If the relay has an address teammates can open (a tunnel or `relay.url`), the link uses it, and you can share it with teammates as it is. Otherwise, including when `relay.url` is a `localhost` address, the MCP server builds the link from the `TAPFLOW_RELAY_URL` it connected with. For example, connected with `ws://localhost:4000`, the link starts with `http://localhost:4000/automation/sessions/` and opens only on the computer running the MCP server. For an address to send to teammates, see [External access](/operate/external-access).
:::

## Fix a failed run {#fix-a-failed-run}

When `tapflow flow run` fails in CI, an AI agent can read the run record and repair the flow. It needs the run recorded on the relay ([Flow Runs](/automation/runs)) and the flow file in its own checkout. Ask it something like "fix last night's failed CI run", and it uses the tools in this order:

```text
list_runs   → find the failed run (status: failed)
get_run     → which step failed and why, the screen at that moment, and the flow file's path
(edit)      → change the YAML at the recorded path, unless the failure was environmental
run_flow    → replay the fixed flow on a device to check it
```

- The recorded path is the one passed to `tapflow flow run`, relative to the directory the command ran in. For a CI run, that is the job's working directory, so the AI agent looks for the path from the same directory in its own checkout, which may be a subdirectory such as `apps/mobile`.
- Run records are only read. The AI agent replays the flow itself with `run_flow`, and nothing re-runs the CI job.
- `run_flow` does not take secrets, so a fixed flow that types a secret cannot be checked this way. Check it with `tapflow flow run` and `--secret` instead.
- `get_run` returns screenshots of up to 4 failed or [flaky](/automation/flows#retries) flows, failed ones first, 4 MB in all, with the record. A flaky flow's steps and screenshot are from the attempt that failed. A passed flow's last screen and the videos are not included. Open the run's page at the result's `url` to see them.
- A `failureKind` of `environment` means the run failed outside the app and the flow's steps: the device, the tapflow agent or the relay, or how the run was set up, such as a secret that was not passed. Fix that instead of the flow.
- A failed step's `load` says how busy the machine running the device was: `hostCpuPercent`, `screenReads` and `slowestReadMs`. When the CPU use is high, replay the flow before changing it. When it is low and a read was slow, the app itself may have stopped responding. `run_flow` returns `load` too.
- When a step fails in `run_flow`, a `capture_flow` Verify or an element `tap`, the result carries `failureContext`: the UI tree read at the moment of failure (at most 150 elements, with secure field labels withheld) and the app logs from the start of the run (the newest 100 lines, at most 16,384 characters). Each half says when it was truncated, or `unavailable` with a reason when it could not be read, for example with an older relay that does not stream logs to an MCP holder.

The result's `url` is built from the `TAPFLOW_RELAY_URL` the MCP server connected with. Unlike the watch link, it does not use the relay's public address, so a server that connected by a name inside a container network (such as `ws://relay:4000`) gets a link a browser cannot open.

For when runs are recorded and what the dashboard shows, see [Flow Runs](/automation/runs).

## Available tools

### Devices and sessions {#tools-devices}

| Tool | Description |
|------|-------------|
| `list_devices` | List connected simulators and emulators, with their `sessionId`s |
| `connect_device` | Join a session (required before controlling a device). Returns `watchUrl`, the [watch link](#watch-the-device). With `capture: true`, records what the AI agent does for a flow, and `capture: false` ends that ([AI Agent Flow Capture](/ai-agents/agent-flow-capture)). With `capture: true`, `reset: true` and a `buildId`, first resets the device as the capture's Verify will and installs that build ([Open a capture](/ai-agents/agent-flow-capture#start)). If the reset or the install fails, no capture opens |
| `disconnect_device` | Leave a session. The device keeps running and is free for others |
| `boot_device` | Boot a simulator or emulator. Waits up to 3 minutes for it to be ready |
| `shutdown_device` | Power the device down (frees resources; forces a cold boot next time). Waits up to 30 seconds |

A `list_devices` response can also carry values set in the dashboard: `displayName` (a name an Admin gave the device), `hidden` (an Admin hid it from the list) and `favourite` (the token owner starred it). They are for the dashboard's display and do not affect which devices you can use. A hidden device is still listed and can be connected to, and you refer to a device by its `name`, not its `displayName`. See [Organize the device list](/testing/qa-session#organize-devices).

### Reading the screen {#tools-screen}

| Tool | Description |
|------|-------------|
| `query_ui_tree` | Read the on-screen UI as a structured accessibility tree (role, label, identifier, frame) |
| `screenshot` | Capture the current screen as PNG, or as JPEG when requested. An Android tapflow agent that cannot produce JPEG (an older one, or a failed conversion) answers PNG |

### Input {#tools-input}

| Tool | Description |
|------|-------------|
| `tap` | Tap an element (`element`: an identifier or label from `query_ui_tree`, or `text` alone, found the same way as a plain-text selector in a flow file), or a screenshot coordinate when the target has no identifier or label in the tree. An element is tapped at a point the device says a touch reaches, so a tab bar or sheet over its centre does not take the tap. If no point of the element can be reached, the tap fails and names what covers it. A device that cannot judge this, such as one with an older tapflow agent, taps the centre of the element's frame, and the result's `reach` is `unchecked`. On both platforms, a tap on an element first waits until 0.6 seconds after the screen last changed, because iOS ignores a touch while a new screen slides in. The change counts from the AI agent's previous action on the device: a `tap`, a `run_flow`, or any input or launch. No wait follows a `tap` or `run_flow` that left the screen unchanged ([Where a touch lands](/automation/flows#where-a-touch-lands)). `holdMs` presses and holds (a long press; on Android's adb fallback this needs a current agent, see [Holding an element](/automation/flows#holding-an-element)) |
| `swipe` | Swipe between two coordinates |
| `type_text` | Type text into the focused field |
| `press_key` | Press a keyboard key |
| `press_button` | Press a hardware button (home, lock, etc.) |
| `set_network` | Take the device offline (`offline: true`) or bring it back online, as [network control](/testing/network-control) does in the browser. The device stays that way until it is changed again, reset or booted. If the AI agent took it offline, it goes back online when the agent calls `disconnect_device` or the MCP server is told to stop. If a reset or a boot brings the device online, the next tool result mentions it. If the device was already offline when the AI agent connected, the result of `connect_device` says so, and the device is left offline at the end unless the agent switched it online in between. To cut off a request partway, the AI agent puts the tap and [`setNetwork`](/automation/flows#going-offline) in one `run_flow` |

### Apps {#tools-apps}

| Tool | Description |
|------|-------------|
| `list_builds` | List the apps and builds on the relay (where the `buildId` for `install_app` and `launch_app` comes from) |
| `install_app` | Install a build. Waits up to 2 minutes |
| `launch_app` | Launch an installed app. Waits up to 30 seconds for the launch, then up to 20 seconds for the app's screen to be readable and hold still, as a flow's `launchApp` step does. It returns either way, and the screen it waited for can be a splash, so the AI agent should read the tree next to see which screen is open. `arguments` and `env` (iOS only) pass [launch arguments](/automation/flows#launch-arguments). The result's `applied` names the keys the app received, [launch defaults](/reference/configuration#launch-defaults) included |

### Flows and runs {#tools-flows}

| Tool | Description |
|------|-------------|
| `run_flow` | Replay a YAML flow deterministically (no further model calls). Also how an AI agent pinches, turns or folds the device, or takes it offline right after a tap: a [`pinch`](/automation/flows#pinch), [`setOrientation`, `setPosture`](/automation/flows#orientation-and-posture) or [`setNetwork`](/automation/flows#going-offline) step. When the flow ends, the network is put back as it was before the flow; if that fails, the result's `networkNotRestored` says why, and the device may not be as it was. When a step fails, `failureContext` carries the bounded UI tree and app logs from the failure |
| `list_captured_steps` | The open capture's numbered steps, whether each is saved with a selector or screen coordinates, and the elements each step offers as expectations ([AI Agent Flow Capture](/ai-agents/agent-flow-capture)) |
| `capture_flow` | Build a flow from the steps and expectations the AI agent chooses, reset the device the same way as `tapflow flow run`, and replay the flow. Returns the YAML only if the replay passes. With a tapflow agent too old for the full reset, the result's `resetNote` says what was reset instead ([AI Agent Flow Capture](/ai-agents/agent-flow-capture)) |
| `list_runs` | List the run records `tapflow flow run` left on the relay, newest first, 10 at a time by default (filter by status, build, flow name, CI or local) |
| `get_run` | Read one run record: each failed or flaky flow's steps (a passed flow's step count), failure message and file path, and screenshots of up to 4 of them |
| `get_testing_guide` | How to test a mobile feature with these tools: cases to cover, what cannot be tested here, how to avoid false bugs, how to save a verified flow, and the report format. With `topic: "flows"`, how to capture, edit and replay a flow, and the steps a flow can use. With `topic: "migration"`, how to move tests written for another tool into flows |

## Related {#related}

- [AI Agent Flow Capture](/ai-agents/agent-flow-capture): saving the test an AI agent ran as a flow that a replay has verified.
- [Exploratory runs in CI](/ai-agents/exploratory-runs): adding a CI step that passes or fails on an AI agent's verdict.
- [Flow reference](/automation/flows): the flow file format that `run_flow` replays.
- [External access](/operate/external-access): letting another computer reach the relay, with Tailscale or a VPS.
