---
"@tapflowio/ios-agent": minor
"@tapflowio/protocol": minor
"@tapflowio/flow-runner": minor
"@tapflowio/mcp-server": minor
"@tapflowio/relay": minor
---

iOS types through the app observer (#1404): the text is inserted into the focused field from inside the app, after the field's delegate is asked as a paste asks it (iOS 26's plural `shouldChangeCharactersInRanges:` first), and the result is checked there; the pasteboard and ⌘V remain for responders the observer does not type into (web views, Flutter) and for a device booted with an older observer. A request the app did not take in time is taken back and never followed by a paste. New input error reason `input-rejected` (the field's rules refused the text; nothing typed; a product failure, never typed another way). `input:type` gains an optional `replace`, sent by flow-runner and the MCP server's `run_flow` for `inputText` with `replace: true`, so the observer selects in the app.
