---
"@tapflowio/relay": patch
---

An unmatched `/api/` request now answers `404 {"error":"Not found"}` instead of `200` with the dashboard's `index.html`, so a script calling a misspelled or removed endpoint no longer reads the page as success.
