---
"@tapflowio/flow-runner": patch
"@tapflowio/relay": patch
---

Flow Capture writes `scroll { until }` with an exact label, and a tap with an exact label when another label on its screen contains it, so a search for "Row 2" no longer stops at "Row 20". The engine's `nameTouches` also gives `StepResult.namedUntil`.
