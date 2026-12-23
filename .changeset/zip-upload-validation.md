---
"@tapflowio/relay": patch
"@tapflowio/ios-agent": patch
---

An `.app.zip` build is checked at upload, as a `.tar.gz` already was: the relay refuses one that holds a symbolic link or special file, or an absolute path or `..`, and one whose entries declare more than `TAPFLOW_MAX_UNPACKED_BYTES` in total (a declared size; a `.tar.gz` is measured as it unpacks). The iOS agent no longer installs a `.app` that is a link to a folder elsewhere, and an install whose archive does not extract or holds no usable `.app` leaves the app it was replacing in place. Thanks to @fazralbs for the report.
