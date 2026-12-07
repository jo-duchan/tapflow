---
"tapflow": patch
---

`tapflow logs` and `tapflow admin init` reach a relay that serves HTTPS (a `tls` section in the config) from its own host: the default address is `https://localhost:<port>`. Over a loopback address (`localhost`, `127.0.0.1` or `[::1]`) the relay's certificate is not checked, as `tapflow status` already does; any other address keeps full certificate verification.
