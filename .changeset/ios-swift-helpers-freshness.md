---
"@tapflowio/ios-agent": patch
---

The four committed macOS Swift helpers are built by `build-swift-helpers.sh` and recorded in `swift-helpers-shipped.json`, and a test fails when a source moves without its binary. In a checkout the screen capture helper is rebuilt into a gitignored directory when its source differs from the shipped binary, decided by content rather than mtime, and `bin/` is never rewritten at run time (#1444).

<!-- changelog: internal — contributor build and guard; an installed package has no Swift source and runs the shipped binaries as before, and the rebuilt screencapture-helper differs from the last one only in path-derived bytes -->
