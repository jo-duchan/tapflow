---
"@tapflowio/ios-agent": patch
---

On iOS, the first UI tree after a launch waits for the app to answer from inside, for up to 3.6 s, instead of going to the slower XCUITest runner after 1.5 s. The runner reads the same app, so it had to wait for it too. On Ice Cubes the first tree comes 2.4 s after the launch instead of 3.7 s (MacBook, iOS 26.5).
