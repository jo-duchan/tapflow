---
"@tapflowio/ios-agent": patch
---

On iOS 27, a UI tree reader started while an AI agent's Flow Capture was on could not read the app once the capture ended and the app was reinstalled or its data cleared ("not readable yet", #1297). The agent now replaces that reader before the next install, data clear or reset on the device (a boot's reset included) and waits for the new one, so the first of those after a capture can take up to about 30 seconds longer (15 for a data clear).
