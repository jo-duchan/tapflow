---
'@tapflowio/flow-runner': patch
'@tapflowio/relay': patch
'@tapflowio/mcp-server': patch
---

A captured tap on a SwiftUI Toggle's switch is written with `at`, so the flow flips it. The app reports the Toggle's row as what the touch hit, and the switch sits at the row's end, 2 pt past it, so the dashboard's Flow Capture and an AI agent's capture over MCP named the row and wrote a tap on its centre, which does nothing. A report around a smaller element the touch went down on now names that element, with `at`.
