---
title: AI Agent QA
description: Have an AI agent such as Claude Code test your app on iOS simulators and Android emulators over MCP, and save those tests as flows.
---

# AI Agent QA {#ai-agent-qa}

With AI Agent QA, you can ask an AI agent such as Claude Code to test your app on your team's iOS simulators and Android emulators. A request as short as "test the login screen" is enough. If you ask for it together with the test, the AI agent can also save that test as a flow, which you can run in CI as a regression test.

## Connect an AI agent {#connect}

Set up tapflow's [MCP server](/ai-agents/mcp-server) on the computer where you run the AI agent, and register it with the AI agent. You need a personal access token (PAT) that you create in the dashboard, and the relay's address. The MCP server page has the steps.

The relay must be reachable from the computer where you run the AI agent. You do not need to change anything on the relay.

The AI agent sends what it reads through the MCP server, such as screenshots and UI trees, to its model. With a cloud model, as Claude Code and Codex use, that leaves your network, so do not ask it to test with data that must stay inside.

## Test and watch {#test-and-watch}

Once the MCP server is set up, ask the AI agent to test a screen or a scenario. The AI agent can pick one of the devices that teammates also use in a [QA Session](/testing/qa-session) and install a build of your app. It then tests the app by reading the screen and acting on it.

When the AI agent connects to a device, it is instructed to give you a link to watch the device live. The link only shows the device; nothing on that page controls it. Teammates can open the same link if they are signed in to the dashboard and the link's address is reachable from their computers. See [Watch the device](/ai-agents/mcp-server#watch-the-device) for how the link's address is chosen.

## Save the test as a flow {#save-as-flow}

<a id="test-and-save"></a>

With [AI Agent Flow Capture](/ai-agents/agent-flow-capture), the AI agent can save the test that it ran as a flow. A flow is a UI test written in tapflow's YAML format, which tapflow replays step by step. The [Flow reference](/automation/flows) describes the format.

Before tapflow hands the flow to the AI agent, it resets the device and replays the flow from the start. With an older tapflow agent, the reset clears only the app's data. The AI agent gets the flow only if that replay passes. The flow covers only the screens that test went through, and it checks a screen only where the AI agent chose an element to expect there. Without one, the replay checks only that each step could be done.

## Run in CI {#ci}

In CI, a saved flow replays without an AI model. Every run follows only the steps written in the flow and makes no calls to a model's API. See [Run flows in CI](/automation/ci) in [Automation QA](/automation).

A scenario that has no flow yet can also run in CI. An AI agent then judges the screen on every run of the CI job. Results can then differ between runs, and every run makes calls to the model's API. See [Exploratory runs in CI](/ai-agents/exploratory-runs).

## Related {#related}

- [MCP server](/ai-agents/mcp-server): installing it and registering it with an AI agent, the tools it offers, and watching the device.
- [AI Agent Flow Capture](/ai-agents/agent-flow-capture): saving the test an AI agent ran as a flow that a replay has verified.
- [Exploratory runs in CI](/ai-agents/exploratory-runs): running a scenario that has no flow yet in CI, with an AI agent judging the screen.
- [Automation QA](/automation): where flows come from, and replaying flows and reading their results.
- [Manual QA](/testing): how teammates test builds in the browser themselves.
