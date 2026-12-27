---
"@tapflowio/protocol": minor
"@tapflowio/agent-core": minor
"@tapflowio/flow-runner": minor
"@tapflowio/relay": minor
"@tapflowio/ios-agent": minor
"@tapflowio/android-agent": minor
"@tapflowio/mcp-server": minor
"tapflow": minor
---

`launchApp: { restart: true }` stops a running app and starts it again, keeping its data. `tapflow flow import --from maestro` writes it for Maestro's `launchApp`, which restarts the app, and starts each converted flow with `clearState` when the source has none.
