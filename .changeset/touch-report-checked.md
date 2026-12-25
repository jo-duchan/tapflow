---
'@tapflowio/protocol': patch
'@tapflowio/relay': patch
'@tapflowio/ios-agent': patch
'@tapflowio/android-agent': patch
---

A recorded touch's report (`capture:touched`) says whether the switch or checkbox the finger went down on was on, read before the touch changed it. Nothing reads it yet.

<!-- changelog: internal — a field on the recording's touch report that no released feature reads yet; Flow Capture writing turnOn and turnOff from it gets the entry -->
