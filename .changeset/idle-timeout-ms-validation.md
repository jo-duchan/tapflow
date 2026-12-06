---
"@tapflowio/relay": patch
---

Validate `IDLE_TIMEOUT_MS` as an integer between 0 and 2147483647 ms, warning and falling back to the 5-minute default on invalid or out-of-range values (#1337).
