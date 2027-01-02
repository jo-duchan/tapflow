---
'@tapflowio/mcp-server': patch
'@tapflowio/flow-runner': patch
---

Fixed a turn or fold that could not be sent ending the whole process. When the relay connection was down as a flow reached `setOrientation` or `setPosture`, the step failed at once, and the wait it had already registered later rejected with nobody listening. The MCP server exited, sometimes during an unrelated tool call, and `tapflow flow run` exited 1 instead of 2.
