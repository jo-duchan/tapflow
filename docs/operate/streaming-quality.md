---
title: Stream quality
description: "What decides how the device stream looks: the decoder each browser uses (Smooth or Standard), the resolution cap the agent applies by where the connection comes from, and the variables that change the caps."
---

# Stream quality {#streaming-quality}

tapflow normally sends each device screen to the browser as H.264 video. How it looks depends on two things: the decoder the browser uses, and the resolution the agent sends. Neither is a setting in the dashboard. Both follow from how the browser reaches the relay, so serving the relay over [HTTPS](/operate/https) is the main way to improve them. The resolution caps can also be changed on the agent ([below](#tuning-the-resolution)).

## Profiles {#profiles}

The dashboard shows one of two profiles, which tell you which decoder the browser uses:

| Profile | When | Decoder |
|---|---|---|
| **Smooth** | The page is on HTTPS or on `localhost`, and the browser supports WebCodecs | WebCodecs, in hardware where the browser and computer support it |
| **Standard** | Any other page | WASM (tinyh264), in software |

The label is beside the frame rate under the device in a QA Session. Click **Standard** for a dialog on what switching to Smooth takes.

Both decoders need WebGL2. In a browser without it, iOS devices stream as JPEG images, and Android devices do not stream to that browser.

## Resolution {#resolution}

The resolution cap depends on where the browser of the person who starts the session connects from: the relay reads that browser's address, and the agent caps the resolution by it. Everyone watching the session gets the same stream, and each browser decodes it with its own decoder.

| Browser of the person who starts the session | Cap (longest side) |
|---|---|
| From a LAN address other than `localhost`, over plain HTTP | 1280 px |
| From a LAN address over HTTPS, or at `localhost` on the relay host | None: native resolution |
| From an address outside the LAN, over HTTP or HTTPS | 1000 px |

A screen smaller than the cap is sent as it is.

The relay counts these addresses as on the LAN:

- `localhost`: `127.0.0.1` and `::1`
- Private and link-local IPv4 ranges: `10.x`, `172.16.x` to `172.31.x`, `192.168.x` and `169.254.x`
- IPv6 addresses starting with `fc`, `fd` or `fe80`

Every other address is outside the LAN, including a tailnet's `100.x`.

A session started without a browser, by `tapflow flow run` or an AI agent, is capped like a plain-HTTP page: 1280 px from the LAN.

## How your deployment maps to a profile {#how-your-deployment-maps-to-a-profile}

| Your setup | What teammates get |
|---|---|
| Relay on the LAN over plain HTTP | Standard, up to 1280 px |
| Relay on the LAN over HTTPS | Smooth, native |
| HTTPS through a tunnel (`tailscale serve`, or VPS + rathole) | Smooth, native |
| The default Tailscale address, on plain HTTP | Standard, up to 1000 px |

Through `tailscale serve` or rathole, teammates get the native resolution over HTTPS, and 1280 px over plain HTTP. To lower it for teammates on such a tunnel, you have two options:

- Cap every connection, LAN included, with `TAPFLOW_MAX_SIZE` on the agent ([below](#tuning-the-resolution)).
- Set `TAPFLOW_TRUSTED_PROXIES` on the relay host to the proxy in front of the relay. The relay then judges each visitor by the original address the proxy passes on, and visitors from outside the LAN get the outside-LAN cap, 1000 px by default.

## Tuning the resolution {#tuning-the-resolution}

The agent applies the caps, so set these on the computer that runs the agent, usually the Mac that runs the devices: in the shell that runs `tapflow start` or `tapflow agent start`, or in the `.env` of the data directory that install uses. A relay-only host ignores them.

| Variable | Default | Description |
|---|---|---|
| `TAPFLOW_MAX_SIZE` | none | Cap for every connection and platform, in px on the longest side. It replaces the caps above, and `0` sends native resolution unless a platform variable below sets a cap. |
| `TAPFLOW_MAX_SIZE_LAN` | `1280` | Cap from the LAN over plain HTTP. |
| `TAPFLOW_MAX_SIZE_EXTERNAL` | `1000` | Cap for addresses outside the LAN. |
| `TAPFLOW_IOS_MAX_SIZE` | none | Like `TAPFLOW_MAX_SIZE`, for iOS only. It wins over `TAPFLOW_MAX_SIZE`. |
| `TAPFLOW_ANDROID_MAX_SIZE` | none | Like `TAPFLOW_MAX_SIZE`, for Android emulators only. It wins over `TAPFLOW_MAX_SIZE`. |
| `TAPFLOW_ANDROID_FPS` | `30` | Frame-rate cap for Android emulators. |

The stream also depends on the link between the agent and the relay. Keep them on the same wired LAN ([Agents](/operate/agents#start-the-agent)).

## Related {#related}

- [HTTPS](/operate/https): moving teammates to Smooth
- [The stream lags or stutters](/troubleshooting/streaming#stream-lag): when the stream lags or hitches
