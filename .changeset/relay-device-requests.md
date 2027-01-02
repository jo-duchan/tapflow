---
'@tapflowio/relay': patch
---

Move how requests to a device and their answers are passed on out of `RelayServer.ts` into a class of its own. No change in behavior.

<!-- changelog: internal — moves code inside the relay, nothing a user can observe -->
