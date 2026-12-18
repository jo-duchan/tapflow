---
'tapflow': patch
'@tapflowio/flow-runner': patch
---

`tapflow flow import --from maestro` makes a flow file with no config section, or with one that names neither `appId` nor `url`, a gap, subflows included, since Maestro refuses to run such a file.
