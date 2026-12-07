---
"@tapflowio/relay": patch
---

The iOS upload check reads each slice's platform from the executable's Mach-O header instead of asking `lipo` for its CPU type, so a device build is refused when the relay can read its platform, and the check runs on Linux and Docker relays too.
