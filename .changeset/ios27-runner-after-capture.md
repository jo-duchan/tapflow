---
"@tapflowio/ios-agent": patch
---

On iOS 27, a UI tree reader started while an AI agent's Flow Capture was on could not read the app once the capture ended and the app was reinstalled or its data cleared ("not readable yet", #1297). The agent now replaces that reader before the next install, data clear or run reset on the device and waits for the new one, so the first of those after a capture can take 10 to 20 seconds longer.
