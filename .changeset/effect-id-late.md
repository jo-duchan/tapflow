---
"@tapflowio/flow-runner": patch
"@tapflowio/mcp-server": patch
"@tapflowio/relay": patch
---

Flow Capture no longer reads an identifier that only arrived or left, on an element in the same place with the same name, as a change; it checks that element by its name and role, state included. SwiftUI gives a tab bar button its symbol's name as an identifier about two seconds after the screen is up, and the first tap after a launch wrote the whole tab bar into its `expect`. An identifier that changed is still a change.
