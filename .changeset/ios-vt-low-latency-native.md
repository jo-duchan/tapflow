---
"@tapflowio/ios-agent": patch
---

The iOS screen stream at native size (localhost and LAN HTTPS) is encoded with VideoToolbox's low-latency rate control, so a tap's answer leaves the agent 5–7 ms sooner on average (#1444). The downscaled tiers (LAN HTTP, external) keep the default encoder, where it measured no gain. `TAPFLOW_IOS_MAX_SIZE=0` now means native even when `TAPFLOW_MAX_SIZE` is set.
