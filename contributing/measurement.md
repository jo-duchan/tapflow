---
type: reference
topics: [performance, measurement, instrumentation]
status: living
related: [streaming-latency-log]
---

# Measuring tapflow performance — Reference

> The single reference for tapflow's instrumentation surface — every metric emitter, how to turn it on, its exact output, and what it means. The chronological decisions behind the streaming pipeline live in [`streaming-latency-log.md`](./streaming-latency-log.md); the user-settable tuning knobs (codec, bitrate, resolution, fps) are documented for operators in [`docs/reference/configuration.md`](../docs/reference/configuration.md#streaming-tuning-agent). This file is the contributor-facing "where do I read the numbers" index.

---

## Agent-side metrics — `TAPFLOW_STREAM_METRICS=1`

One opt-in flag turns on several stderr emitters at once. Run any agent with it set:

```bash
TAPFLOW_STREAM_METRICS=1 pnpm dev                          # default codec
TAPFLOW_STREAM_METRICS=1 TAPFLOW_IOS_CODEC=h264 pnpm dev   # H.264
```

| Emitter | Output line | Cadence | Platform | Meaning |
|---|---|---|---|---|
| **throughput** | `stream metrics [<deviceId>] NNfps NNKB/s avg=NNKB drop=N.N% (dropped/produced)` | every 5 s | iOS + Android | Encoder output (the cause): send fps, bandwidth, average frame size, drop rate. From `createThroughputSampler` (`agent-core/src/utils/throughput.ts`). |
| **tear-guard** | `info: tear-guard retries=N exhausted=N frames=N immediate: retries=N exhausted=N frames=N` | every 150 frames | iOS, H.264 | Tear-free snapshot retries (`copySurfaceStable`). `retries` climb during scroll (a write raced the read), flat when static; `exhausted` should stay **0** — a nonzero value means the 4-retry budget ran out and a torn frame may have shipped. The `immediate:` counts are the frames sent straight from the frame callback alone, so a copy taken right after a draw can be judged apart: measured 5 retries in 1591 such frames, against ~9% of all frames. See ios-agent AGENTS.md → "Tear-free framebuffer snapshot". |
| **capture-wait** | `info: capture-wait avg=N.Nms max=N.Nms n=N unobserved=N immediate=N` | every 150 changed frames | iOS | How long a change waited to be encoded, from the **first** change not yet encoded (`firstUnsentChange → encodeStart`). A change is stamped when the capture queue first sees it, so time its callback spent queued behind an encode is not counted. Keep-alive / forced-keyframe re-sends are excluded; `unobserved` counts changed frames the timer encoded before any callback saw the change, which are left out of avg and max; `n` and `unobserved` together make the 150. `immediate` counts, of `n`, the frames sent straight from the frame callback: they wait close to 0 ms by construction, so this metric cannot show what sending from the callback saved — the tap-to-frame probe below can. The rest went out at the end of the rate-limit interval and wait up to it (~33 ms at 30 fps; a little more when a tick is late). It used to time from the latest change, which read ~4.5 ms under motion and hid the wait a tap pays. Added for [#195](https://github.com/jo-duchan/tapflow/issues/195). |

**Relay drops (not gated by the flag — always logged):**

| Emitter | Output line | Source | Meaning |
|---|---|---|---|
| **ws backpressure** | `ws backpressure: N frame(s) dropped [<context>]` | `agent-core/src/utils/stream.ts` | Frames dropped on the relay→browser hop when the socket buffer exceeds `TAPFLOW_WS_BACKPRESSURE_BYTES` (default 1 MB). The *effect* whose *cause* is the throughput line above. Rate-limited to one warning/sec per session. |

---

## Browser-side — `?perf=1`

Open the dashboard with `?perf=1` (or toggle `Ctrl+Shift+P`). **DEV-build only** (`import.meta.env.DEV`): it is on in the Vite dev server (`:3001`), **not** in the built LAN relay (`:4000`).

**Per-stage latency panel** (`tweakpane`, `MetricsPanel.tsx` / `FrameLatencyTracker.ts`): a `p50/p95 ms` folder showing **glass→glass · decode→present · agent→relay** live, plus recv-fps / decodeMs / paintMs graphs.

- `Log latency summary` button → prints the accumulated trace as JSON to the console.
- `Export trace` → a `chrome://tracing`-compatible trace.
- **glass→glass is `present − capturedAt` (epoch), so it is valid only on a single clock** — i.e. localhost, or the agent and the viewer on the same machine. Across two machines, compare **decode→present** (a same-machine delta) instead.

**Console tags** (DEV):

| Tag | Example | Source | Meaning |
|---|---|---|---|
| `[decoder]` | `[decoder] using WebCodecs` | `useDecoderStream.ts` | Which decoder tier was selected (WebCodecs / WASM). |
| `[wc-diag]` | `[wc-diag] decodeMs=8.7 queueSize=0` | `useDecoderStream.ts` | WebCodecs decode time + queue depth, sampled every 30 frames. |
| `[sps-vui]` | `[sps-vui] {"maxNumReorderFrames":0,...}` | `WebCodecsCore.ts` | Parsed H.264 SPS VUI — confirms the agent's `reorder=0` rewrite reached the browser. |
| `[latency]` | `[latency] {"decodeMs":{"p50":8,"p95":18},...}` | `MetricsPanel.tsx` | The JSON summary printed by `Log latency summary`. |

**Force a decoder tier** (DEV override) — compare tiers on one clock without a non-secure LAN context:

```text
http://localhost:3001?perf=1                 # auto-select (localhost = WebCodecs)
http://localhost:3001?perf=1&decoder=wasm    # force tinyh264 (plain-HTTP LAN tier)
```

`wasm` is the only value honoured — there is no MSE tier any more (`pickDecoder.ts`). Both viewers go through `useDecoderStream`, so the override applies on iOS and Android alike.

---

## Host resource sampling — `agent:resources`

`createResourceSampler` (`agent-core/src/utils/resources.ts`) samples host CPU and memory every 5 s and the agent sends an `agent:resources` WebSocket message (not a log line). It feeds the dashboard's agent cards and the relay's boot-time resource gate (a session is refused when CPU or RAM exceeds `TAPFLOW_RESOURCE_THRESHOLD_PERCENT`, default 80; a person rejoining a device the relay has up is not refused for RAM). It is **always on** — no flag.

---

## How to measure (procedures)

### localhost single clock (the valid glass→glass environment)

```bash
TAPFLOW_STREAM_METRICS=1 TAPFLOW_IOS_CODEC=h264 pnpm dev   # :3001?perf=1 → H.264 per-stage
TAPFLOW_STREAM_METRICS=1                       pnpm dev    # :3001?perf=1 → JPEG baseline
```

Vite `:3001` is the DEV build, so the panel and overrides are on. glass→glass is valid here (single clock).

> The built LAN relay (`:4000`) serves `packages/relay/public/`. Dashboard source changes need `pnpm --filter @tapflowio/dashboard build` then a `:4000` refresh — and even then the perf panel stays off (DEV-only).

### cross-machine LAN (remote viewer)

To measure decode on a real remote machine over a real network hop, the viewer must hit the **Vite dev server (`:3001`)** — the built `:4000` has neither the panel nor the `?decoder=` override. The dashboard's WS target is `VITE_RELAY_URL` (hardcoded to `ws://localhost:4000` in `packages/dashboard/.env.development`), so a remote browser would resolve that to its *own* localhost. Override it with the host's LAN IP:

```bash
# on the host (relay + agent + simulator):
pnpm dev:relay   # + pnpm dev:ios   (or the full `pnpm dev`)
ipconfig getifaddr en0                                   # host LAN IP, e.g. 192.168.0.42
VITE_RELAY_URL=ws://192.168.0.42:4000 \
  pnpm --filter @tapflowio/dashboard dev --host          # --host binds :3001 to the LAN
```

```text
# on the remote viewer, in the browser:
http://192.168.0.42:3001/?perf=1&decoder=wasm
```

The host firewall must allow `:3001` and `:4000` on the LAN. **Clock caveat:** across two machines glass→glass is invalid — compare **decode→present** plus relay backpressure drops and felt smoothness.

### Tap-to-frame (iOS)

How long after a change is asked of a still simulator screen the capture helper puts a frame on its stdout. It is the
one number that shows the capture helper's own wait: `?perf=1` glass→glass starts when the agent reads a frame from the
helper (`IOSAgent.ts`, `capturedAt`), after that wait, and capture-wait times from when the helper first saw the
change, which is the point the change moved. The probe runs two helper binaries against each other:

```bash
# from the repo root; build helper-a the same way from the base commit's source
# (the flags are build-swift-helpers.sh's; an arm built with others measures the flags too)
swiftc packages/ios-agent/src/screencapture-helper.swift -O -o /tmp/helper-b -framework CoreVideo \
  -framework ImageIO -framework VideoToolbox -framework CoreMedia -framework Metal
node scripts/ios-tap-to-frame.mjs --udid <udid> --a /tmp/helper-a --b /tmp/helper-b \
  --stimulus tap --tap <x,y> --tap2 <x,y> --blocks 16 --per-block 26 --metrics --out results.json
```

Coordinates are fractions of the screen (portrait). Taps go through `packages/ios-agent/bin/touch-helper`, which is
committed; after changing its source, rebuild it (ios-agent AGENTS.md → "The committed Swift helpers"). Responses
over 300 ms are left out of the summary and counted as `outliers`; `skipped` and `belowFloor` say how many asks the
still-screen checks below refused or let through. `--from results.json` summarises a saved run again. What each part is for:

- **A measurement-only simulator, with nothing else streaming it.** Two helpers on one screen both register its
  callbacks. A still screen: Settings → General is one, Settings' root is not (its account icon animates, and an
  animating screen never leaves the rate limiter's interval).
- **Taps alternate between two points** (a row and the back button), and each is summarised on its own: the app
  answers them at different times. The back button's answer comes first and shows the capture wait cleanest.
  `simctl ui appearance` is a poor stimulus: its own process time (~200 ms, SD 70–100 ms) swamps the wait.
- **ABBA blocks, a fresh helper per block.** Host load drifted 3 to 74 in one afternoon; alternating lands it on both
  arms. A fresh helper also redraws the phase between the simulator's draws and the 30 fps timer, which is fixed for
  a helper's life.
- **Each stimulus 150–450 ms after the second of two keep-alives in a row, plus 0–33 ms of jitter**, so the stimulus
  is not locked to one point of the tick, and a keep-alive never answers for the app: the answer window ends 50 ms
  before the next one is due, at least 450 ms after the ask, and an ask with nothing in it is skipped. One gap is not
  enough: a lone draw that starts an animation follows a gap too, and a first run that took it for still timed
  frames already being encoded at the tap — a quarter of its back-button samples answered in under 12 ms (one in
  0.3 ms), where the encoder alone takes 14. An ask after any frame since the screen was judged still is skipped.
  A draw that began just before the ask is still in the encoder then, so that check misses it: a response under half
  its kind's median (and never under 12 ms) is left out and counted as `belowFloor`. One row tap read 14 ms where
  every other read 115 ms or more.
- **The probe reads the helper's stdout continuously**: an unread pipe blocks the helper's writer, and that block
  would read as latency.
- **Judge the mean difference by its bootstrap interval, n ≥ 100 a kind and arm.** The interval resamples whole
  blocks: a helper's phase is fixed for its life, so its samples are not independent, and resampling them one by one
  gave a narrower interval than the blocks support. Not p90: the response is the app's time plus the capture wait,
  and a p90 of the sum does not move by the wait's p90.

Measured 2026-12-14 (MacBook, Xcode 26.6, iPhone 17 Pro, iOS 26.5, native size, #195; 16 blocks, ~103 samples a kind
and arm, one row-tap response under its kind's floor left out), timer-only helper against sending from the frame
callback: the back button's answer 60.3 → 51.1 ms (−9.2 ms, block interval 4.6–13.9), the row tap's 138.9 → 131.5 ms
(−7.4 ms, 2.9–12.2); every
callback block of the back button ran faster than every timer block but the first. The saving is not the whole
~15 ms the timer's wait averaged: the simulator sometimes draws a change without a frame callback and calls back on
the next draw (~10 ms later). What remains is mostly the hardware encoder, which takes 14–23 ms (p50 ~22 ms) to return
a frame at native size whenever the encode starts.

### Helper benchmark (iOS)

A before/after comparison of the capture helper for a PR that changes it: one command builds the base ref's helper and
the working tree's, runs both on one simulator, and prints a markdown table to paste into the PR.

```bash
node scripts/ios-helper-bench.mjs --udid <udid> --tap 0.5,0.4525 --tap2 0.095,0.096 --tier 1280
```

The simulator is measurement-only, on Settings → General scrolled to the top (the two points are a row and the back
button on an iPhone 17 Pro). `--base` defaults to `origin/main`, `--tier` is the stream size (`0` for native).

- **Tap to frame**: the probe above, 16 ABBA blocks of 26 taps.
- **CPU, GPU, fps and bandwidth while scrolling**: 16 ABBA blocks of 20 s, a fresh helper each and the same scripted
  scroll. Each block gives one value, so these intervals rest on 8 values an arm and are weaker than the tap rows'
  (the report says so); a small change in them needs more blocks before it is called better or worse. The helper's own CPU is not enough: a change that moves work to the GPU or the media engine looks free
  there, so the host's CPU (`top`) and the GPU's utilisation (`ioreg`, IOAccelerator) are measured over the same window.
- **SSIM of a still frame**, head against base, from each arm's first frame (an IDR). Bandwidth is not a win when this
  drops: a softer picture also costs fewer bytes. The base column is base against a second base encode, the floor
  encoder variance alone gives. One comparison, so it is reported and not judged.
- **Both arms built here, the same way**: same compiler, flags, file name and path depth (swiftc names the module
  after the output and the bytes depend on the source's path), never the committed binary for one side.
- **The tier is set explicitly** (`TAPFLOW_IOS_MAX_SIZE`, `TAPFLOW_MAX_SIZE` removed), so the shell cannot choose it.
- **Every metric is judged by its block interval** (`scripts/lib/bench-stats.mjs`): "no difference" when the interval
  of head − base spans 0, never a single percentage.
- **The host is recorded before and after**: load average, the heaviest processes and the CPU speed limit, and the run
  refuses to start while another helper streams the simulator.

Automating it on maintainer-labelled PRs is #1450.

---

## Tuning knobs that change what you measure

The agent env that affect fps / bandwidth / resolution / codec — `TAPFLOW_IOS_CODEC`, `TAPFLOW_IOS_H264_BITRATE`, `TAPFLOW_JPEG_QUALITY`, `TAPFLOW_*_MAX_SIZE`, `TAPFLOW_ANDROID_FPS`, `TAPFLOW_ANDROID_BACKEND` — are documented for operators in [`docs/reference/configuration.md` → Streaming tuning](../docs/reference/configuration.md#streaming-tuning-agent). Set them alongside `TAPFLOW_STREAM_METRICS=1` to A/B a knob.

## Related

- [`streaming-latency-log.md`](./streaming-latency-log.md) — the chronological glass-to-glass campaign (pipeline analysis, decisions, accumulated measurements).
- [`android-video-streaming-diagnosis.md`](./android-video-streaming-diagnosis.md) — scrcpy / emulator-encoder investigation.
- [`awdl-wifi-latency-diagnosis.md`](./awdl-wifi-latency-diagnosis.md) — diagnosing periodic Wi-Fi hitching (AWDL), a radio-layer issue the metrics above won't catch.
