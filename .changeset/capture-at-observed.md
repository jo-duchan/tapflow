---
'@tapflowio/flow-runner': patch
'@tapflowio/relay': patch
'@tapflowio/mcp-server': patch
---

A captured tap on a SwiftUI Toggle's switch is written with `at`, so the flow flips it. The app reports the Toggle's row as what the touch hit, and the switch sits at the row's end, 2 pt past it, so the dashboard's Flow Capture and an AI agent's capture over MCP named the row and wrote a tap on its centre, which does nothing. A report around a smaller control the touch went down on (a switch, a button) now gives way to that control, named with `at`; a caption or an icon that runs past a reported cell still leaves the cell's name.
