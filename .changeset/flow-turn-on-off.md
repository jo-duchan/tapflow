---
"@tapflowio/protocol": minor
"@tapflowio/flow-runner": minor
"@tapflowio/ios-agent": minor
"@tapflowio/android-agent": minor
"@tapflowio/relay": minor
"@tapflowio/mcp-server": minor
"tapflow": minor
---

Flows can turn a switch or checkbox on or off with `turnOn` and `turnOff`: pressed only when it is not in that state yet, and failed when it does not change. The UI tree now gives a switch or checkbox that is off `checked: false`, which it used to leave out; an element without `checked` has no known state.
