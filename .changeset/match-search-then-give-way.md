---
'@tapflowio/relay': patch
---

Flow Capture's Match taps a Toggle's switch on a row it had to scroll to find. When the screen read before the tap did not hold the row (Android leaves rows off the screen out), the search tapped the row's centre; the tap is now judged again once the search brings the row on, and the switch is tapped with `at`.
