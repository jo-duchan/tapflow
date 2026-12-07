---
"@tapflowio/relay": patch
---

Return HTTP `400 {"error":"Invalid JSON"}` from `Router.handle` when `readJson` receives malformed or non-object JSON instead of throwing an unhandled `SyntaxError` or type error as `500` (#1362).
