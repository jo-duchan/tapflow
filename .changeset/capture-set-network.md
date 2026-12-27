---
"@tapflowio/flow-runner": minor
"@tapflowio/relay": minor
"@tapflowio/protocol": minor
"@tapflowio/mcp-server": patch
---

Flow Capture in the dashboard records going offline and back online as `setNetwork` steps, and Match and Verify switch the device as the person did. The device is left as it was when a replay ends or is stopped. The relay now answers a network switch for an agent that does not support it, so a flow fails at once instead of waiting for an answer.
