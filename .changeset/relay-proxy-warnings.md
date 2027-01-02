---
'@tapflowio/relay': patch
---

Move the warnings about a misconfigured reverse proxy out of `RelayServer.ts` into a class of their own. No change in behavior.

<!-- changelog: internal — moves code inside the relay, nothing a user can observe -->
