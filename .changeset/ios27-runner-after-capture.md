---
"@tapflowio/ios-agent": patch
---

On iOS 27, a UI tree reader started while an AI agent's Flow Capture was on could not read the app once the capture ended and the app was reinstalled or its data cleared ("not readable yet", #1297). The agent now restarts the reader when a capture ends; the first tree read after that can take as long as the reader takes to start.
