---
"@tapflowio/ios-agent": patch
---

The `capture-wait` metric (`TAPFLOW_STREAM_METRICS=1`) now times a change from the first one not yet encoded rather than the latest, and reports `unobserved` frames, so it shows the 0–33 ms a tap's response waits for the next frame instead of reading ~4.5 ms under motion (#195).

<!-- changelog: internal — a contributor measurement log line, documented in contributing/measurement.md; no user-facing behaviour changes -->
