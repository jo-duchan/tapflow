---
title: Exploratory runs in CI
description: "Check a scenario that has no flow yet in CI, with an AI agent judging the app's screen on every run. Results can differ between runs and every run calls the model's API."
---

# Exploratory runs in CI

If a scenario has no flow yet, you can still check it in CI. An AI agent tests the app on a device, and its verdict passes or fails the CI step.

On every run the AI agent calls its model's API to judge the screen, so the verdict for the same scenario can differ between runs. For a scenario you check on every build, ask an AI agent to test it with [AI Agent Flow Capture](/ai-agents/agent-flow-capture) and save the test as a flow. You can then [replay the flow in CI](/automation/ci) without calling a model.

The AI agent sends what it reads, such as screenshots and the repository files it opens, to its model service, Anthropic's API in the example below. If those screens or files must not reach that service, do not use exploratory runs.

## Prerequisites {#prerequisites}

The example uses Claude Code in GitHub Actions.

| Requirement | Notes |
|-------------|-------|
| tapflow relay | Reachable from the CI runner whenever CI runs, with a tapflow agent connected to it. The tapflow agent is the process that runs the simulators and emulators, usually on a Mac. Store the relay's address (`ws://` or `wss://`) as the `TAPFLOW_RELAY_URL` CI secret. |
| Booted iOS simulator | The example's prompt connects to one. Boot it before the step runs. |
| `TAPFLOW_TOKEN` | An API-type personal access token (PAT) (`view, builds:write`). Create it in **Settings → Tokens**, which Admins, Developers and QA can open. Store it as a CI secret. |
| `ANTHROPIC_API_KEY` | Claude Code authenticates to the Anthropic API with it. Store it as a CI secret. |
| MCP server and Claude Code | Install both in the job: `npm install -g @tapflowio/mcp-server @anthropic-ai/claude-code` (Node.js 22.14 or later). With npm 12 or later, add `--allow-scripts=@anthropic-ai/claude-code`, or `claude` does not run. |
| `.mcp.json` | At the repository root, registering the MCP server. Use the one in [Authoring flows with an AI agent](/automation/ci#authoring-flows-with-an-agent). It hands the MCP server the step's `TAPFLOW_RELAY_URL` and `TAPFLOW_TOKEN`, so the AI agent reaches the relay the build was uploaded to. |
| Runner tools | `bash`, `curl` and `jq`, which the step below uses |

By default, a GitHub-hosted runner cannot reach a relay on your LAN. Use a self-hosted runner on that network, or make the relay reachable from outside it with [External access](/operate/external-access).

## Add the step {#add-the-step}

Add the step below after the step that builds `MyApp.app.zip`. It uploads the build, asks Claude Code to check on a booted iOS simulator that the home screen shows the Welcome title, and passes or fails on the verdict on the last line of Claude Code's output.

```yaml
      - name: Exploratory check
        shell: bash
        env:
          TAPFLOW_RELAY_URL: ${{ secrets.TAPFLOW_RELAY_URL }}
          TAPFLOW_TOKEN: ${{ secrets.TAPFLOW_TOKEN }}
          ANTHROPIC_API_KEY: ${{ secrets.ANTHROPIC_API_KEY }}
        run: |
          set -eo pipefail
          # The MCP server takes the relay's ws:// address. The upload API is the same relay over http.
          RELAY_HTTP="${TAPFLOW_RELAY_URL/#ws/http}"
          BUILD_ID=$(curl -sf -X POST "$RELAY_HTTP/api/v1/builds" \
            -H "Authorization: Bearer $TAPFLOW_TOKEN" \
            -F "file=@MyApp.app.zip" | jq -er '.id')
          [[ "$BUILD_ID" =~ ^[0-9]+$ ]]

          claude --mcp-config .mcp.json --allowedTools "mcp__tapflow" -p "
            List available devices and connect to a booted iOS simulator.
            Install build $BUILD_ID and launch the app.
            Read the screen and check that the home screen shows the Welcome title.
            Do only this check. Do not save a flow or clear the app's data.
            Disconnect from the device when you are done.
            End your answer with one line: TAPFLOW_VERDICT: pass, or TAPFLOW_VERDICT: fail followed by the reason.
          " | tee claude-output.txt

          tail -n 1 claude-output.txt | grep -Eq '^TAPFLOW_VERDICT: pass[[:space:]]*$'
```

Change the check in the prompt to your own scenario ([Write the prompt](#write-the-prompt)). Keep the line that forbids saving a flow or clearing the app's data: saving a flow resets the device, which teammates may also use. Drop "Do only this check" for a broader run, and cap the run as described below. The rest of the step works as follows:

- **Upload first.** The AI agent installs the app with the MCP server's `install_app` tool, which takes the ID of a build already on the relay, not a file on the runner. The step therefore uploads `MyApp.app.zip` through the [builds API](/operate/ci-distribution) first and passes the returned ID in the prompt. If the upload fails, the step stops before `claude` runs.
- **Tool approval.** A `claude -p` run has no one to approve a tool call, so a call that needs approval is refused. `--allowedTools "mcp__tapflow"` approves the tapflow MCP server's tools in advance. It does not limit the AI agent to those tools: a tool that your Claude Code settings already allow still runs, and so do tools that need no approval, such as reading files.
- **The verdict line.** `claude` exits with `0` when it finishes answering, even when its answer says the app is broken. The step checks the last line of the output instead and passes only when it is `TAPFLOW_VERDICT: pass`. A fail verdict, a missing verdict and a run that stopped early all fail the step. The answer, with the reason for a fail, is in the job's log.

A passing step reflects only the AI agent's judgment. tapflow does not check which tools the AI agent called or what it read, and the job's log keeps only its final answer. A problem with the device, the relay or the session also ends as a fail, so read the reason before treating a fail as an app bug.

The MCP server's guidance asks the AI agent to cover more than one check, so a run can take longer than the prompt suggests. It asks the AI agent to save a flow only when the prompt asks for one. The prompt above asks for one check and no flow, which the AI agent may still not follow exactly. To cap the step's time, set `timeout-minutes` on it. To limit Claude Code's API costs, pass `--max-budget-usd` to `claude`. If a run stops before the AI agent disconnects, the relay releases the device when the MCP server's connection closes.

## Write the prompt {#write-the-prompt}

Describe the outcome to check rather than the taps to make, and name what shows it, such as a title or a button on the screen. "Verify the home screen shows the Welcome title" still holds when the layout changes. "Tap the third item in the list" breaks when the list changes. Keep the instruction to end with the `TAPFLOW_VERDICT` line, because the step reads only the last line of the answer.

## Related

- [Run flows in CI](/automation/ci): the deterministic CI path, replaying saved flows with no model calls
- [MCP server](/ai-agents/mcp-server): installing it, connecting an AI agent, and the tools
