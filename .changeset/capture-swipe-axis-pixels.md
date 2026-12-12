---
'@tapflowio/flow-runner': patch
'@tapflowio/relay': patch
---

Flow Capture no longer requires a recorded swipe to be nearly straight before turning it into `scroll { until }` (#1218). The slant was measured in fractions of the screen, so the limit was about 13° for a vertical swipe on an upright phone and about 47° for a horizontal one, the other way round on a sideways screen, and a scroll made with a mouse often stayed a swipe. Its direction is now the axis it moved further along in pixels, using the screen's aspect; whether it was a scroll is still decided by what the screen did, and content that moved mostly on a slant stays a swipe. A full-screen list on an iPhone held sideways is no longer read as scrolling sideways: its way is the one more of its items line up in (sideways only when clearly more do; where neither does, the list's shape decides as before), counting a row iOS lists twice in one frame once.
