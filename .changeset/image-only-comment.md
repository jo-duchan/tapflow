---
"@tapflowio/relay": patch
---

A comment can be an image with no text (#1306). `POST /api/v1/comments` takes a body, an image attachment, or both, and stores an empty `body` for an image alone; it still refuses a request with neither, including one whose only file is not a whole PNG, JPEG or WebP image, whatever type it claims (its structure is checked, not its pixels: an image's signature followed by bytes that do not keep the format's structure, or an image cut short, is refused); such a file is not kept with a comment that has text either. A refused comment no longer leaves its uploaded image on disk, and a request with two images keeps the first instead of leaving it there. The dashboard draws an image-only comment without an empty line above it, and says why when the relay refuses a comment, or is out of disk space, instead of asking to try again.
