---
'@tapflowio/ios-agent': patch
---

The four build-extraction errors from `installBuild` reach the English dashboard in English: a missing extractor, a failing `unzip` or `tar`, and an archive with no `.app` directory. The `.app` wording is the relay's own, and the tool's first stderr line is still appended (#1339).
