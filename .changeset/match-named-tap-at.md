---
'@tapflowio/flow-runner': patch
'@tapflowio/relay': patch
---

Flow Capture's Match taps a Toggle's switch on the right row after a fling. The tap was replayed at its recorded point, which a fling of another length had put on another row; it is now replayed on the row the app reported, searched for after a swipe, with `at` on its switch, placed where the touch lay in the row.
