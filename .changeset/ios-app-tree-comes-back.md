---
"@tapflowio/ios-agent": patch
---

On iOS, an app that is slow to answer after a launch goes back to the fast in-app UI tree as soon as it answers. It used to stay on the slower XCUITest runner until it was launched again, which on iOS 27 happened to most launches.
