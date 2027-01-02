---
'@tapflowio/relay': patch
---

Move the log of refused messages and its rate limit out of `RelayServer.ts` into a class of its own. No change in behavior.

<!-- changelog: internal — moves code inside the relay, nothing a user can observe -->
