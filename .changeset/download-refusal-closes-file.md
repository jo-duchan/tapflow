---
'@tapflowio/agent-core': patch
'@tapflowio/ios-agent': patch
'@tapflowio/android-agent': patch
---

**An install that stops because the build download failed cleans up after itself and says why.** On a busy Mac the agent could delete its temporary folder while the file in it was still being opened. The folder was then left on the Mac, and the install could fail with an `ENOTEMPTY` error instead of the reason, such as a build larger than the relay said.
