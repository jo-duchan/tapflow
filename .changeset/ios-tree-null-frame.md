---
"@tapflowio/ios-agent": patch
---

The iOS UI tree is read from inside the app on a SwiftUI screen holding an element with no frame (an empty text), which before sent the whole read, and where a tap lands, to the XCUITest runner: 23 of 35 reads in an eight-step Ice Cubes flow, which now runs in 25–28 s instead of 43 s (iOS 26.5). The element is read as the zeros the runner prints for it, and left out of both trees alike; a web view's page with no frame is still read by the runner, as before.
