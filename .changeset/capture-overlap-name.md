---
"@tapflowio/flow-runner": patch
"@tapflowio/relay": patch
---

Flow Capture no longer names a tap after the wrong one of two overlapping elements. A tap is named after the element the app reported it hit; when the app did not report one and two named elements overlap at the point, the tap is kept as its point and marked fragile.
