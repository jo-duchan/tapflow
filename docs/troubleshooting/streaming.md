---
title: Stream & sessions
description: "A stream that lags, stutters or looks blurry (Wi-Fi and AWDL, a busy Mac, display sleep, the resolution cap without HTTPS) and a session that ends by itself or cannot start."
---

# Stream & sessions

Fixes for a stream that lags, stutters or looks blurry, and for a session that ends by itself or cannot start.

## The stream lags or stutters {#stream-lag}

Check three things, in this order: the network between the Mac that runs the devices and the relay host, whether that Mac is short of CPU or memory, and whether its display went to sleep.

### The machines connect over Wi-Fi {#prefer-a-wired-lan}

When the relay and the devices run on separate machines, the stream goes from the Mac that runs the devices to the relay host, and the connection between them sets how smooth it can be. Connect both to the LAN with Ethernet. Wi-Fi works, but it adds delay and jitter, and on a Mac it can cause the regular hitching below.

### Hitching about twice a second on Wi-Fi (AWDL) {#periodic-hitching-every-0-5s-on-wi-fi-awdl}

If the stream stutters in a steady rhythm, about twice a second, and the Mac that runs the devices or the relay host is a Mac on Wi-Fi, the likely cause is AWDL (Apple Wireless Direct Link), the wireless link behind AirDrop, AirPlay, Handoff and Sidecar. While AWDL is active, the Mac's Wi-Fi leaves its channel for about 90 ms at a time, and each time the stream hitches.

A wired connection ends this hitching, because AWDL does not touch Ethernet traffic. If the Mac has to stay on Wi-Fi, turn off what starts AWDL in System Settings. None of this needs an administrator, and you can turn it all back on later:

- **AirDrop**: set to **No One**.
- **AirPlay Receiver**: off (General → AirDrop & Handoff).
- **Handoff**: off (same place).
- **Bluetooth**: off. Bluetooth keyboards, mice and headphones disconnect too.

To check, ping the router from that Mac every 10 ms, which needs an administrator: `sudo ping -i 0.01` followed by the router's address. With AWDL active, the times rise and fall in a sawtooth. If the sawtooth goes away on a wired connection, AWDL is the likely cause. macOS can wake AWDL again later, so check again if the hitching returns.

::: tip Turning AWDL off directly
`sudo ifconfig awdl0 down` turns AWDL off until the next restart or the next time AirDrop is used. It needs an administrator, so prefer the settings above or a wired connection.
:::

### The Mac is short of CPU or memory {#host-cpu-ram-pressure}

When the Mac that runs the devices runs short of CPU or memory, especially memory, the stream falls behind. Open **Mac Resources** in the dashboard's sidebar to see that Mac's CPU and RAM ([Watch Mac usage](/operate/scaling#monitoring)). To lower the load, run fewer devices at once on that Mac, run the relay on another machine, or add a Mac ([Scaling Mac resources](/operate/scaling)).

### The display went to sleep {#display-sleep}

If the stream slows down whenever the Mac's display turns off, check whether the agent runs with `TAPFLOW_ALLOW_DISPLAY_SLEEP` set. Without it, the agent keeps the Mac and its display from going to sleep when idle (`caffeinate -di`) from the time it first connects to the relay until it stops, because a sleeping display slows simulators and emulators down. With it set, the agent keeps only the Mac from sleeping. To keep the display on, start the agent without that variable ([Host display and sleep](/operate/agents#host-display-and-sleep)).

## The stream looks blurry {#blurry-or-low-resolution-stream-on-lan}

By default, the resolution cap depends on how the person who starts the session connects, and everyone watching that session gets the same stream:

- On the LAN over plain HTTP: at most 1280 pixels on the longest side.
- On the LAN over HTTPS, or on `localhost`: the device's full resolution.
- From outside the LAN: at most 1000 pixels by default, over HTTPS too.

None of these caps applies when an Android emulator streams through scrcpy, which the agent falls back to.

To lift the cap on the LAN, serve the relay over HTTPS ([HTTPS](/operate/https)). To raise it without HTTPS, set `TAPFLOW_MAX_SIZE_LAN` on the agent; a larger picture costs a plain-HTTP browser more to decode. Which decoder each browser uses (**Smooth** or **Standard**) and every setting are in [Stream quality](/operate/streaming-quality).

## A session ends by itself or does not start {#session-issues}

### The device shut down {#session-ends-automatically}

Leaving the device screen in the dashboard shuts the device down at once. Closing the tab or losing the connection does not: the device waits 5 minutes for you, then shuts down ([Leave a session](/testing/qa-session#leave-a-session), [Return to a session](/testing/qa-session#return-to-a-session)). A session that stays open never times out, even with no input.

To change the 5 minutes, set `IDLE_TIMEOUT_MS` in the relay's environment (the shell or service that starts it, not the data directory's `.env`) in milliseconds, written as plain digits (for example `600000`), and restart the relay. The relay reads only the leading number, so `1e6` is read as 1 millisecond, and a value that is not a number at all shuts devices down almost at once.

### A notice says the session ended or cannot start {#session-notices}

When a session cannot start or has ended, the dashboard says why in a notice: the agent disconnected, the device is open in another browser, or the Mac is too busy. Each notice and what to do is in [QA Session troubleshooting](/testing/qa-session#troubleshooting).
