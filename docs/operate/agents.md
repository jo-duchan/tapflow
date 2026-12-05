---
title: Agents
description: "Run the tapflow agent on the Mac that runs the devices: start it, connect it to a relay on another host with an Agent-type token, and what it does on iOS, on Android and to the Mac's sleep."
---

# Agent Setup

The tapflow agent is the process that starts the simulators and emulators, usually on a Mac, and streams them to the relay. It connects out to the relay, so the machine it runs on needs no inbound firewall rule.

Before you start it, the machine needs what [Requirements](/operate/requirements) lists: Xcode and a simulator runtime for iOS, the Android SDK and an AVD for Android. `tapflow setup` installs most of it ([Environment setup](/operate/environment-setup)).

## Start the agent {#start-the-agent}

When the relay runs on the same Mac, no options are needed. The agent connects to `ws://localhost` on the relay's port: 4000, unless `tapflow.config.json` or `TAPFLOW_PORT` sets another. If `relay.url` is set, the agent connects there instead (see `--relay` below).

```sh
tapflow agent start
```

When the relay runs on another host, pass its address and an Agent-type token (scope `agent`, [below](#remote-relay-authentication)). `192.168.x.x` stands for the relay host's LAN address.

```sh
tapflow agent start --relay ws://192.168.x.x:4000 --token tflw_pat_xxxxxxxx
```

Only a connection to `localhost` on the relay host goes without a token. An agent on the relay's own Mac that connects by the Mac's LAN address, or through a tunnel, needs one too.

| Option | Default | Description |
|--------|---------|-------------|
| `--relay` | `relay.url`, else `ws://localhost:<port>` | The relay's address, starting with `ws://` or `wss://`. Without it, the agent uses `relay.url` from `tapflow.config.json` or `TAPFLOW_RELAY_URL`. If that is an `http://` or `https://` address, the agent does not start; pass a `ws://` or `wss://` address with `--relay`. |
| `--platform` | every available platform | `ios`, `android` or `all`. iOS is available on a Mac, Android wherever `adb` is on `PATH`. |
| `--device` | all devices | Offer only the device whose name or ID matches exactly. For iOS simulators and Android AVDs. |
| `--token` | none | An Agent-type token, for any connection other than `localhost` on the relay host. `TAPFLOW_AGENT_TOKEN` works too; the option wins when both are set. |

A machine runs at most one agent per platform. Starting an agent for a platform that already has one stops with **AGENT ALREADY RUNNING**.

Platforms connect one after another. If the first one fails, the command prints a **CONNECTION FAILED** banner for that platform with the reason, and exits with `1`. If one fails after another has connected, the failure is printed as a warning and the connected one keeps running.

On a Mac, the agent asks macOS for the audio recording permission when it starts. `TAPFLOW_AUDIO=off` skips it ([Audio](/testing/audio#permission-one-time)).

The agent does not install itself as a service. To keep it running, use a process manager such as PM2 or launchd. It exits with `0` on Ctrl+C and `143` on `SIGTERM`.

::: tip Wired LAN recommended
Keep the Mac that runs the devices and the relay host on the same wired LAN. Over Wi-Fi, a Mac's stream can stutter whatever the signal strength ([The stream lags or stutters](/troubleshooting/streaming#stream-lag)).
:::

## Connect to a relay on another host {#remote-relay-authentication}

An agent on the relay host itself, connecting over loopback (`localhost`), needs no token. Every other connection does, including one from the same Mac by its LAN address and one through a tunnel. This stops any other computer on the network from posing as an agent and feeding screens into a test session. How browsers reach the relay from outside the office is in [External access](/operate/external-access).

### Create a token {#create-a-token}

An Agent-type token is a personal access token (PAT) with the scope `agent`. In the dashboard, open **Settings → Tokens → New token** and set the type to **Agent**. Only an Admin can create an Agent-type token. The success screen shows a ready-to-run `tapflow agent start` command for this relay; run it on the Mac.

A token works only while the member who created it is an Admin on the team. If they stop being an Admin or are removed, the relay disconnects every agent using the token. To connect again, an Admin has to create a new one.

### Pass the token {#pass-the-token}

Pass it with `--token`, or set `TAPFLOW_AGENT_TOKEN` in the agent's environment and leave out `--token`:

```sh
tapflow agent start --relay ws://192.168.x.x:4000
```

If the relay refuses the token when the agent starts (missing, expired or revoked), the agent prints the reason, and how to create a token, and exits.

### When the connection drops {#when-the-connection-drops}

The agent reconnects by itself, waiting 1, 2, 4, 8, 16 and then 30 seconds between tries, for as long as it runs. The relay keeps the agent's sessions for 15 seconds by default (`TAPFLOW_AGENT_GRACE_MS`), so a short drop does not end them. A token revoked while the agent is connected does not make it exit: the relay closes the connection, and the agent keeps trying.

## Devices the agent offers {#devices-the-agent-offers}

<a id="list-available-simulators"></a>

To see the simulators and AVDs the agent can offer:

```sh
tapflow devices
```

<a id="multiple-simulators"></a>

The agent offers every simulator and AVD on the machine, or only the one `--device` names. On the dashboard, a Mac's card shows how many of the devices it offers are not running, out of all of them: `2/4 slots` means two of four. How many can run at once depends on the Mac's memory and CPU ([Scaling Mac Resources](/operate/scaling)).

The devices automated runs (flow runs and AI agents) keep running are limited per Mac by default (`TAPFLOW_MAX_AUTOMATED_DEVICES` in [Configuration](/reference/configuration)). The limit does not apply to sessions teammates open.

When a teammate opens a session on a device, the agent starts it.

## iOS {#ios}

<a id="prerequisites"></a>

If Xcode or a simulator runtime is missing, run `tapflow setup ios`. setup cannot install Xcode itself: it opens the App Store for you ([Environment setup](/operate/environment-setup#ios)).

<a id="troubleshooting"></a>

## Android {#android}

<a id="prerequisites-1"></a>

The agent waits until Android has finished booting, then streams the emulator. On a Mac, by default, the frames are encoded as H.264 on the Mac rather than inside the emulator, at up to 30 frames per second (`TAPFLOW_ANDROID_FPS` changes it). When that encoder cannot run, the agent streams through its fallback path, which encodes inside the emulator.

### Create an AVD {#create-an-avd}

If there is no AVD on the machine, `tapflow setup android` creates up to four from the android-35 `google_apis` image: `tapflow-compact`, `tapflow-phone`, `tapflow-large` and `tapflow-tablet` ([Environment setup](/operate/environment-setup#android)). If any AVD already exists, it creates none. To create one yourself, use Android Studio's Device Manager ([Create and manage virtual devices](https://developer.android.com/studio/run/managing-avds)).

::: warning Use a google_apis image
Use a `google_apis` system image, the tested one. `google_apis_playstore` images are not tested and have crashed.
:::

<a id="troubleshooting-1"></a>

## If a device does not show up {#if-a-device-does-not-show-up}

If a device does not show up or does not start, run `tapflow doctor` ([Environment setup](/operate/environment-setup#tapflow-doctor)) and see [Troubleshooting](/troubleshooting).

## Stream quality {#stream-quality}

The stream's resolution follows the connection of the person who starts the session, and each browser picks its own decoder. See [Stream quality](/operate/streaming-quality).

## Host display and sleep {#host-display-and-sleep}

On a Mac, while it is connected, the agent keeps the Mac from sleeping, and by default keeps the display awake too: when the display sleeps, macOS slows the simulator's rendering and encoding, and the stream turns sluggish.

To let the display sleep, set `TAPFLOW_ALLOW_DISPLAY_SLEEP` to any non-empty value, such as `1`. The Mac still does not go to sleep on its own.
