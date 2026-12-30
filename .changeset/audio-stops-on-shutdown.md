---
"@tapflowio/ios-agent": patch
---

Shutting an iOS simulator down from tapflow stops its audio capture. Before this, the agent kept checking the simulator's processes and volume every 1.5 seconds after the shutdown, until the next boot, a relay reconnect or the agent's exit.
