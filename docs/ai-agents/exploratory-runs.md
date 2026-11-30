---
title: Exploratory runs in CI
description: "Let an AI agent judge the app's screen in CI on every run. It is not deterministic and costs API calls, so it suits scenarios not yet pinned into a flow."
status: experimental
---

# Exploratory runs in CI

With an exploratory run, you can have an AI agent judge your app's screen in a CI job, for a scenario you have not saved as a flow yet, such as a new screen you are exploring.

The AI agent reads the screen with its model on every run, so results can differ between runs and every run costs API calls. For a scenario you check on every build, have the AI agent save it as a flow with [AI Agent Flow Capture](/ai-agents/agent-flow-capture); CI then [replays it](/automation/ci) with no model calls.

## Prerequisites {#prerequisites}

| Requirement | Notes |
|-------------|-------|
| tapflow relay (always-on) | Reachable from the CI runner, with a tapflow agent and a device ready. Store its address (`ws://` or `wss://`) as the `TAPFLOW_RELAY_URL` CI secret. A hosted runner cannot reach a relay on your LAN; use a self-hosted runner on that network, or give the relay an address from [External access](/operate/external-access). |
| `TAPFLOW_TOKEN` | An API-type personal access token (PAT, `view, builds:write`), created in **Settings → Tokens** (shown to Admins, Developers and QA). Store as a CI secret. |
| `ANTHROPIC_API_KEY` | The example signs `claude` in with it. Store as a CI secret. |
| MCP server | `npm install -g @tapflowio/mcp-server` in the job, and a `.mcp.json` at the repo root that registers it. The one in [Authoring flows with an AI agent](/automation/ci#authoring-flows-with-an-agent) hands the MCP server the step's `TAPFLOW_RELAY_URL` and `TAPFLOW_TOKEN`, so the AI agent reaches the relay the build was uploaded to. |
| Claude Code CLI | `npm install -g @anthropic-ai/claude-code` |

## Add the step {#add-the-step}

The step below is for GitHub Actions, on a runner with `bash`, `curl` and `jq`, after the step that builds `MyApp.app.zip`. It uploads the build, asks Claude Code to check the main screen on a booted iOS simulator, and passes or fails on the verdict Claude Code writes last.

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

Three parts of the step make it pass or fail for the right reason:

- `install_app` installs a build the relay already has, by its ID, not a file on the runner. The step uploads the build it made (here `MyApp.app.zip`) with the [builds API](/operate/ci-distribution) first and gives the AI agent the ID it gets back. `TAPFLOW_TOKEN` is an API-type token, so it may upload. `pipefail` and the ID check stop the step when the upload fails, before `claude` runs.
- A `claude -p` run has no one to approve a tool call, so a call that needs approval is refused. `--allowedTools "mcp__tapflow"` approves the tapflow MCP server's tools in advance. It adds no other tool: one that needs approval is still refused.
- `claude` exits with `0` when it finishes answering, even when its answer says the app is broken. The last line decides the step instead: it passes only when the output's final line is `TAPFLOW_VERDICT: pass`, so a run that ended early, wrote no verdict or ended on a fail fails too.

## Write the prompt {#write-the-prompt}

Describe the outcome to check rather than the taps to make. "Verify the home screen loaded" still holds when the UI changes; "tap the third item in the list" breaks when the list does. Keep the instruction to end with the `TAPFLOW_VERDICT` line: the step reads only that line of the answer.

## Related

- [Run flows in CI](/automation/ci): the deterministic CI path, replaying saved flows with no model calls
- [MCP server](/ai-agents/mcp-server): installing it, connecting an AI agent, and the tools
