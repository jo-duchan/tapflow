---
title: AI Agent QA
description: Have an AI agent such as Claude Code test your app on your team's iOS simulators and Android emulators over MCP, and watch the device live. The AI agent can also save the test as a flow that CI replays without an AI model.
---

# AI Agent QA {#ai-agent-qa}

With AI Agent QA, you can ask an AI agent such as Claude Code to test your app on your team's iOS simulators and Android emulators over MCP. The AI agent can also save a test it ran as a flow, which CI can replay as a regression test without an AI model.

## Connect an AI agent {#connect}

Set up tapflow's [MCP server](/ai-agents/mcp-server) on the computer where you run the AI agent, and register it with the AI agent. That computer must be able to reach the relay. The relay itself needs no setup for this.

The MCP server needs the relay's address and a personal access token (PAT). Create an API-type token (`view, builds:write`) in the dashboard under **Settings → Tokens**. An Agent-type token (`agent`) does not work.

The AI agent sends what it reads through the MCP server, such as screenshots, UI trees and the results of its other requests, to its model. If that model runs in the cloud, as it usually does for Claude Code and Codex, that data leaves your network. Do not ask the AI agent to test with data that must stay on your network.

## Test and watch {#test-and-watch}

Once the MCP server is set up, ask the AI agent to test a screen or a scenario, for example "Test the sign-in screen on iOS." The AI agent is instructed to pick a free device from the device list that teammates use in a [QA Session](/testing/qa-session), install a build of your app, and then test the app by reading the screen and tapping, swiping and typing.

When the AI agent connects to a device, it is instructed to give you a link to watch the device live. If you do not get one, ask the AI agent for it. The page the link opens is view-only and cannot control the device. A teammate signed in to the dashboard can open the same link if its address opens in their browser too ([Watch the device an AI agent drives](/ai-agents/mcp-server#watch-the-device)).

While the AI agent holds a device, teammates see it in the device list as **AI agent is driving it** and cannot pick it. The AI agent cannot take a device that a teammate has open either. The device is free again once the AI agent disconnects from it or its MCP server stops.

## Save the test as a flow {#save-as-flow}

<a id="test-and-save"></a>

The AI agent records the steps of a flow only after it opens a capture, and steps it ran before that cannot be added later. On iOS, saving a flow resets the whole device the flow is verified on (see below), which clears the keychain and privacy permissions of every app on it, so other apps can be signed out. Have the AI agent use a device whose other apps do not need to stay signed in. Ask for the flow before the steps you want in it, most simply together with the test, as in "Test sign-in and save it as a flow." The AI agent can then save the test it ran as a flow with [AI Agent Flow Capture](/ai-agents/agent-flow-capture), if the replay below passes. A flow is a UI test written in tapflow's YAML format, which tapflow replays step by step. The [Flow reference](/automation/flows) describes the format.

Before tapflow returns the flow to the AI agent, it resets the device and replays the flow from the start, and it returns the flow only if that replay passes. With an older tapflow agent, the reset clears only the app's data. The flow holds the recorded steps that the AI agent chose to keep, which can leave out part of the test, plus the steps tapflow adds at the start so that it begins from a known state, such as clearing the app's data and launching the app. Where the AI agent set an expectation, an element that must be on screen after a step, the replay checks that the element is there. Without an expectation, the replay does not check how a step changed the screen ([What the replay checks](/ai-agents/agent-flow-capture#what-the-replay-checks)).

## Run in CI {#ci}

In CI, tapflow replays the steps of a saved flow and makes no calls to an AI model's API. See [Run flows in CI](/automation/ci).

A scenario that has no flow yet can also run in CI. An AI agent then judges the screen in every CI job, so results can differ between jobs and every job calls the model's API. See [Exploratory runs in CI](/ai-agents/exploratory-runs).

## Related {#related}

- [MCP server](/ai-agents/mcp-server): installing it and registering it with an AI agent, watching the device an AI agent drives, and the tools it offers.
- [AI Agent Flow Capture](/ai-agents/agent-flow-capture): how to save a flow, what the replay checks, and reading the header comment.
- [Exploratory runs in CI](/ai-agents/exploratory-runs): the prerequisites, adding the CI step and writing the prompt for a scenario that has no flow yet.
- [Automation QA](/automation): where flows come from, and replaying flows and reading their results.
- [Manual QA](/testing): how teammates test builds in the browser themselves.
