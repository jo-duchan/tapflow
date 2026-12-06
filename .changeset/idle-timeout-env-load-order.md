---
"@tapflowio/relay": patch
---

Honour `IDLE_TIMEOUT_MS` set in the data directory's `.env`. The relay read it when `SessionManager` was imported, before `.env` was loaded, so only a value exported in the shell took effect (#1348).
