---
"@tapflowio/ios-agent": patch
---

On iOS, a tap on a switch is no longer ignored when the app is busy. A `UISwitch` changes only if its gesture recogniser began before the finger lifted, and a busy app begins it after the 50 ms a tap lasted. The agent now asks the app, and lifts once the switch has taken the touch, for up to 2 s; any other tap lifts as soon as the app has it (5-8 ms more at normal speed). It asks an app whose UI tree has been read, as a flow does; a tap sent while a busy app is still opening a screen can still be ignored.
