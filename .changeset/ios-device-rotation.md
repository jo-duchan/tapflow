---
'@tapflowio/ios-agent': patch
---

Move turning a device, and the queue its turns wait in, out of `IOSAgent` into `DeviceRotation`. No change in behavior.

<!-- changelog: internal — moves code inside the iOS agent, nothing a user can observe -->
