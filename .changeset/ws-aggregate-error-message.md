---
"tapflow": patch
"@tapflowio/flow-runner": patch
"@tapflowio/mcp-server": patch
---

Report the underlying address errors or error code when a WebSocket connection fails with Node's empty-message `AggregateError` (#1463). When no relay is listening on `ws://localhost:<port>`, Node's dual-stack lookup (`::1` and `127.0.0.1`) rejects with an `AggregateError` whose own `message` is empty, leaving `tapflow status`, `tapflow flow run`, `tapflow agent start`, and the MCP server printing a blank error after the colon. Adds a shared `formatError` helper in `@tapflowio/flow-runner` that extracts distinct sub-error details, `cause`, or `code` (falling back safely to `name` or a non-empty string) and uses it across the CLI, `RelayClient`, and MCP server connect paths.
