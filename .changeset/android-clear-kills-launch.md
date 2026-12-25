---
'@tapflowio/android-agent': patch
---

Clearing an open app's data no longer makes Android 14 kill the app's next launch: the agent closes the app and waits until its screens are gone before `pm clear`.
