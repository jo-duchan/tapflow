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
| A runner with access to the relay | A self-hosted runner on the relay's network, or a relay the runner can reach from outside it. By default, a GitHub-hosted runner cannot reach a relay on your LAN. [How CI reaches the relay](/operate/ci-distribution#how-ci-reaches-the-relay) compares the options. |
| Runner tools | Node.js 22.14 or later with npm (on Node.js 23, 23.6 or later). If the runner has none, add `actions/setup-node` before the step. |
| A device | A simulator or emulator on a machine running the tapflow agent. The run resets it before the flows (see below), so use one nobody is testing on by hand. |
| The relay address | The relay's `ws://` or `wss://` address, in the repository secret `TAPFLOW_RELAY_URL`. |
| A token | An API-type token (`view, builds:write`) whose owner is not a Viewer, in the repository secret `TAPFLOW_TOKEN`. It lets the job upload the build and record the run. Create it in **Settings → Tokens** ([steps](/operate/ci-distribution#_1-generate-a-token)). |
| Flows | YAML files in the repository, such as `.tapflow/flows/`. |

The devices do not run on the CI runner. It uploads the build, sends each step of a flow to the relay, and decides from what the screen shows whether the step passed. The relay passes the steps on to the agent, which performs them on the device:

```mermaid
flowchart LR
    C["CI runner<br/>uploads the build<br/>runs the flows"]
    R["Relay<br/>keeps builds<br/>and run records"]
    A["Agent<br/>simulator or emulator"]

    C <-->|steps · screen| R
    R <-->|steps · screen| A
```

So the runner needs no simulator or emulator of its own. It needs a Mac only if the job also builds an iOS app.

Add the job below. Change `MyApp.app.zip` to the build your earlier steps produce (a simulator build for iOS, an `.apk` for Android; [accepted files](/operate/ci-distribution#prerequisites)), and `device` to the name of the device the flows run on.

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
        uses: jo-duchan/tapflow@v0.39.1
        with:
          relay: ${{ secrets.TAPFLOW_RELAY_URL }}
          token: ${{ secrets.TAPFLOW_TOKEN }}
          app-file: MyApp.app.zip
          label: ${{ github.head_ref || github.ref_name }}
          device: iPhone 16 Pro
          options: |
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

The `Run flows` step uses the tapflow action, which is part of the tapflow repository from v0.39.0. It installs the `tapflow` CLI of the version in its tag for this job only, so use the tag of the version your relay runs. Then it does three things:

- **Uploads the build.** The build appears in [App Center](/testing/app-center) with the `label` you give it. If the upload fails, the step stops before any flow runs.
- **Replays the flows on a reset device.** Before the first flow, the run resets the device once by default, to clear the app state an earlier run left. On iOS the reset also covers the keychain and privacy permissions of every app on the simulator. [`tapflow flow run`](/reference/cli#tapflow-flow-run) lists what each platform resets. A reset that fails is reported, and the run goes on without it.
- **Ends with an exit code.** `0` means every flow that ran passed, `1` that a flow failed on the app, and `2` an environment problem such as the device, the agent, the relay or a wrong input. The job fails on `1` or `2`. The [exit codes](/automation/flows#exit-codes) are in the Flow reference. To keep a flaky flow from failing the job, add [`--retries 1`](/automation/flows#retries) to `options`.

`Publish report` runs even when a flow fails (`if: always()`) and keeps the JUnit report and the screenshots of failed flows. The run is also recorded on the dashboard's [Flow Runs](/automation/runs) page, where you can open each flow's result and the screenshot and video the runner kept. The job's summary page on GitHub lists each flow's result, time and failure reason. It gives the run's ID rather than a link, so the relay's address stays out of it. To link the run, see [Link to the run](#run-link).

If you also run the job on pull requests, a self-hosted runner needs the `if:` condition in [Upload from CI](/operate/ci-distribution#github-actions-example), which skips pull requests from forks.

<a id="tips"></a>

Several jobs can run against the same relay at once when each uses a different device. A run that names a device already in use by another session fails with exit code `2`. To share flows across devices the relay chooses, leave out `device` and add `--parallel 3` to `options` ([Parallel runs](/reference/cli#flow-run-parallel)).

### Test a build already on the relay {#existing-build}

A scheduled job can test the newest build another job uploaded. Give `build: latest` in place of `app-file`, and say which build you mean:

```yaml
        with:
          relay: ${{ secrets.TAPFLOW_RELAY_URL }}
          token: ${{ secrets.TAPFLOW_TOKEN }}
          build: latest
          platform: ios
          app: com.example.app
          label: main
          device: iPhone 16 Pro
```

`label` has to be exactly the one the build was uploaded with. Give both `platform` and `app`: when the matching builds belong to more than one app or platform, the step stops with `2` instead of choosing. For one particular build, give its ID, as in `build: 42`.

### Link to the run {#run-link}

A link takes a reviewer from the job to the run's video and screenshots. Create a repository variable `TAPFLOW_DASHBOARD_URL` that holds the address the dashboard opens at, such as `https://tapflow.example.com` (on GitHub, **Settings → Secrets and variables → Actions → Variables**). Do not use a secret: GitHub replaces it with `***`, which breaks the link. Then add this under `with:` in the `Run flows` step:

```yaml
          dashboard-url: ${{ vars.TAPFLOW_DASHBOARD_URL }}
```

The link then appears in the log and the job summary, and in the `run-url` output for a step that comments on the pull request. Opening the run still takes a tapflow account, but anyone who can read the log sees the address. In a public repository, give an address you are willing to publish.

### Inputs and outputs {#action-inputs}

| Input | Description |
|---|---|
| `relay`, `token` | The relay's address and the token. Required. |
| `app-file` | The build file to upload and test. A glob such as `build/*.apk` works when it matches one file. |
| `build` | A build on the relay to test: `latest` or an ID. Give this or `app-file`. |
| `label`, `status` | With `app-file`, the label and the [review status](/testing/app-center#review-status) the build gets. With `build: latest`, only builds that have them. |
| `platform`, `app` | With `build: latest`, only builds of this platform (`ios` or `android`) and this bundle ID or package name. |
| `flows` | Flow files, one path or glob a line. `.tapflow/flows/*.yaml` by default. |
| `device` | The name of the device. It is booted when it is shut down. Without it or `--parallel`, exactly one device has to be booted. |
| `dashboard-url` | The address the dashboard opens at, to [link the run](#run-link). |
| `options` | Other [`tapflow flow run`](/reference/cli#tapflow-flow-run) options, one a line. A value with spaces needs no quotes. |

The outputs are for later steps in the job. Give the step an `id`, such as `flows`, and read them as <code v-pre>${{ steps.flows.outputs.failed }}</code>. They are set when a flow fails too, so a step that reads them needs `if: always()`.

| Output | Description |
|---|---|
| `build-id` | The ID of the build that was tested |
| `run-id` | The ID of the run's record on the relay. Empty when the run was not recorded. |
| `run-url` | The run's page on the dashboard. Empty without `dashboard-url`, or when the run was not recorded. |
| `exit-code` | The exit code |
| `total`, `passed`, `flaky`, `failed`, `skipped`, `not-run` | How many flows ended each way, as in the [result file](/reference/cli#flow-run-result-file). Empty when the step stopped before `tapflow flow run` started, such as on a failed upload. |

For a flow that types a [secret](/automation/flows#secrets), set the secret in the step's `env` and name it in `options`, as in `--secret LOGIN_PASSWORD`.

### Other CI services {#other-ci}

The action only calls the CLI, so any CI service can do the same with a script. Install the CLI on the runner in the version your relay runs, such as `npm install -g tapflow@0.39.1`. Set `TAPFLOW_TOKEN` and `TAPFLOW_RELAY_URL` from its secrets, and `GIT_BRANCH` from its variable for the branch:

```bash
set -eo pipefail
BUILD_ID=$(tapflow build upload MyApp.app.zip --relay "$TAPFLOW_RELAY_URL" --label "$GIT_BRANCH")
tapflow flow run .tapflow/flows/*.yaml \
  --relay "$TAPFLOW_RELAY_URL" \
  --device "iPhone 16 Pro" \
  --build "$BUILD_ID" \
  --junit report.xml
```

`flow run` and `build` take the token from `TAPFLOW_TOKEN`, but they do not read `TAPFLOW_RELAY_URL`, so pass the address with `--relay`. To act on the result in a later step, add [`--result`](/reference/cli#flow-run-result-file). For a table of the results and a link to the run, add [`--summary`](/reference/cli#flow-run-summary) and `--dashboard-url`.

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
