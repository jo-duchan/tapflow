---
'@tapflowio/relay': patch
---

The relay's Docker image ships axios 1.22.0. The relay does not use the code GHSA-6746-99mh-37fc is about (axios's fetch adapter), so this only clears reports from image scanners.
