---
title: Exploratory runs in CI
description: "Run a scenario that has no flow yet in CI, with an AI agent judging the app's screen on every run. Results can differ between runs and every run calls the model's API."
status: experimental
---

# Exploratory runs in CI

With an exploratory run, a CI step passes or fails on an AI agent's verdict about your app's screen, for a scenario that has no flow yet.

The AI agent reads the screen with its model on every run, so results can differ between runs and every run calls the model's API. For a scenario you check on every build, ask an AI agent to test it with [AI Agent Flow Capture](/ai-agents/agent-flow-capture) and save the test as a flow. CI then [replays the flow](/automation/ci) without calling a model.

Each run sends what the AI agent reads, such as screenshots, to the model. Do not run it on a build whose screens must stay inside your network.

## Prerequisites {#prerequisites}

| Requirement | Notes |
|-------------|-------|
| tapflow relay (always-on) | Reachable from the CI runner, with a tapflow agent connected to it and, for the example below, a booted iOS simulator. Store its address (`ws://` or `wss://`) as the `TAPFLOW_RELAY_URL` CI secret. |
| `TAPFLOW_TOKEN` | A personal access token (PAT) of the API type, with `view, builds:write`. Create it in **Settings → Tokens**, which Admins, Developers and QA can open. Store it as a CI secret. |
| `ANTHROPIC_API_KEY` | Claude Code signs in to the Anthropic API with it. Store it as a CI secret. |
| MCP server | `npm install -g @tapflowio/mcp-server` in the job, and a `.mcp.json` at the repo root that registers it. Use the one in [Authoring flows with an AI agent](/automation/ci#authoring-flows-with-an-agent): it hands the MCP server the step's `TAPFLOW_RELAY_URL` and `TAPFLOW_TOKEN`, so the AI agent reaches the relay the build was uploaded to. |
| Claude Code CLI | `npm install -g @anthropic-ai/claude-code` |
| Runner tools | `bash`, `curl` and `jq`, which the step below uses |

A runner hosted by GitHub cannot reach a relay on your LAN. Use a self-hosted runner on that network, or give the relay an address with [External access](/operate/external-access).

## Add the step {#add-the-step}

The step below is for GitHub Actions, after the step that builds `MyApp.app.zip`. It uploads the build, asks Claude Code to check the main screen on a booted iOS simulator, and passes or fails on the verdict Claude Code writes last.

```yaml
      - name: Exploratory check
        env:
          TAPFLOW_RELAY_URL: ${{ secrets.TAPFLOW_RELAY_URL }}
          TAPFLOW_TOKEN: ${{ secrets.TAPFLOW_TOKEN }}
          ANTHROPIC_API_KEY: ${{ secrets.ANTHROPIC_API_KEY }}
        run: |
          set -o pipefail
          # The MCP server takes the relay's ws:// address; the upload API is the same relay over http.
          RELAY_HTTP="${TAPFLOW_RELAY_URL/#ws/http}"
          BUILD_ID=$(curl -sf -X POST "$RELAY_HTTP/api/v1/builds" \
            -H "Authorization: Bearer $TAPFLOW_TOKEN" \
            -F "file=@MyApp.app.zip" | jq -er '.id')
          [[ "$BUILD_ID" =~ ^[0-9]+$ ]]

          claude --mcp-config .mcp.json --allowedTools "mcp__tapflow" -p "
            List available devices and connect to a booted iOS simulator.
            Install build $BUILD_ID and launch the app.
            Read the screen and check that the main screen loaded correctly.
            Disconnect from the device when you are done.
            End your answer with one line: TAPFLOW_VERDICT: pass, or TAPFLOW_VERDICT: fail followed by the reason.
          " | tee claude-output.txt

          tail -n 1 claude-output.txt | grep -Eq '^TAPFLOW_VERDICT: pass[[:space:]]*$'
```

Three parts of the step shape its result:

- `install_app` installs a build the relay already has, by its ID, not a file on the runner. So the step first uploads the build that the previous step made (here `MyApp.app.zip`), with the [builds API](/operate/ci-distribution), and gives the AI agent the ID it gets back. `pipefail` and the ID check stop the step when the upload fails, before `claude` runs.
- A `claude -p` run has no one to approve a tool call, so a call that needs approval is refused. `--allowedTools "mcp__tapflow"` approves the tapflow MCP server's tools in advance. It adds no other tool, so a call to Claude Code's own tools, such as running a shell command, is refused.
- `claude` exits with `0` when it finishes answering, even when its answer says the app is broken. The last line decides the step instead: it passes only when the output's final line is `TAPFLOW_VERDICT: pass`, so a run that ended early, wrote no verdict or ended on a fail fails too. The answer, with the reason for a fail, is in the job's log.

## Write the prompt {#write-the-prompt}

Describe the outcome to check rather than the taps to make, and name what shows it, such as a title or a button on the screen. "Verify the home screen shows the Welcome title" still holds when the layout changes; "tap the third item in the list" breaks when the list does. Keep the instruction to end with the `TAPFLOW_VERDICT` line: the step reads only the last line of the answer.

## Related

- [Run flows in CI](/automation/ci): the deterministic CI path, replaying saved flows with no model calls
- [MCP server](/ai-agents/mcp-server): installing it, connecting an AI agent, and the tools
