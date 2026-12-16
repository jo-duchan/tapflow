---
"@tapflowio/android-agent": patch
---

The Android agent refuses a package name that is not one before it reaches `adb shell`, where the device shell parsed it again: a name with `;` or `$(…)` in it, from clearing app data, or from an uploaded APK's manifest through its launch or install, ran commands on the device as `shell`.
