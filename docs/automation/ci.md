---
title: Run flows in CI
description: "Replay saved flows on every build in CI with tapflow flow run, which calls no AI model, and get those flows from Flow Capture, an AI agent or by hand."
---

# Run flows in CI

<a id="mcp-in-ci-cd"></a>

A CI job can upload each new build to the relay and replay your saved [flows](/automation/flows) on it with `tapflow flow run`. Replay calls no AI model, so it costs no model API calls and runs only the steps written in the flow, by the same rules each time. Whether a step passes still depends on what the app and the device do while it runs, such as how fast a screen loads or what the app's server returns. To have an AI model read the screen on every run instead, see [Exploratory runs](/ai-agents/exploratory-runs).

## Replay flows on every build {#deterministic-replay-—-the-main-ci-path}

<a id="running-in-ci"></a>

You need:

| What | Details |
|---|---|
| A runner with access to the relay | A self-hosted runner on the relay's network, or a relay reachable from outside it with [External access](/operate/external-access). By default, a GitHub-hosted runner cannot reach a relay on your LAN. |
| Runner tools | The `tapflow` CLI, plus `bash`, `curl` and `jq` for the upload. |
| A device | A simulator or emulator on a machine running the tapflow agent. The run resets it before the flows (see below), so use one nobody is testing on by hand. |
| The relay address | The relay's `ws://` or `wss://` address, in the repository secret `TAPFLOW_RELAY_URL`. |
| A token | An API-type token (`view, builds:write`) whose owner is not a Viewer, in the repository secret `TAPFLOW_TOKEN`. It lets the job upload the build and record the run. |
| Flows | YAML files in the repository, such as `.tapflow/flows/`. |

Add the job below. Change `MyApp.app.zip` to the build your earlier steps produce (an `.apk` for Android), and `--device` to the name of the device the flows run on.

```yaml
name: Flow smoke test

on:
  workflow_dispatch:
  push:
    branches: [main]

jobs:
  smoke:
    runs-on: [self-hosted, macos]

    steps:
      - uses: actions/checkout@v4

      # ... build MyApp.app.zip ...

      - name: Run flows
        shell: bash
        env:
          TAPFLOW_RELAY_URL: ${{ secrets.TAPFLOW_RELAY_URL }}
          TAPFLOW_TOKEN: ${{ secrets.TAPFLOW_TOKEN }}
        run: |
          set -eo pipefail
          # The upload API is the same relay over http.
          RELAY_HTTP="${TAPFLOW_RELAY_URL/#ws/http}"
          BUILD_ID=$(curl -sf -X POST "$RELAY_HTTP/api/v1/builds" \
            -H "Authorization: Bearer $TAPFLOW_TOKEN" \
            -F "file=@MyApp.app.zip" | jq -er '.id')
          [[ "$BUILD_ID" =~ ^[0-9]+$ ]]

          # flow run does not read TAPFLOW_RELAY_URL, so pass it with --relay.
          tapflow flow run .tapflow/flows/*.yaml \
            --relay "$TAPFLOW_RELAY_URL" \
            --device "iPhone 16 Pro" \
            --build "$BUILD_ID" \
            --junit report.xml

      - name: Publish report
        if: always()
        uses: actions/upload-artifact@v4
        with:
          name: flow-results
          path: |
            report.xml
            .tapflow/artifacts/
```

The `Run flows` step does three things:

