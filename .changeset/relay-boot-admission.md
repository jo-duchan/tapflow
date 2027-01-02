---
'@tapflowio/relay': patch
---

Move deciding whether and when a boot goes to its Mac out of `RelayServer.ts` into a class of its own. No change in behavior.

<!-- changelog: internal — moves code inside the relay, nothing a user can observe -->
