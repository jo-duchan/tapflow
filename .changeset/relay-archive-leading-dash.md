---
"@tapflowio/relay": patch
---

A `.tar.gz` or `.app.zip` build whose `.app` folder name starts with `-` is rejected, and the relay passes archive entry names to `tar` after `--`, so GNU `tar` on a Linux relay no longer reads such a name as an option.
