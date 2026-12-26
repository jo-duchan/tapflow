---
"@tapflowio/ios-agent": patch
"@tapflowio/relay": patch
---

The live screen of an iPhone with an odd screen width (iPhone 16, 15, 15 Pro, 14 Pro, 11 Pro, Xs, X) shows again over HTTPS or localhost. Low-latency H.264, on since 0.35.0 at native size, refuses every frame of an odd size, so the viewer stayed on "Waiting for first frame...". The agent now encodes such a screen one pixel larger with its last column repeated, and the viewer leaves that column out, so nothing is rescaled. If low-latency mode refuses its first frames for another reason, the agent uses the default encoder and logs the encoder's status.
