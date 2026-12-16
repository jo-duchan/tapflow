---
"@tapflowio/flow-runner": minor
"tapflow": minor
"@tapflowio/relay": minor
---

A step that failed on its `expect` carries `anchorFailure` (#1148): `not-shown` with every anchor still missing at the timeout, or `already` when the screen looked that way before the touch, and the step's whole `expect`. `tapflow flow run` sends it with the run record, the relay keeps it whole or not at all, and a run's page names each element and gives the lines to remove from the flow file, as Flow Capture writes them (`anchorsToYaml`). A step whose `expect` could not read the screen at all after the touch now fails as the environment's, instead of failing an `appear` as the app's or passing a `gone`.
