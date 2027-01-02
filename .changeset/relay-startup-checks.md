---
'@tapflowio/relay': patch
---

Move the checks the relay makes of its database and config at start out of `RelayServer.ts` into a file of their own. No change in behavior.

<!-- changelog: internal — moves code inside the relay, nothing a user can observe -->
