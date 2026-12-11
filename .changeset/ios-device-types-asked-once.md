---
"@tapflowio/ios-agent": patch
"@tapflowio/agent-core": patch
---

The iOS agent no longer reruns `simctl list devicetypes` on every device-list re-read when the Mac has a watchOS or tvOS simulator. It now asks once about each device type, including types that have no form factor. agent-core exports `RESOURCE_REPORT_INTERVAL_MS`, the interval both agents already used for resource reports.
