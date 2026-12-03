---
"@tapflowio/relay": patch
---

A comment can be an image with no text (#1306). `POST /api/v1/comments` takes a body, an image attachment, or both, and stores an empty `body` for an image alone; it still refuses a request with neither, including one whose only file is of a type it does not take, and no longer leaves that file's upload on disk when it refuses. The dashboard draws an image-only comment without an empty line above it, and says why when the relay refuses a comment instead of asking to try again.
