---
"@tapflowio/relay": patch
---

The relay's static and upload paths no longer ask the filesystem synchronously. Serving an asset used `fs.existsSync` — once for the file, and twice more when the precompressed siblings were probed — so every request held the event loop still for the length of those calls while other requests waited. The same answers now come from an asynchronous stat.
