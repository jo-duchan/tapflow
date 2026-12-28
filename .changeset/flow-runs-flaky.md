---
"@tapflowio/flow-runner": minor
"@tapflowio/relay": minor
"tapflow": patch
---

Flow Runs counts the flows that passed only on a retry, and a run's page lists every attempt of a flow that was run again. A failed flow's steps show their time beside their name. `tapflow flow run --retries` does not warn about how a flow starts when only device steps such as `setNetwork`, or another app's `clearState`, come before its `clearState`.
