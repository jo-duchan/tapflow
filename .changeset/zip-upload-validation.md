---
"@tapflowio/relay": patch
"@tapflowio/ios-agent": patch
---

An `.app.zip` build is checked at upload the way a `.tar.gz` already was: the relay refuses one that holds a symbolic link or special file, an absolute path or `..`, or more than `TAPFLOW_MAX_UNPACKED_BYTES` unpacked. The iOS agent no longer installs a `.app` that is a link to a folder elsewhere. Thanks to @fazralbs for the report.
