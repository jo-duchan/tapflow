---
'@tapflowio/relay': patch
---

Move how a connection's credential is judged, and judged again, out of `RelayServer.ts` into a class of its own. No change in behavior.

<!-- changelog: internal — moves code inside the relay, nothing a user can observe -->
