---
"@tapflowio/mcp-server": patch
---

The testing guide asks an AI agent to capture a flow only when the person asks for one, because `capture_flow` resets the device (on iOS, the keychain and permissions of every app on a shared simulator). An unattended run no longer opens a capture on its own.
