---
"@tapflowio/ios-agent": minor
"@tapflowio/protocol": minor
"@tapflowio/flow-runner": minor
"@tapflowio/mcp-server": minor
"@tapflowio/relay": minor
---

iOS typing into a field that refuses pasted text (many one-time-code fields) is answered with a new input error reason, `field-refused`, without sending the paste: nothing was typed. flow-runner types a text of digits only one key at a time in its place, and fails any other text as the app's failure (exit code 1) instead of "it may still land" (exit code 2). The MCP server's `run_flow` does the same, and `type_text` advises `press_key` outside a Flow Capture. The app observer now finds a focused field that refuses every edit-menu action (React Native's `contextMenuHidden`), which it missed, so a type into one was answered done with nothing typed.
