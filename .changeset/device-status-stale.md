---
"@tapflowio/agent-core": patch
"@tapflowio/android-agent": patch
"@tapflowio/ios-agent": patch
"@tapflowio/relay": patch
---

The relay takes a device's status from the agent's device list while it is not tracking that device itself, so a simulator or emulator started or quit outside tapflow is seen within about 30 s (#1410). The device list watcher sends a status change and resends the list every 5 minutes. An Android re-read reports an emulator adb did not place as `shutdown` only when no emulator process holds its AVD, and `unknown` otherwise; when the processes cannot be read, it decides by adb alone as before. The Android emulator probe recognises an emulator started as `emulator @Name`, which a Full reset used to read as stopped. The iOS capture helper exits when its simulator shuts down, where it used to send the last picture for good, and the agent then ends that simulator's stream, so the relay stops treating it as streaming.
