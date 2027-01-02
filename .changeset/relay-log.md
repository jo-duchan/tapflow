---
'@tapflowio/relay': patch
---

Move the log that `tapflow logs` reads out of `RelayServer.ts` into a class of its own. No change in behavior.

<!-- changelog: internal — moves code inside the relay, nothing a user can observe -->
