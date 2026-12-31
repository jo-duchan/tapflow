---
'@tapflowio/ios-agent': patch
---

A build with a read-only folder in its `.app` installs on an iOS simulator. `simctl install` refuses such a folder, and the install failed with an `EACCES` error about a temporary file. The agent now makes the folders writable after it extracts the build. A temporary folder that cannot be deleted no longer changes an install's result.
