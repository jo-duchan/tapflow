---
'@tapflowio/protocol': minor
'@tapflowio/ios-agent': patch
'@tapflowio/flow-runner': patch
'@tapflowio/relay': patch
---

Flow Capture matches a range recorded on an iPhone held sideways at the turn it was recorded at (#1428). Match turned the device to a landscape, which on iOS is always the notch-left one, so a range recorded with the notch on the right had every tap and swipe matched 180° across. It now turns the device, on Android as well, a quarter at a time to where the range began, waits for the app to draw itself turned before touching it, and where the app does not turn with the device, places each point where the person touched it in the app; a point laid out again (upright where it was sideways) is marked `turned` in Edit. `TouchObservation` gains an optional `interfaceTurn`: the app's turn at the touch, which the iOS agent reads off the touch in the app's window and the framebuffer.
