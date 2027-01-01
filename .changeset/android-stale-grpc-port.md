---
"@tapflowio/android-agent": patch
---

An Android emulator started again outside tapflow streams its own screen. The agent kept the gRPC port it had launched that emulator with, after a shutdown too, and used it for the next boot. If another emulator had taken the port since, the session showed that emulator's screen and sent it the touches. A boot that finds the emulator running now uses the port the emulator advertises.
