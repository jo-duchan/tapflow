---
"@tapflowio/ios-agent": minor
---

A tap on a React Native app's text works on iOS (#1499). React Native lists each text in the iOS UI tree twice, with the same label and frame, so a flow could name it only by `index`, and every tap on it failed with "was not where the screen was read (2 near it)". The tree now lists an exact repeat once, and the tree runner treats two copies with the same frame as one element when it asks where a touch lands. `index` now counts such a text once, so an `index` among matches that included one can name another element, or none: check iOS flows that use `index` on React Native screens, hand-written or saved by Flow Capture.
