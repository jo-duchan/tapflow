---
'@tapflowio/mcp-server': patch
---

`connect_device` with `capture: true`, `reset: true` and `buildId` installs the build after the reset, as `tapflow flow run` does. The reset alone reinstalls only an app the device already has, so on a device that never had the app the agent's `launch_app` failed.

Backfills: #1490
