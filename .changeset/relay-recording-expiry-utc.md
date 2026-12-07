---
"@tapflowio/relay": patch
---

A recording no longer expires hours early on a relay host ahead of UTC, or late on one behind it. The download route read the stored expiry as the host's local time; it now reads it as the UTC time it was written as.
