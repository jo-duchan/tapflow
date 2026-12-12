---
"@tapflowio/mcp-server": patch
---

`launch_app` waits up to 30 seconds for the app to launch, as `tapflow flow run` does, instead of 15. On iOS 27 the first launch after a boot alone can take about 12 seconds, and the shorter wait reported launches that went on to succeed as timed out.
