---
'@tapflowio/android-agent': minor
---

On Android Emulator 37.2.12 or later, emulator frames reach the encoder through a shared file instead of the agent's event loop, so one agent can stream several emulators at native size without slowing each of them. `TAPFLOW_ANDROID_MMAP=0` turns it off; older emulators keep the previous path.
