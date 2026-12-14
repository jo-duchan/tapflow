---
"@tapflowio/ios-agent": minor
"@tapflowio/protocol": minor
"@tapflowio/flow-runner": minor
"@tapflowio/mcp-server": minor
"@tapflowio/relay": minor
---

iOS typing into a field that refuses pasted text (many one-time-code fields) was answered done with nothing typed, since the field drops the paste. It is now answered with a new input error reason, `field-refused`, without sending the paste. flow-runner types a text of digits only one key at a time in its place, and fails any other text, or a `replace`, as the app's failure (exit code 1). The MCP server's `run_flow` does the same, and `type_text` advises `press_key` for digits outside a Flow Capture. The app observer now finds a focused field that refuses every edit-menu action (React Native's `contextMenuHidden`), which it missed. A CLI or MCP server from 0.34.0 or earlier reads the new reason as `channel-unavailable`.
