---
"@tapflowio/protocol": minor
"@tapflowio/flow-runner": minor
"@tapflowio/android-agent": minor
"@tapflowio/relay": minor
---

On Android, Flow Capture says when it could not read in time what a tap touched, instead of naming the step from the screen alone without a word. Edit asks you to check the step, and marks it fragile when it taps a point, finds its element by its place, or taps a switch or checkbox. New agent → relay message `capture:missed`, sent only to a relay that names `touch-missed`.
