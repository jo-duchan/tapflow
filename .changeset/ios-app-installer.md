---
"@tapflowio/ios-agent": patch
---

Move the handling of an install request, and the record of installs in flight, out of `IOSAgent` into `AppInstaller`. No change in behavior.

<!-- changelog: internal — moves code inside the iOS agent, nothing a user can observe -->
