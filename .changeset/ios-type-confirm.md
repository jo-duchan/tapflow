---
"@tapflowio/ios-agent": patch
---

Typing on iOS checks that the text reached the field. On iOS 27 the first text typed into an app after it launched was dropped while the agent answered done: the app's main thread was busy bringing up its keyboard, and by the time it handled the paste, iOS refused it as too old. The agent now waits up to 4 s for a busy app before pasting, then reads the field. If the field does not show the text within 3 s, or the app never answers, typing fails with "could not confirm" instead of reporting success. A secure field cannot be read, so it is typed as before without the check.
