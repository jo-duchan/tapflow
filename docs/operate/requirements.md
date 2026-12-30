---
title: Requirements
description: "What the relay host, the machine that runs the devices and a teammate's browser need: Node.js 22.14, an Apple silicon Mac with Xcode for iOS, the Android SDK on a Mac, Linux or Windows PC for Android, and the macOS and Xcode versions tapflow is tested on."
---

# Requirements

tapflow has three parts, and they can run on separate machines or on one: the relay (the tapflow server that serves the dashboard), the tapflow agent on the machine that runs the devices (a Mac, or a Linux or Windows PC for Android only), and the browser a teammate opens the dashboard in.

## Relay {#relay-server}

- Node.js 22.14 or later. On Node.js 23, 23.6 or later.
- macOS, Linux or Windows, on x64 or arm64. Linux needs glibc 2.34 or later, such as Ubuntu 22.04 or Debian 12, or musl, such as Alpine. On another system, [the relay needs its database module installed separately](/troubleshooting/install-and-agents#database-module). The relay does not run devices, so it needs no Xcode, no emulator and no Apple silicon.
- To read an Android build's app name, version and package name when it is uploaded, the relay host needs `aapt` from the Android SDK build-tools. Without it, an `.apk` uploaded to a specific app is refused, and one uploaded without an app is filed under an unknown app.
- The relay checks that an uploaded iOS build has a slice built for the simulator, on any host, Linux and Docker included. It reads the platform each slice was built for from the app's executable, so a build for real devices is refused at upload. A build whose platform it cannot read, such as one with a deployment target below iOS 12, is not checked, and can upload and then fail when it is opened ([An iOS build uploads but does not open](/troubleshooting/builds#ios-build-does-not-open)).

## The machine that runs the devices {#agent}

The tapflow agent starts the simulators and emulators and streams them to the relay. Like the relay, it needs Node.js 22.14 or later (23.6 or later on Node.js 23), on any machine. A Mac can run iOS and Android together; a Linux or Windows PC runs Android only.

### iOS (Mac) {#ios}

- An Apple silicon Mac. The agent's iOS helper programs are built for arm64 only, so an Intel Mac cannot run iOS simulators with tapflow. Intel support is tracked in [#464](https://github.com/jo-duchan/tapflow/issues/464) and not scheduled.
- Xcode, with an iOS simulator runtime installed. Choose a runtime for iOS 17 or later: parts of tapflow that run inside the simulator, such as the one [network control](/testing/network-control) uses, are built for iOS 17 or later. The iOS versions your Xcode can run are in the **Simulator** column of Apple's [Xcode system requirements](https://developer.apple.com/xcode/system-requirements/). tapflow runs iPhone and iPad simulators, but is not tested on every iOS version.
- tapflow is tested on macOS 26 and 27 with Xcode 26 and 27. The agent does not check the version, but other versions are not tested, so when a new one comes out, stay on a tested version until tapflow supports it.

### Android (Mac) {#android}

- tapflow is tested on Apple silicon Macs. Android on an Intel Mac is not tested.
- The Android SDK, with `adb` and the `emulator` tool. tapflow looks for it in `ANDROID_HOME`, `ANDROID_SDK_ROOT`, `~/Library/Android/sdk` and on `PATH`.
- An Android Virtual Device (AVD). `tapflow setup android` creates AVDs from the android-35 `google_apis` image, `arm64-v8a` on Apple silicon. To test on another Android version, or on another phone, tablet or foldable, [create an AVD](/operate/agents#create-an-avd) from a `google_apis` image. tapflow is not tested on every Android version.

### Windows (Android only) {#windows}

If you use only Android emulators, the agent can also run on Windows. Windows is community-supported: the maintainers do not test on it.

- An x64 PC. The Android Emulator does not run on Windows on Arm, so `tapflow setup android` refuses to set up Android there.
- `tapflow setup android` installs a JDK, the Android SDK and the AVDs, and checks hardware acceleration. The AVDs use an `x86_64` system image.
- `tapflow doctor` looks for the SDK in `ANDROID_HOME`, `ANDROID_SDK_ROOT` and `%LOCALAPPDATA%\Android\Sdk`.
- The encoder a Mac uses for the Android stream does not run on Windows, so the agent streams through its fallback path there. Starting and streaming an emulator on Windows has not been verified.

### Linux (Android only) {#linux}

If you use only Android emulators, the agent can also run on Linux. Linux is community-supported: the maintainers do not test on it.

- An x64 PC. Google's Android SDK does not ship an emulator package for Linux arm64, so `tapflow setup android` stops on arm64 unless the emulator is already installed.
- `tapflow setup android` installs a JDK, the Android SDK and the AVDs, and checks KVM hardware acceleration. It needs `unzip` to extract the command-line tools. The AVDs use an `x86_64` system image.
- The SDK goes to `ANDROID_HOME`, `ANDROID_SDK_ROOT`, or `~/Android/Sdk` when neither is set. `tapflow doctor` looks in the same places.
- KVM is needed for useful emulator acceleration. Setup reports whether it is available and what to check when it is not.
- The encoder a Mac uses for the Android stream does not run on Linux, so the agent streams through its fallback path there. Starting and streaming an emulator on Linux has not been verified.

## Browser {#dashboard}

Teammates need a current version of any common browser. If you set up [Tailscale](/operate/external-access#tailscale-recommended) for access from outside the office, each teammate's computer also needs Tailscale.

On macOS, you can [paste text into an iOS simulator](/testing/device-controls#clipboard) from Firefox.
