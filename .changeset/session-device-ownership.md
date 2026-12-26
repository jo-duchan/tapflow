---
'@tapflowio/relay': patch
---

A `device:boot` or `device:shutdown` now acts only on its session's own device, and a WebSocket connection to the path `//` no longer stops the relay.
