---
title: Introduction
description: tapflow is an open-source, self-hosted alternative to Appetize and BrowserStack App Live. An operator sets up one Mac, and teammates test apps on iOS simulators and Android emulators from a browser, without uploading builds to a cloud testing service. Also lists the three ways to use tapflow and defines the relay, agent, dashboard, build, MCP server, flow and session.
---

# Introduction

tapflow is an open-source tool that lets anyone on your team test iOS and Android apps in the browser. The simulators and emulators run on a Mac your team already has, so your app builds are never uploaded to a cloud testing service.

<a id="testing-paths"></a>

There are three ways to test with tapflow, and you can start with any of them.

- [Manual QA](/testing): teammates drive a device in the browser.
- [AI Agent QA](/ai-agents): an AI agent drives a device over MCP.
- [Automation QA](/automation): saved flows replay with no AI model.

Most pages of AI Agent QA and Automation QA are marked Experimental. Manual QA's are not.

<VideoPlayer src="/media/tapflow-demo.mp4" poster="/demo-thumbnail.png" />

## Why tapflow

| Solution | Problem |
|----------|---------|
| Appetize / BrowserStack | A paid cloud service, and app builds are uploaded to it |
| Physical devices | Purchase cost, loss, management overhead |
| Running simulators and emulators locally | Every team member needs a development setup for each platform: Xcode on a Mac for iOS, the Android SDK for Android |

## Operators and teammates {#who-does-what}

Two kinds of people use tapflow. One operator installs and runs it, and the rest of the team only needs a browser. The exception is a team that reaches tapflow through Tailscale: each teammate's computer then needs Tailscale too.

| Who | What they do | Start here |
|---|---|---|
| Operator | Sets up the relay and the Mac that runs the devices, and creates the first Admin account. An Admin then invites the team. | [Quick Start](/get-started/quick-start) |
| Teammates (PO, PM, designers, backend engineers, QA) | Open the invite link, sign up and test builds in the browser. Builds come from CI or from teammates with the QA, Developer or Admin role. | [For teammates](/get-started/teammates) |

## Key concepts

- **Relay** — the tapflow server between the browser and the agents. It serves the dashboard, stores accounts and uploaded builds, and carries the device screen and your input. A team runs one, on a Mac, a Linux server or in Docker, on the same LAN as the Macs that run the devices.
- **Agent** — the tapflow process that runs iOS simulators and Android emulators and sends their screens to the relay. It usually runs on a Mac. For Android alone it can also run on Windows, which is community-supported (see [Requirements](/operate/requirements#windows)).
  ::: aside
  "Agent" always means the tapflow agent, and an AI tool such as Claude Code that drives a device over MCP is called an "AI agent".
  :::
- **Dashboard** — the tapflow screens you open in a browser. The relay serves it, so there is nothing separate to deploy.
- **Build** — the app file you test, built for a simulator or emulator: `.app.zip` or `.tar.gz`/`.tgz` for iOS, `.apk` for Android. A device `.ipa` does not work. Builds are uploaded to **App Center**, the build list in the dashboard.
  ::: aside
  tapflow's App Center is unrelated to Microsoft App Center.
  :::
- **MCP server** — `@tapflowio/mcp-server`, the program an AI agent uses to drive tapflow's devices. See [AI Agent QA](/ai-agents).
- **Flow** — a YAML file that lists steps in order, such as taps, typing and the elements that should be on screen. It replays with no AI model. A flow can be saved from Manual QA or by an AI agent, or written by hand. See [Automation QA](/automation).
- **Session** — one person's, AI agent's or flow run's use of a device. While a session holds the device, nobody else can start using it. In Manual QA, the browser screen where you drive the device is called a QA Session.

## How it works

The simplest setup is one Mac. `tapflow start` runs the relay and an agent together on that Mac, and teammates open its address in a browser.

```mermaid
flowchart LR
    B["Browser (Team)"]
    subgraph M["One Mac (tapflow start)"]
        R["Relay"]
        A["Agent<br/>iOS simulators<br/>Android emulators"]
    end

    B <-->|HTTP · WebSocket| R
    R <--> A
```

As the team grows, the relay can run on its own host on the same LAN, and more Macs that run the devices connect to it. tapflow does not support a relay on a cloud service. Each agent opens the connection to the relay, so the Macs that run the devices need no inbound firewall rules.

```mermaid
flowchart TD
    B["Browser (Team)"]
    R["Relay host<br/>Mac, Linux or Docker<br/>same LAN"]
    A1["Mac 1 that runs devices<br/>iOS · Android"]
    A2["Mac 2 that runs devices<br/>iOS · Android"]
    More["Mac N that runs devices<br/>iOS · Android"]

    B <-->|HTTP · WebSocket| R
    A1 -->|connects to| R
    A2 -->|connects to| R
    More -.->|connects to| R
```

Teammates open the dashboard in a browser, pick a build in App Center and start a QA Session. Their clicks and keystrokes go through the relay to the device, and the device's screen streams back to the browser.

::: info Browser support
The screen arrives as an H.264 video stream. A browser that cannot decode it, usually one without WebGL2, gets a JPEG stream for an iOS simulator instead, but cannot show an Android emulator. See [Stream quality](/operate/streaming-quality).
:::

## Next steps {#next-steps}

- [Quick Start](/get-started/quick-start): install tapflow on a Mac as the operator and follow it through to the first tap on your build.
- [For teammates](/get-started/teammates): start here if someone on your team sent you a tapflow address or invite link.
