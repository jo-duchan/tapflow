---
title: Automation QA
description: Test your app by replaying saved YAML flows with tapflow flow run and no AI model, mostly in CI, and read the results on the dashboard's Flow Runs page.
---

# Automation QA {#automation-qa}

Automation QA is a way to test your app by replaying saved flows with `tapflow flow run`. A flow is a YAML file that lists taps, typing and the elements that should be on screen, in order. Replay uses no AI model, so a flow runs only the steps written in it, by the same rules every time, and costs no API calls. Whether a step passes still depends on what the app and the device do during the run. Teams mostly run their flows in CI, on every build.

## Where flows come from {#where-flows-come-from}

- **From Manual QA**: a teammate saves their taps, swipes and typing from a QA Session with [Flow Capture](/testing/flow-capture). Before export, the flow is replayed on the device in **Verify**. A flow that fails there can still be exported with **Export anyway**.
- **From AI Agent QA**: an AI agent saves the test it ran with [AI Agent Flow Capture](/ai-agents/agent-flow-capture).
- **By hand**: write a flow in the format of the [Flow reference](/automation/flows), or edit a saved one.
- **From Maestro**: convert a Maestro suite with [`tapflow flow import`](/automation/flows#importing-maestro-flows). A flow that cannot be converted in full, such as one with a command that has no tapflow step, is not written as a flow file. Its report lists what is missing.

## Run flows {#ci}

Run a flow on your own machine first with `tapflow flow run`, as in [Running flows](/automation/flows#running-flows). For every build, [Run flows in CI](/automation/ci) has a GitHub Actions job that uploads the build and replays your flows on it.

## Results {#replay-and-results}

When `tapflow flow run` has an API-type token (`view, builds:write`) whose owner is not a Viewer, the runner records the run on the dashboard's [Flow Runs](/automation/runs) page once it connects to the relay, unless you pass `--no-record`. A run that stops before then, such as one whose flow file does not parse, shows only in the command's output. If the relay refuses the record or does not answer, the runner prints a warning and the run goes on ([Recording runs](/automation/runs#recording)). Any teammate can open a run in the browser to see each flow's result, the screenshot and video the runner saved, and whether a failure came from the app or from the environment (the device, the agent or the relay).

## Related {#related}

- [Manual QA](/testing): how teammates test builds in the browser themselves.
- [AI Agent QA](/ai-agents): how an AI agent tests the app by driving a device over MCP.
