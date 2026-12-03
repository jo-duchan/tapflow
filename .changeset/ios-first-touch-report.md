---
"@tapflowio/ios-agent": patch
---

The first touch in an iOS app process is paired with the app's report of it even when the report is late (#1296). The first touch installs the observer's hooks and runs the screen's first hit test, and on a loaded iOS 27.0 simulator the app wrote its report 762 ms after the touch, past the 500 ms the agent waited. The agent now waits up to 1.5 s, the same window it already allows between a touch and its report. Nothing waits on it: the input is answered first.
