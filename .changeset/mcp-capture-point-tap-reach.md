---
'@tapflowio/mcp-server': patch
'@tapflowio/flow-runner': patch
---

While an MCP capture records, a tap by screen coordinates asks the device's reach of the element the latest UI tree puts under the point, before the touch, and a point the device says is covered is kept as a point (#1485). An iOS picker's rows are not in the tree, so a tap on one was named after the tab button beneath it.
