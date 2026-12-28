---
"@tapflowio/mcp-server": patch
"@tapflowio/flow-runner": patch
"tapflow": patch
---

A failed screenshot, UI tree, tap-position or focused-field read judges the session by one rule. When the relay's connection closes during `run_flow`, the step ends at once as an environment failure that says to call `connect_device` again, even when the screen can still be read, instead of waiting out its timeout and reporting that no element matched. Boot advice left over from a session the client has left is no longer given.

`connect_device` no longer fails on a session whose agent restarted or went away, saying the client no longer holds it.

`tapflow flow run` ends a step at once when the relay's connection closes, as an environment failure (exit code `2`). It used to wait out the step's timeout and could end as a failure of the app (exit code `1`).
