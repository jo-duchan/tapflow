---
"@tapflowio/protocol": minor
"@tapflowio/mcp-server": minor
"@tapflowio/relay": minor
---

The session watch page groups an AI agent's MCP Flow Capture into its own actions and each Verify, with the Verify's result, and offers a passing Verify's YAML to copy or download while the page stays open. New messages `session:capture-phase` (MCP holder to relay), `watch:capture-phase` and `watch:capturing` (relay to watchers), and `watch:started.capturing`; the relay passes phases on to the session's watchers and stores nothing.
