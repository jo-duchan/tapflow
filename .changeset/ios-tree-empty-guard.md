---
"@tapflowio/ios-agent": patch
---

An iOS UI tree read no longer returns an empty tree when the runner answers for another app or for an app that is not running (#432). The reader previously checked only for `Element subtree:` or `Application,` anywhere in the response, so a well-formed `debugDescription` for a different bundle ID, a `pid: 0` stub, or a windowless app passed the guard and parsed to `[]`. It now verifies that `Element subtree:` is rooted at a live `Application` (`pid > 0`), has a usable screen frame, and ends with a `Query chain:` matching the requested bundle ID — throwing `PlatformError` otherwise, while a running app's genuinely empty screen still returns `[]`.
