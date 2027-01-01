---
'@tapflowio/android-agent': patch
---

An Android app that closes ends its log stream at the next check, about a second later, with no warning in the agent's log. The agent took "no process" for a failed adb command, so the stream stayed for three checks and ended with `app log stream failed`.
