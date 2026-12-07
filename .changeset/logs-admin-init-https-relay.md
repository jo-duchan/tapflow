---
"tapflow": patch
---

`tapflow logs` and `tapflow admin init` reach a relay that serves HTTPS (a `tls` section in the config) from its own host: the default address is `https://localhost:<port>`, and the relay's certificate is accepted for `localhost`, as `tapflow status` already does. Any other address keeps full certificate verification.
