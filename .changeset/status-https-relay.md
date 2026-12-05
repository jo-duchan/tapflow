---
'tapflow': patch
---

`tapflow status` connects to a relay that serves HTTPS. When `tapflow.config.json` has a `tls` block it now defaults to `wss://localhost:<port>` and accepts that relay's certificate on a loopback address, the way the agents already do (`isLocalhostWss`), so it lists agents on a TLS relay run on the relay host. A remote relay keeps full certificate verification.
