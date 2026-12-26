---
'@tapflowio/protocol': patch
'@tapflowio/relay': patch
'@tapflowio/android-agent': patch
'@tapflowio/flow-runner': patch
'@tapflowio/mcp-server': patch
---

On Android, Flow Capture finds the switch a recorded tap touched by the title of its row, instead of taking the nearest switch with the same identifier when the list stopped at another place. When it cannot tell which one it was, the tap keeps its recorded point and is marked fragile.

Two taps on one element are no longer taken for a tap and its retry when their recorded pictures are blank, or when the app reported the switch in different states.
