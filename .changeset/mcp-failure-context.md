---
'@tapflowio/mcp-server': minor
'@tapflowio/relay': minor
---

A failed MCP `run_flow`, `capture_flow` Verify or element `tap` now returns `failureContext`: the UI tree read at the moment the step failed (at most 150 elements, text fields cut to 160 characters, secure field labels withheld) and the app logs from the start of the run (newest 100 lines, at most 16,384 characters), each saying when it was truncated, and `unavailable` with a reason when a half could not be read. Values the run typed or held as secrets are redacted from both. The relay now watches the app's logs for an MCP holder as it does for a person, so those logs reach the MCP server; a flow-runner holder still gets no watch. Update the relay and the MCP server together: with an older relay the tree still arrives and the logs say unavailable.
