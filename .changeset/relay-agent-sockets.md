---
'@tapflowio/relay': patch
---

Move registering agents, waiting for one that dropped, and following its list of devices out of `RelayServer.ts` into classes of their own. No change in behavior.

<!-- changelog: internal — moves code inside the relay, nothing a user can observe -->
