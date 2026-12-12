---
"@tapflowio/ios-agent": patch
---

On iOS 27 a clipboard read or write tries again, up to three times in all, when the simulator's pasteboard service is still starting. The service starts on demand and simctl gave up on it after about a second, so a device reset (Flow Capture's Verify, `tapflow flow run`) could fail at its pasteboard item, and typing could empty the clipboard instead of putting it back.
