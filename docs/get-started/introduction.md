---
title: Introduction
description: tapflow is an open-source, self-hosted alternative to Appetize and BrowserStack App Live. An operator sets up one Mac, and teammates test apps on iOS simulators and Android emulators from a browser, without uploading builds to a cloud testing service. Also lists the three ways to use tapflow and defines the relay, agent, dashboard, build, MCP server, flow and session.
---

# Introduction

tapflow is an open-source tool that lets anyone on your team test iOS and Android apps in the browser. The simulators and emulators run on a Mac your team already has, so your app builds are never uploaded to a cloud testing service.

<a id="testing-paths"></a>

There are three ways to test with tapflow, and you can start with any of them.

- [Manual QA](/testing): teammates control a device directly from their browser.
- [AI Agent QA](/ai-agents): an AI agent controls a device through MCP.
- [Automation QA](/automation): saved test flows run automatically, without an AI model.

<VideoPlayer src="/media/tapflow-demo.mp4" poster="/demo-thumbnail.png" />

## Why tapflow

| Other options | Their problems |
|---------------|----------------|
| Appetize / BrowserStack | A paid cloud service, and app builds are uploaded to it |
| Physical devices | Purchase cost, loss, management overhead |
| Running simulators and emulators locally | Every team member needs a development setup for each platform: Xcode on a Mac for iOS, the Android SDK for Android |

## Operators and teammates {#who-does-what}

Only one person needs to set up tapflow and the Macs that run the devices. Everyone else joins through a browser.

If your team connects through Tailscale, each teammate must also install Tailscale on their computer.

| Who | What they do | Start here |
|---|---|---|
| Operator | Installs and configures tapflow, sets up the Mac that runs the devices, and creates the first Admin account. An Admin then invites the team. | [Quick Start](/get-started/quick-start) |
| Teammates (PO, PM, designers, backend engineers, QA) | Accept an invite, create an account, and test app builds in their browser. | [For teammates](/get-started/teammates) |

::: aside
Teammates with the QA, Developer or Admin role can also upload builds. Builds can also be uploaded from CI.
:::

## Key concepts

- **Relay** — the central server that connects the browser dashboard to the tapflow agents. It serves the dashboard, manages accounts and uploaded builds, and streams device screens and user input.

  Each team runs one relay on a Mac, a Linux server or in Docker. Keep it on the same local network (LAN) as the Macs that run the devices, so taps, swipes and the stream don't lag.
- **Agent** — the tapflow process that runs iOS simulators and Android emulators and streams their screens to the relay.

  It usually runs on a Mac. For Android-only setups, it can also run on Windows or Linux, both community-supported (see [Requirements → Windows](/operate/requirements#windows) and [Requirements → Linux](/operate/requirements#linux)).
  ::: aside
  In this documentation, "agent" always means the tapflow agent. AI tools such as Claude Code are called "AI agents" to tell them apart.
  :::
- **Dashboard** — the web interface where your team manages builds and tests apps in a browser.

  The relay serves it directly, so there is nothing separate to deploy.
- **Build** — the app package you upload to tapflow to test on a simulator or emulator.

  Supported formats are a simulator `.app.zip`, `.tar.gz` or `.tgz` for iOS, and an `.apk` for Android. Device `.ipa` files are not supported. Uploaded builds appear in **App Center**, the build library in the dashboard.
  ::: aside
  tapflow's App Center is unrelated to Microsoft App Center.
  :::
- **MCP server** — the program (`@tapflowio/mcp-server`) that connects AI agents to tapflow's devices through MCP.

  It lets an AI agent control a device while it tests. See [AI Agent QA](/ai-agents).
- **Flow** — a reusable test scenario written in YAML. It lists the steps to perform, such as tapping buttons, typing text and checking which elements appear on screen.

  A flow can be saved from Manual QA or by an AI agent, or written by hand, and it replays without an AI model. See [Automation QA](/automation).
- **Session** — a period in which one person, AI agent or flow run controls a device.

  While a session holds the device, nobody else can start controlling it. In Manual QA, the browser screen where you control the device is called a QA Session.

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

Teammates open the dashboard in a browser, pick a build in App Center and start a QA Session. Their clicks and keystrokes go through the relay to the device, and the device's screen streams back to the browser.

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

::: info Browser support
The screen arrives as an H.264 video stream. If the browser cannot decode it (usually because WebGL2 is unavailable), an iOS simulator falls back to a JPEG stream, and an Android emulator cannot be shown. See [Requirements](/operate/requirements#dashboard).
:::

## Next steps {#next-steps}

- [Quick Start](/get-started/quick-start): install tapflow on a Mac as the operator and follow it through to the first tap on your build.
- [For teammates](/get-started/teammates): start here if someone on your team sent you a tapflow address or invite link.
- [Ask an AI about tapflow](/get-started/ask-ai): get answers from your own AI tool, with or without an install.
