---
"@tapflowio/protocol": minor
"@tapflowio/ios-agent": patch
"@tapflowio/android-agent": patch
"@tapflowio/relay": patch
---

Move the clipboard copy/cut fallback chord from the viewer into each agent's per-device clipboard queue (#421), and remove `sentinelParked` from `ClipboardErrorPayload` and `useClipboardBridge`.

- `IOSAgent` and `AndroidAgent` now press the plain copy/cut chord inside `clipboardQueue` whenever a `clipboard:read` with `press` fails before parking a sentinel (a failed read of the original clipboard on iOS or Android gRPC, or Android's unsupported scrcpy backend).
- `useClipboardBridge` no longer sends a fallback copy/cut `input:key` on `clipboard:error`, eliminating the in-flight race where a concurrent clipboard operation on the same device could park a sentinel and restore over the copy. The `unsupported` paste fallback on `clipboard:write` stays in place so scrcpy devices keep pasting on-device in the viewer without pasting stale clipboard text in headless callers.
- **Upgrade note:** Update the agents alongside the relay to preserve the copy fallback. On a mixed-version setup with this release's relay and dashboard paired with an older agent, neither side presses the fallback chord, so a failed bridged copy has no fallback.
