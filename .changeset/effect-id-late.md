---
"@tapflowio/flow-runner": patch
"@tapflowio/mcp-server": patch
"@tapflowio/relay": patch
---

Flow Capture no longer reads an element that only gained or lost an identifier as one that appeared or went. SwiftUI gives a tab bar button its symbol's name as an identifier about two seconds after the screen is up, and the first tap after a launch wrote the whole tab bar into its `expect`. An identifier that changed is still a change.
