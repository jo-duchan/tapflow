---
title: Performance & Latency
description: "What tapflow's streaming measurements cover and under which conditions: the two latency metrics, bandwidth, decode latency over a real LAN, what has not been measured, known limitations, and how to reproduce the numbers."
---

# Performance & Latency

tapflow's streaming measurements cover parts of the path from the agent to the browser: how much bandwidth the stream used, and how long the browser took to handle a frame once it arrived. Each number comes with the conditions it was taken under. The network's own delay on a LAN, and the time from a touch to the changed screen in the browser, have not been measured. To take the same measurements yourself, see [Reproduce it](#reproduce).

## What we measured, and how

Two metrics are recorded. Both come from the dashboard's performance panel, which only the development build has.

| Metric | Starts | Ends | Where it can be measured |
|---|---|---|---|
| `decode→present` | The browser receives the frame over the WebSocket | The browser has decoded the frame and issued the draw call | Anywhere, because both ends are on the viewer's clock |
| `agent→browser` (the panel labels it `glass→glass`) | The agent reads a frame that is already encoded | Same as `decode→present` | Only when the agent and the browser run on one machine and the page is opened at `localhost`, because otherwise the two ends are on different clocks |

Neither metric includes the time to send a touch to the device, the app's rendering, screen capture or encoding, or the browser's display after the draw call. `decode→present` also excludes the network transfer, because it starts when the frame has arrived.

The browser picks its decoder from the connection. Over plain HTTP on a LAN, the page is not a secure context, so the browser uses a WebAssembly H.264 decoder (tinyh264), the **Standard** profile. Over HTTPS or on localhost, a browser with WebCodecs and WebGL2 uses WebCodecs, the **Smooth** profile, which may or may not decode in hardware depending on the browser ([Stream quality](/operate/streaming-quality#profiles)). The real-LAN numbers on this page are for the WebAssembly decoder.

Each round of measurement takes p50 and p95 from the panel's **Log latency summary** button, which covers up to the last 3,600 frames of the session. The numbers the panel shows live cover only the last 300 frames. Where a table gives a mean, it is the mean of the rounds' p50s and the mean of their p95s. The tables give the conditions of each one. Browser and macOS versions, and whether the LAN was wired or Wi-Fi, were not recorded.

## Bandwidth

The H.264 stream was measured on 2026-06-02 on an iOS simulator at native resolution, at 30 frames per second. This was before three later changes that each lower bandwidth: the 8 Mbps target bitrate, sending only one frame per second while the screen does not change (iOS), and downscaling on LAN and external connections.

| Scenario | Per frame | Per second | Compared with JPEG at quality 0.8 |
|---|---|---|---|
| Still screen | ~1.8 KB | — | — |
| Scrolling | ~90–110 KB | ~2.6 MB/s (~21 Mbps) | ~5× less |

With the current defaults, a still iOS screen sends one small frame per second instead of 30.

The ~21 Mbps while scrolling is the reason the 8 Mbps target exists. In that measurement the relay dropped 1–11 frames a second while scrolling, and a later test traced the drops to bursts of about 20 Mbps filling the LAN. The target is an average the encoder aims for (`TAPFLOW_IOS_H264_BITRATE`, and `TAPFLOW_ANDROID_H264_BITRATE` for emulators), not a hard limit, so short bursts can still go above it.

## Decode latency

This is `decode→present` over a real LAN, measured on 2026-06-07. A MacBook ran the relay, the agent and an iOS simulator, and a Mac mini on the same LAN opened the viewer with the WebAssembly decoder. Each value is the mean of four rounds of about 950 frames each.

| Scenario | p50 | p95 |
|---|---|---|
| Still screen | 11.3 ms | 43.9 ms |
| Scrolling | 16.6 ms | 49.9 ms |

The stream was at native resolution. Plain HTTP on a LAN now defaults to 1280 pixels on the longest side, which leaves less to decode, and has not been measured with this method.

On one Mac over localhost, `decode→present` was 8.7 ms still and 14.3 ms scrolling at p50 (2026-06-02, WebAssembly decoder). That Mac also ran the simulator and the encoder, so the decoder alone may take less time.

## Touch-to-screen latency {#estimate}

tapflow has not measured the full time from a touch to the updated screen. It is made of these stages:

| Stage | Measured? |
|---|---|
| The touch travels from the browser through the relay to the device | No |
| The app renders the change | No (depends on the app) |
| The agent captures the screen | Not measured. iOS captures 30 times per second, so at that cadence a change waits up to about 33 ms for the next capture. |
| The agent encodes the frame | No |
| The frame travels from the agent through the relay to the browser | Only on localhost, together with decoding: `agent→browser` was about 10 ms still and 16 ms scrolling at p50 (2026-06-02, WebAssembly decoder) |
| The browser decodes the frame and issues the draw call | Yes, see [Decode latency](#decode-latency) |
| The browser shows the frame on screen | No |

Adding the stage values does not give an end-to-end p50 or p95, because a slow frame in one stage need not be slow in the others. For a reference point, about 100 ms is the response time at which people feel they are manipulating an object directly<sup><a href="#ref-nielsen">1</a></sup>, and cloud gaming studies report that experience degrades beyond about 100 ms<sup><a href="#ref-cloudgaming">2</a></sup>. tapflow does not guarantee a latency below that.

## Limits {#known-limitations}

- **While scrolling, `decode→present` p95 is about 50 ms on a LAN**, against about 25 ms on localhost. Two WebAssembly decoders, tinyh264 and FFmpeg, gave the same tail on the LAN, so a particular decoder implementation is unlikely to be the cause. The viewer was also a different Mac, and the stages have not been measured separately.
- **The HTTPS path (WebCodecs) has no real-LAN measurement.** On localhost its `agent→browser` time was 3.9 ms still and 3.4 ms scrolling at p50 (2026-06-02).
- **WebCodecs does not guarantee hardware decoding.** tapflow leaves the choice to the browser.
- **A browser without WebGL2 falls back to JPEG on iOS only.** JPEG used about 5 times more bandwidth while scrolling in the measurement above. Android has no JPEG stream, so such a browser cannot show an Android device.
- **Downscaling** trades some detail for less bandwidth and decoding. The default depends on the connection, as [Resolution](/operate/streaming-quality#resolution) lists: for example 1280 pixels on the longest side for LAN HTTP, and 1000 pixels for an address outside the LAN.
- **Android emulators** are captured over gRPC and encoded with the Mac's hardware encoder by default. The scrcpy fallback, also used for real devices, runs a software encoder on the device, at up to 30 frames per second.
- **A relay on a Mac using Wi-Fi** can stall while macOS uses the Wi-Fi radio for AirDrop and similar features (AWDL). In the case measured, it stalled for up to about 90 ms, about twice a second. A wired connection avoids it.

## Reproduce it {#reproduce}

The performance panel exists only in the dashboard's development build (Vite, port `3001`), not in the dashboard the relay serves on port `4000`. You need a clone of the tapflow repository with its dependencies installed. With the relay and an agent already running, start the development server:

```sh
pnpm --filter @tapflowio/dashboard dev
```

Append `?perf=1` to the page URL to open the panel. To get numbers comparable with the tables, start each round with a fresh panel (hide and show it with Ctrl+Shift+P, which empties its frame buffer), then click **Log latency summary** at the end of the round and read the `[latency]` entry in the browser console. The live numbers in the panel are not the ones in the tables. Adding `decoder=wasm`, as in `?perf=1&decoder=wasm`, forces the WebAssembly decoder even in a secure context such as localhost. Without it the browser picks automatically: WebCodecs in a secure context with WebCodecs and WebGL2, otherwise the WebAssembly decoder when WebGL2 is available. Other values are ignored. To compare the JPEG path on iOS, set `TAPFLOW_IOS_CODEC=jpeg` on the agent.

To measure across a LAN, run the development server on the Mac with the relay, pointed at the relay's LAN address and listening on the network, then open it from another Mac:

```sh
VITE_RELAY_URL=ws://192.168.1.10:4000 pnpm --filter @tapflowio/dashboard dev --host
```

Replace `192.168.1.10` with the relay host's LAN address. Without `VITE_RELAY_URL`, the browser on the other Mac connects to its own `localhost`. Ports `3001` and `4000` must be open on the relay host. The stream then uses today's LAN default of 1280 pixels. To compare with the table above, which used native resolution, start the agent with `TAPFLOW_MAX_SIZE=0`. That matches the resolution only: the bitrate target and the still-screen frame rate have changed since.

The panel's other metrics are described in [measurement.md](https://github.com/jo-duchan/tapflow/blob/main/contributing/measurement.md). The full measurement log, including the decoder comparison and the decisions it led to, is in [streaming-latency-log.md](https://github.com/jo-duchan/tapflow/blob/main/contributing/streaming-latency-log.md).

## References

<a id="ref-80211ac"></a><a id="ref-80211ax"></a>

1. <a name="ref-nielsen"></a> Jakob Nielsen, "Response Time Limits" (Nielsen Norman Group). 0.1 seconds is about the limit for users to feel that they are directly manipulating objects in the UI. <https://www.nngroup.com/articles/response-times-3-important-limits/>
2. <a name="ref-cloudgaming"></a> Jarschel et al. (2011), as cited in G. Illahi et al., "Cloud Gaming With Foveated Graphics" (arXiv:1809.05823), §4.3.2: player quality of experience begins to degrade beyond 100 ms of latency. <https://arxiv.org/abs/1809.05823>

## Related {#related}

- [Stream quality](/operate/streaming-quality): the stream profiles, which one each deployment gets, and resolution
- [Scaling Mac resources](/operate/scaling): how many devices one Mac can run
- [Sustainability](/reference/sustainability): the hardware side of reusing Macs
