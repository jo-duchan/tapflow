---
'@tapflowio/flow-runner': patch
'@tapflowio/mcp-server': patch
---

An MCP `tap` made right after another tool call opened a screen waits until that screen can take it. Each `tap` and `run_flow` was a flow run of its own, so the wait a flow makes after a step that changed the screen (0.6 s, for iOS, which drops a touch while a pushed screen slides in) had no earlier step to count from, and a tap sent within about half a second of the call that opened the screen could be ignored. The MCP server now keeps the session's last action between calls and the run waits from it; a tap after another `tap` or `run_flow`, on a screen that did not change, still does not wait; after any other input (a tap by point, typed text, a key, a launch) it waits out what is left of the 0.6 s, since nothing read the screen before that input. Embedders of the flow engine can do the same with `EngineOptions.lastAction` and `FlowResult.lastAction`.
