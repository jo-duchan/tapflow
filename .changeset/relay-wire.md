---
'@tapflowio/relay': patch
---

Move sending to a socket, the refusal wording and the judgement of an input error out of `RelayServer.ts` into files of their own. No change in behavior.

<!-- changelog: internal — moves code inside the relay, nothing a user can observe -->
