---
"@tapflowio/flow-runner": minor
"@tapflowio/mcp-server": minor
"@tapflowio/ios-agent": patch
"@tapflowio/relay": patch
"tapflow": minor
---

A flow can take the device offline and bring it back with `setNetwork: offline | online`. The network is put back when the flow ends, passed or failed, and a cancelled run asks for it too. iOS needs the network extension on the Mac that runs the device.
