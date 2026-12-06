---
"@tapflowio/relay": patch
---

Warn when the data-directory `.env` exists but cannot be read because of file permissions, including guidance for the unprivileged `node` user in the Docker image (#1349).
