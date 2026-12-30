---
'@tapflowio/ios-agent': patch
---

A simulator shut down soon after it booted no longer comes back on by itself. A UI tree read or an app install that was waiting for the UI tree runner to start used to start a new runner once the shutdown cancelled it, and starting one boots the simulator.
