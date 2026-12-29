---
'@tapflowio/relay': patch
---

A multipart upload whose parts are malformed no longer stops the relay: each upload route answers the parser's first error only (GHSA-839c-jg69-wj42).
