---
"@tapflowio/ios-agent": patch
---

iOS screenshots now pass `--display=<screenId>` for the lit panel on multi-panel simulators such as the iPhone Duo (#1448). Previously, calling `simctl io screenshot` without `--display` could either fail (e.g. `Cannot choose between 2 displays. Specify one with --display`) or silently capture the unlit panel (producing a black image when folded), depending on the Xcode version. Requests made before the active panel is known fail fast with a clear error before invoking `simctl`, and single-panel simulators continue omitting `--display`.
