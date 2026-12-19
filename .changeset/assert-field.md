---
'tapflow': minor
'@tapflowio/flow-runner': minor
'@tapflowio/mcp-server': minor
'@tapflowio/relay': minor
'@tapflowio/protocol': minor
---

A flow step `assertField: <value>` or `assertField: { value, exact, id, timeout }` checks what the focused field holds (#1486), polled until the timeout. `exact: false` checks a part of it, `id` the field's identifier. A field that hides its text fails at once; a relay, agent or host that cannot read a field fails as the environment's.

The relay answers `GET /api/v1/sessions/:sessionId/field` (`UiFieldRead` in protocol) to the session's holder only, with the field's identifier, placeholder, `secure` and value, never a secure field's value, and never logged. A tool on the relay's own Mac, whose session is held as `anon`, is answered when the request is local.

`FlowDriver.readField` and `SessionDevice.readField` are optional; `RelayClient`, `SocketFlowDriver`, the MCP server's `run_flow` driver and the dashboard's Flow Capture channel implement them. `readFieldBody`, `predatesFieldRoute` and `FieldRead` are exported from both entries.
