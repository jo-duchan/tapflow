---
"@tapflowio/flow-runner": patch
"@tapflowio/mcp-server": patch
"tapflow": patch
---

When the CLI or the MCP server cannot connect to a relay on another computer from a Mac (`EHOSTUNREACH`), the error now also names the macOS setting that can cause it: System Settings > Privacy & Security > Local Network.
