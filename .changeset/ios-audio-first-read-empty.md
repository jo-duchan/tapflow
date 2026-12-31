---
'@tapflowio/ios-agent': patch
---

Start audio capture at the first read that finds the simulator's processes. When the read at boot found none, the simulator stayed silent until its next boot.
