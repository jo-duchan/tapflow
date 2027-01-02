---
'@tapflowio/android-agent': patch
---

An Android session's screen (its sizes, how it is turned, and what the viewer is told of it) is kept in a class of its own, and so is waiting for the display to settle. No change in behavior.

<!-- changelog: internal — moves code inside the Android agent, nothing a user can observe -->
