---
"@tapflowio/relay": patch
---

A recording upload with an unknown buildId no longer returns 500 and leaves the file on disk: a non-integer buildId is refused with 400 and an unknown id with 404, before anything is written.
