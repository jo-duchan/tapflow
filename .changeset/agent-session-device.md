---
"@tapflowio/agent-core": patch
"@tapflowio/ios-agent": patch
"@tapflowio/android-agent": patch
---

The iOS and Android agents refuse a boot or a shutdown that names a device other than its session's, as the relay has since 0.38.0. This is a second check behind the relay's (GHSA-5vwh-v5pm-gjc2), and it also covers an agent connected to an older relay.
