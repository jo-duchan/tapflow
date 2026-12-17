---
'@tapflowio/mcp-server': patch
---

`launch_app` waits for the app's screen before it answers, so a tap right after it works. It used to answer once the launch was accepted; on an iOS 27 simulator the screen could only be read about 8 seconds later, past a tap's 5-second wait, and the first tap failed as "not readable yet". It now waits up to 20 seconds after the launch for the screen to be readable and hold still, as a flow's `launchApp` step does, and answers as before if it never is.
