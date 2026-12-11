---
'@tapflowio/flow-runner': patch
'@tapflowio/relay': patch
---

Flow Capture judges whether a recorded swipe is straight enough to become `scroll { until }` in pixels, using the screen's aspect, so the same angle (within about 27°) applies on either axis and in either orientation (#1218). Judged in fractions of the screen, a vertical swipe on an upright phone had to be within about 13° and a horizontal one passed at about 47°, the other way round on a sideways screen.
