---
"@tapflowio/relay": patch
---

Build uploads from the dashboard now report live percentage and byte progress (plus a processing phase while the relay validates the archive) and include a `Cancel` action on the loading toast while bytes are transferring to abort in-flight uploads. On the relay, async static and upload file checks now verify `stats.isFile()` so directory requests return `404` (or fall back to `index.html` with `Cache-Control: no-cache`) instead of failing mid-stream with `EISDIR`.
