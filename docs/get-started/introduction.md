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

<VideoPlayer src="/media/tapflow-demo.mp4" poster="/demo-thumbnail.png" />

## Why tapflow

| Solution | Problem |
|----------|---------|
| Appetize / BrowserStack | Subscription fees, and app builds are uploaded to their cloud |
| Physical devices | Purchase cost, loss, management overhead |
| Xcode / Android Studio directly | Every team member needs a development setup: a Mac with Xcode for iOS, Android Studio for Android |

## Operators and teammates {#who-does-what}

Two kinds of people use tapflow. One operator installs it, and the rest of the team needs nothing installed.

| Who | What they do | Start here |
|---|---|---|
| Operator | Installs and runs tapflow on a Mac. Creates the admin account, uploads builds and invites the team. | [Quick Start](/get-started/quick-start) |
| Teammates (PO, PM, designers, backend engineers, QA) | Open the address the operator sent, sign in and test builds in the browser. | [For teammates](/get-started/teammates) |

## Key concepts

- **Relay** — the server between the dashboard and the agents. It serves the dashboard, stores accounts and uploaded builds, and carries the device screen and your input between the browser and an agent. A team runs one.
- **Agent** — the tapflow process that runs iOS simulators and Android emulators and sends their screens to the relay. It usually runs on a Mac. For Android alone it can also run on Windows (see [Requirements](/operate/requirements#windows)).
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
- **Session** — one device in use by a person, an AI agent or a flow run. Nobody else can pick a device while a session holds it. In Manual QA, the browser screen where you drive the device is called a QA Session.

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

As the team grows, the relay runs on its own host and more agent Macs connect to it.

```mermaid
flowchart TD
    B["Browser (Team)"]
    R["Relay host<br/>Mac or Linux, same LAN"]
    A1["Agent Mac 1<br/>iOS · Android"]
    A2["Agent Mac 2<br/>iOS · Android"]
    More["Agent Mac N<br/>iOS · Android"]

    B <-->|WebSocket| R
    R <-->|WebSocket outbound| A1
    R <-->|WebSocket outbound| A2
    R -.->|WebSocket outbound| More
```

1. An agent connects outbound to the relay, so an agent Mac needs no inbound firewall rules.
2. Teammates open the dashboard in a browser, pick a build in App Center and start a QA Session.
3. Clicks and keystrokes reach the device in real time; the screen streams back to the browser.

::: info Streaming format by platform
- **iOS** Simulator: H.264 stream at up to 30 fps (JPEG on older browsers)
- **Android** Emulator: H.264 stream at 30 fps by default

Visual quality and latency may differ between the two. The resolution follows how the person who starts the session reaches the relay, and each browser picks its own decoder. See [Stream quality](/operate/streaming-quality).
:::

## Next steps {#next-steps}

- [Quick Start](/get-started/quick-start): install tapflow on a Mac as the operator and follow it through to the first tap on your build.
- [For teammates](/get-started/teammates): start here if someone on your team sent you a tapflow address or invite link.
