---
'@tapflowio/ios-agent': patch
---

Move the clipboard read and write requests, and the queue that orders work on a simulator's pasteboard, out of `IOSAgent`
into a class of their own.

<!-- changelog: internal — moved code, no change in behavior -->
