---
'@tapflowio/ios-agent': patch
---

An iOS simulator that tapflow shuts down stays off. A UI tree read that was waiting for the UI tree runner to start, or an app install that came right after the shutdown, could start a new runner, which booted the simulator again. A read that came while a Full reset or a change of service tier was taking the simulator down could start one too.
