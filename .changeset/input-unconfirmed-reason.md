---
"@tapflowio/protocol": minor
"@tapflowio/ios-agent": patch
"@tapflowio/flow-runner": patch
"@tapflowio/mcp-server": patch
"@tapflowio/relay": patch
---

Typing the iOS agent could not confirm is reported as unconfirmed, not as refused. The agent now answers it with the new input reason `unconfirmed`: the text was sent and may still land. flow-runner reports it as "not confirmed" and counts it as the environment's failure, as it does a lost acknowledgement. Flow Capture's Match and Verify no longer type the recorded keys on top of a paste that may still land, which could type the text twice. The MCP server tells the AI agent to check the screen before typing again. `run_flow` now counts the failure as the environment's, as the CLI does, where it counted it as the app's. An MCP capture lists that typing as not confirmed, and so does typing whose answer never arrived (a timeout or a dropped connection), as it already did for a tap; `run_flow` counts that one as the environment's too.

A reason a client does not recognise now reads as `unconfirmed` rather than `channel-unavailable`. An unrecognised reason comes from a newer agent, and the advice to reconnect was wrong for most reasons a later release adds. An absent reason still reads as `channel-unavailable`. An MCP server from an earlier release, used with this iOS agent, adds the `channel-unavailable` advice ("reconnect the session") to the could-not-confirm message.
