---
"@tapflowio/flow-runner": minor
"tapflow": minor
"@tapflowio/relay": minor
---

A flow's `expect.appear` element with a `text` takes `ignoreNumbers: true`: the text matches with any numbers in place of its own, and the touch must show one such text, as it reads, on more elements than the screen before it did (#1148). Flow Capture's Edit sets it by clicking a number in a check's chip, so a check whose number differs between Match and Verify is kept instead of left out; a run's page offers the line with the key before the lines to remove. Refused on a `gone` check. A `tapflow` from 0.34.0 or earlier refuses a flow that uses it.
