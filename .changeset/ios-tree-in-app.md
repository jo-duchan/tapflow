---
"@tapflowio/ios-agent": minor
---

The iOS UI tree is read from inside the app under test, from the same accessibility snapshot the XCUITest runner reads, in tens of milliseconds where the runner took 0.2–0.7 s. The tree is the runner's, element for element; the runner still reads a screen with a system alert over the app, a web page in view, a turned interface, and any app that cannot answer, such as one launched with app accessibility off.
