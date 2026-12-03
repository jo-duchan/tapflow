---
"@tapflowio/ios-agent": patch
---

The first touch in an iOS app process is paired with the app's report of it even when the report is late (#1296). The first touch installs the observer's hooks and runs the screen's first hit test, and on a loaded iOS 27.0 simulator the app wrote its report 762 ms after the touch, past the 500 ms the agent waited. The agent now waits up to 1.5 s. Nothing waits on it: the input is answered first. Reports are now paired by when the touch happened (`UITouch.timestamp`) rather than when the app received it, which for a first touch came after the down of a second tap 150 ms behind it, so two quick taps at the same spot each keep their own report.
