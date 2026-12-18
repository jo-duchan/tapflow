---
'@tapflowio/mcp-server': minor
---

`connect_device` takes `reset` and `buildId`: with `capture: true`, the device is first reset as `capture_flow`'s Verify resets it (the build's app reinstalled; on iOS every app's keychain and permission grants cleared), so the capture starts where its replay will. A failed reset opens nothing and keeps any open capture, though the device may be partly reset. The migration guide uses it to start a test over.
