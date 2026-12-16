---
"@tapflowio/relay": patch
---

The relay refuses a WebSocket from a browser page whose origin is not the relay's own address, a configured public URL or `localhost`, before reading any credential. Connections with no origin (agents, the CLI, the MCP server, the flow runner) are unaffected.
