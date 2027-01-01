---
"@tapflowio/android-agent": patch
---

`EmulatorLauncher.findSerial` now stops waiting as soon as the launched emulator exits or fails to spawn, and includes the last lines from its output log file instead of waiting the full 30 seconds. Output is redirected to a log file rather than piped so a running emulator outlives an agent restart, and `adb devices` is still checked before treating an exit as a failure.
