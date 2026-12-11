---
'@tapflowio/ios-agent': patch
---

A flow can tap a link in an iOS web view (#1420). The tree runner's reach looked an element up again by label alone, and a web link is a Link and a StaticText with one label and frame, so the step always failed as `was not where the screen was read (2 near it)`. It now narrows the lookup to the element type the client read, falling back to every type when that finds nothing.
