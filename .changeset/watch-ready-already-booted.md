---
'@tapflowio/protocol': patch
'@tapflowio/relay': patch
'@tapflowio/mcp-server': patch
---

The session watch page shows a device the AI agent found already running (#1402). The relay tells an AI holder in `session:joined` whether the device is streaming (`streaming`), and `connect_device` boots a running device that is not, so its stream starts; a device the relay knows to be off is still left for `boot_device`. When that boot is refused or takes longer than 30 s, `connect_device` still connects and adds a `watchNote` asking the agent to call `boot_device`.
