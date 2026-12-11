---
"@tapflowio/relay": patch
---

A data directory the relay creates gets a `.gitignore` of `*`, so a relay that makes its data directory inside a git repository does not leave its database and generated `jwt-secret` to be committed. An existing data directory is left as it is.
