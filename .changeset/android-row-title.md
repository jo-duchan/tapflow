---
"@tapflowio/protocol": minor
"@tapflowio/flow-runner": minor
"@tapflowio/android-agent": minor
"@tapflowio/relay": minor
"@tapflowio/mcp-server": minor
"tapflow": minor
---

On Android, `turnOn` and `turnOff` find an unnamed switch or checkbox by the title of its row, as in the Settings app and a Compose `toggleable` row. The UI tree gives such a control `rowLabel`. A `tapOn` by the same name still finds the title alone. A step on an unnamed Compose row, selected by `role` and `index`, no longer fails with `was not where the screen was read`.
