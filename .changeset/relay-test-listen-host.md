---
"@tapflowio/relay": patch
---

<!-- changelog: internal — a listen address option used only by tests; the relay still binds dual-stack by default -->

`RelayServer` takes an optional `listenHost`. Tests bind 127.0.0.1 so another local process cannot take their connections.
