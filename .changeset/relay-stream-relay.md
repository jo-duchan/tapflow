---
'@tapflowio/relay': patch
---

Move the forwarding of a streamed frame out of `RelayServer.ts` into a class of its own. No change in behavior.

<!-- changelog: internal — moves code inside the relay, nothing a user can observe -->
