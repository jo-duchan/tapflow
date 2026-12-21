---
'@tapflowio/flow-runner': patch
---

A tap on a screen that just appeared is no longer dropped while the screen slides in. iOS ignores a touch during a push, and its UI tree shows the new screen's final positions from the moment the push starts, so a tap reported as reaching a control that had just appeared could do nothing (an Ice Cubes switch, 2 of 14 runs). A `tapOn`, `longPressOn` or selector `pinch` now waits until 0.6 s after the screen last changed, on both platforms: after the step that changed it, or a read that found things moved, whichever is later. The wait is worked out once, when the element is found: movement a later read sees does not start it again. A screen no step or read changed does not wait, nor does a run's first touch unless the element only just appeared.

A flow also checks a condition again sooner on a device that answers fast: `assertVisible`, `assertNotVisible`, `assertField`, a selector not yet shown and a touch's `expect` read again after twice the last read, between 100 ms and 500 ms, instead of every 500 ms. After a failed read the wait is 500 ms, and waits that judge whether the screen held still keep 500 ms. `pollIntervalMs` is now the most a check waits.
