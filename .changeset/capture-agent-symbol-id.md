---
"@tapflowio/flow-runner": patch
---

MCP Flow Capture names each tapped element as the dashboard's Flow Capture does (`selectorFor`: label first, then identifier), instead of keeping the agent's selector. On iOS 27 SwiftUI gives a tab button its SF Symbol's name as an identifier on some launches only, so an agent's flow tapping by it failed on a later run.
