---
"@tapflowio/relay": patch
---

A browser on the relay's Mac no longer gets the sign-in-free access given to the agent and the CLI there: a WebSocket that sends an `Origin` must sign in, and one from another site's page is refused. First-account setup and the relay logs answer only a request addressed to a loopback name that does not come from another site's page.
