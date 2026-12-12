---
"@tapflowio/flow-runner": patch
"@tapflowio/mcp-server": patch
---

MCP Flow Capture names each element an agent tapped as the dashboard's Flow Capture does (label first, then identifier), on the screen its Verify found the element in after the reset, and replays the renamed flow before returning it; the agent's selectors are kept if that replay fails. The engine's new `nameTouches` option gives each passed `tapOn` and `longPressOn` that name (`StepResult.named`). On iOS 27 SwiftUI gives a tab button its SF Symbol's name as an identifier on some launches only, so an agent's flow tapping by it failed on a later run.
