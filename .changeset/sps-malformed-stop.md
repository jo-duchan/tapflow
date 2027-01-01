---
'@tapflowio/relay': patch
'@tapflowio/agent-core': patch
---

The dashboard's H.264 parameter set parser stops at a malformed SPS instead of reading past its end, and the video decoder recovers from a parameter set the browser rejects, whether setup throws or the decoder reports the error later. The agent-core copy of the parser gets the same change.
