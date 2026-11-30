---
title: AI Agent QA
description: Test your app by having an AI agent such as Claude Code drive iOS simulators and Android emulators over MCP, and save the paths it checks as flows.
---

# AI Agent QA {#ai-agent-qa}

With AI Agent QA, you can ask an AI agent such as Claude Code to test your app on your team's iOS simulators and Android emulators. A request as short as "test the login screen" is enough. You can then save the steps that the AI agent took as a flow and run it in CI as a regression test.

The AI agent reaches the devices through tapflow's [MCP server](/ai-agents/mcp-server) and the relay. The MCP server is a Model Context Protocol (MCP) server. It gives the AI agent tools to read the screen and to send taps and typing. The relay is the tapflow server that serves the dashboard. It passes the AI agent's requests on to the devices. These are the same devices that teammates use in a [QA Session](/testing/qa-session).

## Connect an AI agent {#connect}

Set up the MCP server on the computer where you run the AI agent. First, create an API-type personal access token (PAT) in the dashboard. Then install the MCP server with npm, and register it in the AI agent's MCP settings with the relay's address and the PAT. See [MCP server](/ai-agents/mcp-server) for the steps.

The relay must be reachable from the computer where you run the AI agent. Nothing else needs to change on the relay.

With a hosted model, what the AI agent handles through the MCP server leaves your network, because all of it goes to the model. This includes screenshots, UI trees, run records and the text that the AI agent types.

## Test and watch {#test-and-watch}

Once the MCP server is set up, ask the AI agent to test a screen or a scenario. The AI agent can pick a device, install a build that was uploaded to the relay, and test the app by reading the screen and acting on it.

When the AI agent connects to a device, it gives you a link to watch the device live. The watch page is read-only, so nothing on it controls the device. Teammates who are signed in to the dashboard can open the same link if its address is reachable from their computers. See [Watch the device](/ai-agents/mcp-server#watch-the-device) for how that address is chosen.

## Save the path as a flow {#save-as-flow}

<a id="test-and-save"></a>

With [AI Agent Flow Capture](/ai-agents/agent-flow-capture), the AI agent can save the path that it checked as a flow. A flow is a YAML file that lists the test steps.

Before tapflow gives the flow to the AI agent, it resets the device and replays the flow from the start. The AI agent gets the flow only if that replay passes. The flow checks only the screens on that path, not the rest of the app.

## Run in CI {#ci}

A saved flow replays in CI without an AI model, so every run follows the same steps and costs no API calls. See [Run flows in CI](/automation/ci) in [Automation QA](/automation).

You can also run a scenario in CI without saving it as a flow. Instead, an AI agent judges the screen on every run. Results can then differ between runs, and every run costs calls to the model's API. See [Exploratory runs in CI](/ai-agents/exploratory-runs).

## Related {#related}

- [MCP server](/ai-agents/mcp-server): installing it, registering it with an AI agent, the tools it offers, and watching the device.
- [AI Agent Flow Capture](/ai-agents/agent-flow-capture): saving the path an AI agent checked as a flow, verified by a replay.
- [Exploratory runs in CI](/ai-agents/exploratory-runs): an AI agent judging the screen in a CI job, on every run.
- [Automation QA](/automation): where flows come from, replaying them, and their run records.
- [Manual QA](/testing): how teammates test builds in the browser themselves.
