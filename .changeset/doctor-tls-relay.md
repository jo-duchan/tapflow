---
"tapflow": patch
---

`tapflow doctor` checks the port the install uses and recognises a relay holding it. Doctor always checked port 4000, whatever `local.port` or `TAPFLOW_PORT` said, and when the port was taken it suggested `lsof -ti:4000 | xargs kill` — on the usual all-in-one setup the thing on the port is the relay itself, so the advice killed the running relay. Doctor now checks the configured port, and when a tapflow relay answers `/api/v1/auth/status` on it it reports a warning without the kill hint. A relay with a `tls` block answers only over HTTPS, so the probe retries the loopback request over HTTPS and accepts the certificate for that one request, as `tapflow status` does, and it never follows a redirect, which could make another process on the port read as a relay elsewhere.
