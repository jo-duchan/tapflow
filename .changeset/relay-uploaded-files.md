---
'@tapflowio/relay': patch
---

Move serving uploaded files and the one-time build downloads out of `RelayServer.ts` into a class of their own. No change in behavior.

<!-- changelog: internal — moves code inside the relay, nothing a user can observe -->
