---
'@tapflowio/ios-agent': patch
---

On iOS, app accessibility stays on after the UI tree runner stops. The runner's test session turns the device's app accessibility setting off whenever it ends, so a recorded or MCP-armed device lost element names and touch targets from the next app launch. The agent now turns it back on about a second after a runner ends and checks it before every launch. A `flow run` or MCP boot turns it on too, so the in-app UI tree reads from the first launch; it costs the app 13–21 MB, and a later boot by a person who is not recorded puts the setting back.
