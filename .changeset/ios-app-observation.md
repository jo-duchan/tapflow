---
'@tapflowio/ios-agent': patch
---

Move turning record-time observation on and off out of `IOSAgent` into `AppObservation`, and a launch's wait for app accessibility into `AppAccessibility`. No change in behavior.

<!-- changelog: internal — moves code inside the iOS agent, nothing a user can observe -->
