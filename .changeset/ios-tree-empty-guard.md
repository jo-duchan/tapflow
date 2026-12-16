---
"@tapflowio/ios-agent": patch
---

Hardens the iOS UI tree reader with defensive guards against invalid `debugDescription` response shapes not yet observed on Xcode 26.6 or 27.1 (#432). Those Xcode versions already return a bare `Query chain:` that the reader rejects for every tested non-running state (not installed, stopped, backgrounded, or launching before the app is found). The reader now also rejects responses showing positive evidence of an invalid tree — a root `Application` with `pid: 0`, an empty or `pid: 0` `Query chain:` `Output:`, a recognized `Find:` line naming a different bundle ID, a parsed `Window` with no positive size, or a tree with no parseable element frames — while warning and accepting unrecognized `debugDescription` sections (and falling back to the largest element frame when no `Window` node is present) so future Xcode format changes do not break tree reads.