- **Uploads the build.** `tapflow flow run` installs a build that is already on the relay, chosen by its ID, so the step first uploads the file with `POST /api/v1/builds` ([Upload from CI](/operate/ci-distribution)) and passes the ID it returns to `--build`. If the upload fails, the step stops before any flow runs.
- **Replays the flows on a reset device.** Before the first flow, the run resets the device once by default, to clear the app state an earlier run left. On iOS the reset also covers the keychain and privacy permissions of every app on the simulator. [`tapflow flow run`](/reference/cli#tapflow-flow-run) lists what each platform resets. A reset that fails is reported, and the run goes on without it. Without `--relay` the run would connect to `ws://localhost:4000`. It takes the token from `TAPFLOW_TOKEN`.
- **Ends with an exit code.** `0` means every flow that ran passed, `1` that a flow failed on the app, and `2` an environment problem such as the device, the agent, the relay or a command-line error. The job fails on `1` or `2`. The [exit codes](/automation/flows#exit-codes) are in the Flow reference. To keep a flaky flow from failing the job, add [`--retries`](/automation/flows#retries).

`Publish report` runs even when a flow fails (`if: always()`) and keeps the JUnit report and the screenshots of failed flows. The run is also recorded on the dashboard's [Flow Runs](/automation/runs) page, where you can open each flow's result and the screenshot and video the runner kept. In CI the runner prints the run's ID rather than a link, so the relay's address stays out of the log.

<a id="tips"></a>

Several jobs can run against the same relay at once when each uses a different device. A run that names a device already in use by another session fails with exit code `2`. To share flows across devices the relay chooses, use `--parallel` ([`tapflow flow run`](/reference/cli#tapflow-flow-run)).

## Where flows come from {#authoring-flows-with-an-agent}

A flow can come from any of these:

- **Flow Capture in the dashboard**: a teammate saves the taps and typing of a QA Session as a flow ([Flow Capture](/testing/flow-capture)).
- **An AI agent**: an AI agent such as Claude Code tests the app over MCP and saves the test it ran as a flow ([AI Agent Flow Capture](/ai-agents/agent-flow-capture)).
- **By hand**: write or edit the YAML yourself ([Flow reference](/automation/flows)).

To have an AI agent make one, connect it to the relay with a `.mcp.json` at the repository root:

```json
{
  "mcpServers": {
    "tapflow": {
      "command": "tapflow-mcp",
      "env": {
        "TAPFLOW_RELAY_URL": "${TAPFLOW_RELAY_URL:-ws://localhost:4000}",
        "TAPFLOW_TOKEN": "${TAPFLOW_TOKEN:-}"
      }
    }
  }
}
```

The file takes the relay address and token from the environment, so no token is kept in the repository. Do not write a real value or a placeholder into `env` in place of these: a value written there reaches the MCP server in place of the environment variable. When `TAPFLOW_TOKEN` is unset or empty, the MCP server reads the [token file](/ai-agents/mcp-server#token-file). To use the local default address, leave `TAPFLOW_RELAY_URL` unset rather than set to an empty value, because the MCP server refuses an empty address. The [MCP server](/ai-agents/mcp-server) page covers other AI agents.

Then describe the outcome you want rather than the taps, and ask for the flow and where to save it:

```text
Check that signing in with an email and password shows the orders list.
Then capture that test as a flow and save it to .tapflow/flows/login-smoke.yaml.
```

The AI agent records the test while it runs it, then calls `capture_flow`. That tool resets the device, replays the flow and returns the YAML only when the replay passes. If the device's agent is too old to reset it, only the app's data is cleared, and the answer says so. `capture_flow` writes no file: the AI agent saves the YAML where your request says. Before you commit it, read its header comment, which lists the steps marked `Fragile`, such as a coordinate-based tap.

## Flows an AI agent replays with run_flow {#replaying-verified-scenarios-with-run-flow}

An AI agent can replay a saved flow with the MCP `run_flow` tool, which uses the same engine as `tapflow flow run`. A pass there does not mean the flow passes in CI: `run_flow` resets nothing beyond the flow's own `clearState`, takes no secrets and records no run, while a CI run resets the device first by default. [Relationship to run_flow](/automation/flows#relationship-to-run-flow) has the details.

<!-- Old ids of sections that moved to other pages. Not shown; a visit to one is sent on to its
     data-moved-to (theme/MovedAnchors.vue), and docsMoves checks every target exists. -->
<div class="moved-anchors" hidden>
<a id="moved-sections"></a>
<a id="exploratory-runs-—-optional" data-moved-to="/ai-agents/exploratory-runs"></a>
</div>
