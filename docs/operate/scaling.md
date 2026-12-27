---
title: Scaling Mac resources
description: "Add Macs to run more devices at once, what limits how many devices one Mac runs, watch each Mac's CPU and RAM on the Mac Resources page, and tell agents apart by name."
---

# Scaling Mac resources {#scaling-mac-resources}

Add Macs to the same relay to run more simulators and emulators at once. Each Mac runs its own tapflow agent, and its devices join the list teammates pick from in a QA Session. Keep every Mac on the same LAN as the relay, as in [Deployment options](/operate/deployment). Otherwise taps, swipes and the stream on its devices can lag.

## Add a Mac {#adding-a-second-mac}

1. Install the relay's version of tapflow on the new Mac (`npm install -g tapflow@<version>`, with the version `tapflow --version` prints on the relay host), then prepare the platforms it will run with `tapflow setup` ([Environment setup](/operate/environment-setup)). If the relay runs 0.38.0 or older, [upgrade it](/operate/relay-operations#upgrade) first: when npm 12 or later installs those versions, iOS simulators do not work properly.
2. Create an Agent-type token (scope `agent`) as an Admin, in **Settings → Tokens** ([Agents](/operate/agents#remote-relay-authentication)).
3. Start the agent on the new Mac with the relay host's LAN address, not `localhost`, which on that Mac would be the Mac itself:

   ```sh
   tapflow agent start --relay ws://192.168.x.x:4000 --token tflw_pat_xxxxxxxx
   ```

   Use `wss://` and the relay's host name if the relay serves [HTTPS](/operate/https). The agent starts for every platform the Mac can run. To run only one, add `--platform ios` or `--platform android`.

The agent connects out to the relay, so the new Mac needs no inbound port. Its devices appear in the QA Session device list once it connects. Each one boots when a teammate picks it.

## How many devices a Mac runs {#simulators-per-mac}

tapflow sets no fixed number of devices per Mac. Each simulator or emulator takes memory and CPU, and three rules keep a busy Mac from taking on more:

- **CPU or RAM over the limit**, 80% by default: teammates cannot start a session on that Mac. When only RAM is over, they can still pick a device that is already running. While a device is booting on the Mac, its CPU use is not counted, because the boot raises it ([Pick a Mac](/testing/qa-session#select-mac)). Change the limit with `TAPFLOW_RESOURCE_THRESHOLD_PERCENT` on the relay host.
- **One boot at a time**: a Mac boots one device at a time, but a teammate's device waits at most a minute: after that it boots even while another device is still booting. A flow run waits and tries again by itself. An AI agent is told that the Mac is busy and to try again in about 30 seconds.
- **Devices flow runs and AI agents keep running**: the number they can keep running at once on a Mac is half its memory in GB, at least 1 and at most 8, and an Android emulator counts as two. On a 16 GB Mac that is eight iOS simulators, four Android emulators, or a mix such as four simulators and two emulators. This is a cap, not a promise: the CPU and RAM limit above still applies. Change the number with `TAPFLOW_MAX_AUTOMATED_DEVICES` on the relay host. Sessions teammates open are not counted.

Both variables are in [Relay](/reference/configuration#relay-variables). When teammates often find every Mac busy, add a Mac.

## Watch Mac usage {#monitoring}

<a id="mac-resources"></a>

Open **Mac Resources** in the dashboard's sidebar to see each Mac's CPU and RAM use over time, and which Mac is close to the limit before sessions are refused. Every role can open it.

| Element | What it shows |
|---|---|
| **Macs** list | Macs connected now or with usage recorded in the last 30 days, by name. A green dot marks a Mac whose agent is connected. Pick one to see its charts. |
| **CPU %** and **RAM %** charts | The Mac's use over the chosen range, with the current value. |
| Range | **1h**, **6h**, **24h** (the default) or **7d**. |

The relay stores one value per Mac each minute and keeps 30 days. When one Mac runs both an iOS and an Android agent, it appears once.

## Agent names {#agent-names}

Each agent is named after the Mac's host name, which on a Mac usually ends in `.local`. To rename an agent, change the name under **System Settings → General → Sharing → Local hostname**, then restart the agent. The old name stays in **Mac Resources** until its 30 days of usage expire.

To list the connected agents and their devices, run [`tapflow status`](/reference/cli#tapflow-status) on the relay host, which is the only place the relay answers it; the CLI reference says when to pass `--relay`. A relay in Docker cannot answer it. There, **Mac Resources** in the dashboard lists the connected Macs, and the device list in [QA Session](/testing/qa-session#select-device) shows the devices and which are in use.

```text
  Connecting to ws://localhost:4000…

  ● agent  ◉ in use  ○ idle

  ● mac-mini-office.local  (iOS)
      ○  iPhone 16 Pro
      ○  iPhone 15

  ● mac-mini-lab.local  (iOS)
      ◉  iPhone 14

  ● mac-mini-lab.local  (Android)
      ○  tapflow-phone

  3 agent(s) · 4 device(s) · 1 active session(s)
```

A Mac that runs both platforms appears twice, with `(iOS)` or `(Android)` after its name. A device in use is marked `◉`, and when an AI agent or a flow run is using it, the line also names the user and the client ([`tapflow status`](/reference/cli#tapflow-status)).

## Related {#related}

- [Agents](/operate/agents): starting an agent and the devices it offers
- [Deployment options](/operate/deployment): where the relay and the Macs go
- [QA Session](/testing/qa-session#select-mac): what teammates see when they pick a Mac over the limit
