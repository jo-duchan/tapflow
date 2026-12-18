---
"@tapflowio/mcp-server": patch
---

`query_ui_tree` now turns returned element `frame` rectangles into the screenshot's coordinate space using `interfaceTurn` (`toFramePoint`), so multiplying a frame center by the portrait screenshot dimensions aligns with `tap` and `swipe` when an iOS app is drawn in landscape (#1119).
