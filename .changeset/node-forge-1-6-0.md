---
"@tapflowio/relay": patch
---

The relay's Docker image ships `node-forge` 1.6.0. The relay does not use the code its advisories are about, so this only clears reports from image scanners; fresh npm installs already resolve it.
