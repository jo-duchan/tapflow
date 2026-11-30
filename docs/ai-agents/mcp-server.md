---
title: MCP Server
description: "Install @tapflowio/mcp-server and connect an AI agent to it. The AI agent hands you a link to watch, live, the device it is driving."
status: experimental
---

# MCP Server

With `@tapflowio/mcp-server`, an AI agent such as Claude Code or Codex can use the iOS simulators and Android emulators your team runs with tapflow: boot them, install a build, read the screen, and tap and type on it.

You can then ask the AI agent to test a screen, to [save that test as a flow](/ai-agents/agent-flow-capture), or to [repair a flow that failed in CI](#fix-a-failed-run).

Set this up on the computer where you run the AI agent. Install the MCP server, then register it with the AI agent along with a token and the relay's address. The relay is the tapflow server that serves the dashboard. The relay must be reachable from that computer. Nothing changes on the relay. If that computer cannot reach the relay yet, see [External access](/operate/external-access).

The AI agent sends what it reads through the MCP server, such as screenshots and UI trees, to its model. With a model that runs in the cloud, as Claude Code's does and Codex's does by default, that leaves your network, so do not ask it to test with data that must stay inside.

<a id="when-to-use-this"></a>

## Prerequisites

- A tapflow relay that the AI agent's computer can reach.
- A **personal access token (PAT)** created in the dashboard: **Settings → Tokens → New token**, Type **API** (`view, builds:write`). The Tokens page is shown to Admins, Developers and QA.

## Installation

```sh
npm install -g @tapflowio/mcp-server
```

## Setup

### Claude Code

Register tapflow with the `claude mcp add` command:

```sh
claude mcp add tapflow \
  --env TAPFLOW_RELAY_URL=ws://localhost:4000 \
  --env TAPFLOW_TOKEN=tflw_pat_your_token_here \
  -- tapflow-mcp
```

This registers tapflow for you only (`--scope local`, the default). To share the registration with the team, add `--scope project`, which saves it to `.mcp.json` in the repository. Then leave `TAPFLOW_TOKEN` out and [keep the token in a file](#token-file): a token in `.mcp.json` reaches everyone who has the repository.

For a relay on another computer, use its address: `ws://<host>:4000` on your network, or the `wss://` address you gave it with [External access](/operate/external-access).

### Other MCP clients (Cursor, VS Code, Codex)

Any MCP-compatible client can use tapflow. Add the following to the client's MCP configuration; where that file lives, and whether it uses this `mcpServers` shape, is in the client's own documentation:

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

## Environment variables

| Variable | Description | Default |
|----------|-------------|---------|
| `TAPFLOW_RELAY_URL` | Relay WebSocket URL | `ws://localhost:4000` |
| `TAPFLOW_TOKEN` | The PAT from [Prerequisites](#prerequisites). Leave it out, or empty, to read the [token file](#token-file) | (none) |
| `TAPFLOW_TOKEN_FILE` | Path of the token file | `~/.config/tapflow/credentials.json` |

## Keep the token in a file {#token-file}

Without `TAPFLOW_TOKEN`, the MCP server reads its token from a file, so the token stays out of the MCP registration and out of the repository. Store one with `tapflow token set`, which asks for the token (or reads it from stdin), checks it with the relay, then writes it. On a computer without the `tapflow` CLI, write the file by hand in the shape below.

```json
{
  "version": 1,
  "relays": {
    "http://localhost:4000": { "token": "tflw_pat_your_token_here" }
  }
}
```

- The file is the path in `TAPFLOW_TOKEN_FILE` when that is set, else `tapflow/credentials.json` under `XDG_CONFIG_HOME` when that is set, else `~/.config/tapflow/credentials.json`. It is on the computer that runs the MCP server, not on the relay host.
- Each relay has its own token, keyed by the relay address's origin. Write `ws://` as `http://` and `wss://` as `https://`. `localhost`, `127.0.0.1` and `[::1]` share one entry, written as `http://localhost:<port>`.
- The file holds a token, so keep it at mode `600`, readable only by you. The MCP server warns when other users can read it (not checked on Windows).

`TAPFLOW_TOKEN`, when set, wins over the file and is never replaced by it. To move a registered `TAPFLOW_TOKEN` into the file, remove it from the MCP registration.

To replace a token, write the new one to the file. There is no need to register again or restart.

When the relay refuses a request, the MCP server retries it once if the file by then holds a different token. When a token is revoked, the relay closes the connection right away, and the next tool call reads the file and reconnects if the token in it changed. The relay releases the sessions the old connection held, so the AI agent has to call `connect_device` again.

::: details Without a token, on the relay host
<a id="without-a-token"></a>

On the relay host itself, an MCP server connected straight to the relay's own port can start and send input without a token, but it cannot read the screen. The tools that read over HTTP need one: `screenshot`, `query_ui_tree`, `tap` with `element`, `run_flow` steps that find an element, `capture_flow`, `list_builds`, `list_runs` and `get_run`. While a capture is open, `type_text` reads the screen over HTTP too, and without a token its text is kept as a secret. So the [typical workflow](#typical-workflow) needs a token there too.

Anywhere else, including through a tunnel or from a container, even when the address is `localhost`, the relay refuses a connection without a token. When that refusal arrives on the MCP server's first request, the server exits; its error says which relay refused, where the token came from, and how to fix it.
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

The MCP server runs as a local process on the AI agent's computer and talks to your self-hosted relay. The relay passes the requests on to the tapflow agent at the bottom. The tapflow agent is the process that runs the simulators and emulators. It runs on a Mac. On Windows it can run Android emulators only, a setup the maintainers do not test ([Requirements](/operate/requirements#windows)).

::: aside
On these pages, "agent" alone means the tapflow agent.
:::

## Typical workflow

Once it is registered, ask the AI agent something like "test the login screen". The AI agent drives a device after `connect_device` joins the device's session, and `disconnect_device` frees the device for others. It typically calls the tools in this order:

```text
get_testing_guide  → read what to cover and how to report (once, before testing)
list_devices       → get available devices and sessionIds
connect_device     → join a session, hand the person the watch link
boot_device        → wait for the device to be ready (skip if already booted)
install_app        → install the build
launch_app         → launch the app
query_ui_tree      → read the screen (screenshot only for something visual)
tap / swipe / ...  → interact
query_ui_tree      → check the result → repeat
disconnect_device  → end the session, freeing the device for others
```

`boot_device` is skipped when `list_devices` already returns `"status": "booted"` for the device. To save the test as a flow, the AI agent opens a capture first, with `connect_device` and `capture: true`, then runs the test, and ends with `list_captured_steps` and `capture_flow` before `disconnect_device`. See [AI Agent Flow Capture](/ai-agents/agent-flow-capture).

## What the AI agent is told {#agent-guidance}

A request as short as "test the login screen" is enough because the MCP server tells the AI agent how to test. The guidance covers inputs, screen states, navigation and the app's lifecycle, so you do not list each case. The guidance comes in two pieces:

- **Server instructions**, which the MCP server sends once when the AI agent connects: the order of the tools, reading the screen with `query_ui_tree` rather than screenshots, releasing the device when done, and what a refused boot or an unconfirmed input means.
- **`get_testing_guide`**, a tool the AI agent calls before it tests: which cases to cover, what these tools cannot test, how to check a finding before calling it a bug, how to save a verified test as a flow, and the report format.

::: details Which clients receive the server instructions, and their size
Clients that support MCP server instructions add them to the AI agent's context: Claude Code and VS Code do, and Gemini CLI does in trusted folders. Codex reads only their first 512 characters, as the description of tapflow's tools, so the rules that matter most come first. `connect_device`'s description repeats the two that matter most, for clients that take none of the instructions.

The instructions are about 1,900 characters (roughly 450 tokens) in every session. The testing guide is about 5,800 characters (roughly 1,400 tokens), spent only when the AI agent calls it.
:::

## Watch the device an AI agent drives {#watch-the-device}

When the AI agent starts testing, it should give you a link to watch the device it drives, live. The link is the `watchUrl` that `connect_device` returns, and the tool's description tells the AI agent to hand it to the person who asked for the test. If it does not, ask it for the `watchUrl`.

Anyone you send the link to can watch if they are signed in to the dashboard. The link is the only way in, since the dashboard has no list of these sessions, and up to 4 browser tabs can watch one session at a time, whoever opened them.

Watching is read-only: nothing you click reaches the device, and there is no sound. Whatever the AI agent types shows on the device's screen, so do not test with values the team should not see.

A teammate who opens the QA Session's device list sees the device as in use, with **AI agent is driving it** as the reason.

**Agent activity** beside the device lists what the AI agent does, in the order it happens:

- Each tap or swipe is also drawn on the device in blue as it arrives; a swipe draws a line from where it started to where it lifted.
- Typing shows as a count of characters, and the URL opened or the character key pressed is not named.
- When a flow runs through `run_flow` or `tapflow flow run`, each step is a row with the actions taken in it underneath. Steps start open and can be collapsed.
- The log keeps the latest 100 entries and is not stored, so it starts when you open the page.

If the AI agent's connection drops briefly, the page keeps the last picture and waits for it to come back. The watch ends when the AI agent finishes with the session (`disconnect_device`) or another teammate starts using the device. The last picture and the log then stay until you close the page.

::: details How the link address is chosen
If the relay has an address teammates can open (a tunnel or `relay.url`), the link uses it, and you can share it with teammates as it is. Otherwise, including when `relay.url` is a `localhost` address, the MCP server builds the link from the `TAPFLOW_RELAY_URL` it connected with. For example, connected with `ws://localhost:4000`, the link starts with `http://localhost:4000/automation/sessions/` and opens only on the computer running the MCP server. For an address to send to teammates, see [External access](/operate/external-access).
:::

## Fix a failed run {#fix-a-failed-run}

When `tapflow flow run` fails in CI, an AI agent can read the run and repair the flow. Ask it something like "fix last night's failed CI run", and it uses the tools in this order:

```text
list_runs   → find the failed run (status: failed)
get_run     → which step failed and why, the screen at that moment, and the flow file's path
(edit)      → change the YAML at the recorded path
run_flow    → replay the fixed flow on a device to check it
```

- A recorded flow file path is as `tapflow flow run` or `run_flow` was given it, relative to the directory it ran in (the CI job's working directory, for a CI run). The AI agent finds that file in its own checkout.
- Run records are only read. The AI agent replays the flow itself with `run_flow`; nothing re-runs the CI job.
- `get_run` returns screenshots of up to 4 failed flows, 4 MB in all, with the record. A passed flow's last screen and the videos are not included; open the run's page at the result's `url` to see them.
- A failure whose `failureKind` is `environment` was the device, the tapflow agent or the relay, not the app or the flow. There is nothing to fix in the flow.

The result's `url` is built from the `TAPFLOW_RELAY_URL` the MCP server connected with. Unlike the watch link, it does not use the relay's public address, so a server that connected by a name inside a container network (such as `ws://relay:4000`) gets a link a browser cannot open.

For when runs are recorded and what the dashboard shows, see [Flow Runs](/automation/runs).

## Available tools

### Devices and sessions {#tools-devices}

| Tool | Description |
|------|-------------|
| `list_devices` | List connected simulators and emulators, with their `sessionId`s |
| `connect_device` | Join a session (required before controlling a device). Returns `watchUrl`, the [watch link](#watch-the-device). With `capture: true`, records what the AI agent does for a flow, and `capture: false` ends that ([AI Agent Flow Capture](/ai-agents/agent-flow-capture)) |
| `disconnect_device` | Leave a session. The device keeps running and is free for others |
| `boot_device` | Boot a simulator or emulator. Waits up to 3 minutes for it to be ready |
| `shutdown_device` | Power the device down (frees resources; forces a cold boot next time). Waits up to 30 seconds |

A `list_devices` response can also carry values set in the dashboard: `displayName` (a name an Admin gave the device), `hidden` (an Admin hid it from the list) and `favourite` (the token owner starred it). They are for the dashboard's display and don't affect which devices you can use. A hidden device is still listed and can be connected to, and you refer to a device by its `name`, not its `displayName`. See [Organize the device list](/testing/qa-session#organize-devices).

### Reading the screen {#tools-screen}

| Tool | Description |
|------|-------------|
| `query_ui_tree` | Read the on-screen UI as a structured accessibility tree (role, label, identifier, frame) |
| `screenshot` | Capture the current screen as PNG, or as JPEG when requested. An Android tapflow agent that cannot produce JPEG (an older one, or a failed conversion) answers PNG |

### Input {#tools-input}

| Tool | Description |
|------|-------------|
| `tap` | Tap an element (`element`: an identifier or label from `query_ui_tree`), or a screenshot coordinate where the tree names nothing. An element is tapped where the device says a touch reaches it, so a tab bar or sheet over its centre does not take the tap; a covered element fails, naming what covers it. A device that cannot judge this (an older tapflow agent, say) gets the centre of the element's frame, and the result's `reach` is `unchecked`. `holdMs` presses and holds (a long press; on Android's adb fallback this needs a current agent, see [Holding an element](/automation/flows#holding-an-element)) |
| `swipe` | Swipe between two coordinates |
| `type_text` | Type text into the focused field |
| `press_key` | Press a keyboard key |
| `press_button` | Press a hardware button (home, lock, etc.) |

### Apps {#tools-apps}

| Tool | Description |
|------|-------------|
| `list_builds` | List the apps and builds on the relay (where the `buildId` for `install_app` and `launch_app` comes from) |
| `install_app` | Install a build. Waits up to 2 minutes |
| `launch_app` | Launch an installed app. Waits up to 15 seconds. Returning does not mean the first screen is up (iOS: the process started; Android: a first frame, which can be a splash), so the AI agent should read the tree next. `arguments` and `env` pass [launch arguments](/automation/flows#launch-arguments). The result's `applied` names the keys the app received, [launch defaults](/reference/configuration#launch-defaults) included |

### Flows and runs {#tools-flows}

| Tool | Description |
|------|-------------|
| `run_flow` | Replay a YAML flow deterministically (no further model calls). Also how an AI agent pinches, turns or folds the device: a [`pinch`](/automation/flows#pinch), [`setOrientation` or `setPosture`](/automation/flows#orientation-and-posture) step |
| `list_captured_steps` | The open capture's numbered steps, how each is named, and what each may expect ([AI Agent Flow Capture](/ai-agents/agent-flow-capture)) |
| `capture_flow` | Make a flow of the captured steps by the AI agent's choices, reset the device as CI does and replay it. Returns the YAML only if it passes ([AI Agent Flow Capture](/ai-agents/agent-flow-capture)) |
| `list_runs` | List the run records `tapflow flow run` left on the relay, newest first, 10 at a time by default (filter by status, build, flow name, CI or local) |
| `get_run` | Read one run record: each failed flow's steps (a passed flow's step count), failure message and file path, and screenshots of up to 4 failed flows |
| `get_testing_guide` | How to test a mobile feature with these tools: cases to cover, what cannot be tested here, how to avoid false bugs, how to save a verified flow, and the report format |

## Related {#related}

- [AI Agent Flow Capture](/ai-agents/agent-flow-capture): saving the test an AI agent ran as a flow that a replay has verified.
- [Exploratory runs in CI](/ai-agents/exploratory-runs): adding a CI step that passes or fails on an AI agent's verdict.
- [Flow reference](/automation/flows): the flow file format that `run_flow` replays.
- [External access](/operate/external-access): letting another computer reach the relay, with Tailscale or a VPS.
