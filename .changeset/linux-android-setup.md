---
'tapflow': patch
'@tapflowio/android-agent': patch
---

`tapflow setup android` works on Linux (x64 only) like it does on Windows: it finds or installs a JDK, installs the Android SDK in `ANDROID_HOME`, `ANDROID_SDK_ROOT` or `~/Android/Sdk`, creates the AVDs, and reports whether KVM hardware acceleration is available. On arm64 it stops unless an emulator is already installed, since Google's Android SDK does not ship an emulator package for Linux arm64. Plain `tapflow setup` offers Android on Linux when `adb` is missing, and the Android agent's "not found" error suggests the Linux SDK path. Linux is community-supported; starting and streaming an Android emulator on Linux has not been verified yet.
