---
"tapflow": patch
"@tapflowio/ios-agent": patch
---

`npm install -g tapflow` works on Linux and Windows. npm refused it with `EBADPLATFORM`, because the iOS agent that comes with it was marked as macOS only. The GitHub Action failed the same way on a Linux or Windows runner. The iOS agent still runs only on a Mac.
