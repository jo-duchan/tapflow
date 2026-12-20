---
'@tapflowio/flow-runner': minor
'@tapflowio/mcp-server': minor
'@tapflowio/relay': minor
---

`tapOn` and `longPressOn` take `at`: where inside the element the selector names to touch. `at: { role }` is the one element of that role inside its frame, found again on every run; `at: [x, y]` is a fraction of its frame. Flow Capture writes it, in the dashboard and through MCP, when the element tapped has no name of its own and a named control around it does (a SwiftUI Toggle's switch).
