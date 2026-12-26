---
title: Environment setup
description: "Check a Mac with tapflow doctor and install what is missing with tapflow setup: Xcode and a simulator runtime for iOS, a JDK, the Android SDK and AVDs for Android."
---

# Environment Setup

A Mac that runs devices for tapflow needs Xcode for iOS simulators and the Android SDK for Android emulators. `tapflow doctor` shows what is in place and what is missing, and `tapflow setup` installs most of what is missing. This page describes a Mac. On Linux or a Windows PC, `tapflow setup android` and `tapflow doctor android` work too ([Requirements → Linux](/operate/requirements#linux), [Requirements → Windows](/operate/requirements#windows)); setup writes the SDK settings to `~/.bashrc` or `~/.zshrc` on Linux and to your user environment on Windows.

## Check with tapflow doctor {#tapflow-doctor}

```sh
tapflow doctor
```

Without an argument it checks iOS on a Mac and Android on every machine, so on a Mac used only for iOS, the missing Android SDK fails the check. Pass a platform to check only that one.

```sh
tapflow doctor ios
tapflow doctor android
```

| Area | Checks |
|------|--------|
| Common | Node.js version, whether port 4000 is free |
| iOS | Xcode, `xcrun simctl`, an available simulator, the network filter (installed, and its version), the network hook and its symbols, Lean mode |
| Android | Android SDK, `adb`, `aapt` (build-tools), an AVD, Lean mode |

Each line is marked **✓** (ready), **⚠** (needs attention) or **✗** (failed). Only a **✗** makes the command exit with code `1`; warnings alone exit `0`.

- No simulator, or no AVD while the Android emulator is installed, is a warning, and doctor does not need a device to be running.
- Without Xcode, or with Xcode not selected as the developer directory, the iOS section checks only Xcode, the network filter and the network hook.
- The Android SDK counts as found only when it has `cmdline-tools/latest`, which `tapflow setup android` installs.
- The port check always looks at 4000, whatever port your configuration sets. If a relay is already running on 4000, that line fails and the command exits with `1`. Run doctor with the relay stopped.

For automation, `--json` prints the result as JSON and exits the same way.

```sh
tapflow doctor --json
```

## Install with tapflow setup {#tapflow-setup}

<VideoPlayer src="/media/tapflow-setup.mp4" />

```sh
tapflow setup ios
tapflow setup android
```

Without an argument, `tapflow setup` sets up iOS on a Mac, and Android only when `adb` is already installed. When `adb` is not installed and setup runs in a terminal, it asks **Also set up Android? (adb not found)**.

Run in a terminal, setup asks before most installs and then runs them. Both its input and its output must be the terminal: piped or redirected (`tapflow setup | tee log`, or in CI), it runs nothing and prints the command for each missing step instead, and exits with `1` if any step is left. An environment with nothing missing exits with `0`. At the end it prints **SETUP COMPLETE**, or **SETUP INCOMPLETE** with the steps that are left.

### iOS {#ios}

1. **Homebrew**, if it is missing.
2. **Xcode**: setup cannot install it. It opens the App Store; install Xcode there, or from [Apple's developer site](https://developer.apple.com/xcode/), then press Enter to continue.
3. **Xcode activation**: when needed, it asks before selecting Xcode as the developer directory, and asks once before accepting the license and running the first-launch setup. Both need an administrator password.
4. **Simulator runtime**: downloaded when there is no simulator yet.
5. **Audio permission**: asks for the permission simulator audio needs, ahead of time ([Audio](/testing/audio#permission-one-time)).
6. **Network extension**: installs the system extension iOS network control needs, which macOS asks you to approve. Outside a terminal it is not installed; run `tapflow migrate net-filter` later. See [iOS network extension](/operate/network-extension).

### Android {#android}

1. **Homebrew**, if it is missing.
2. **JDK**: installs Temurin with Homebrew if no JDK is found.
3. **Android SDK**: builds an SDK at `~/Library/Android/sdk` with the command-line tools, platform-tools, the emulator, build-tools and the android-35 system image, and accepts the SDK licenses. This step does not ask first. The Android Studio app is not needed.
4. **AVDs**: if there is no AVD at all, asks and then creates up to four, one per form factor: `tapflow-compact`, `tapflow-phone`, `tapflow-large` and `tapflow-tablet`. If any AVD already exists, it creates none.

setup also writes two settings to `~/.zshrc` or `~/.bashrc`, whichever your shell uses: it sets `ANDROID_HOME` to the SDK, and adds the SDK's `platform-tools` and `emulator` directories to `PATH`. With another shell, add them yourself. The terminal you ran setup in does not pick them up, so open a new one (or run `exec $SHELL`), then run `tapflow doctor` to check.

On Linux, `tapflow setup android` follows the same steps without Homebrew: it finds or unpacks a JDK, uses `ANDROID_HOME`, `ANDROID_SDK_ROOT` or `~/Android/Sdk` as the SDK directory, and checks KVM hardware acceleration at the end. Setup needs `unzip` to extract the command-line tools. It needs an x64 host: Google's Android SDK does not ship an emulator package for Linux arm64, so setup stops on arm64 unless the emulator is already installed, and the AVDs use an `x86_64` system image. When your shell is bash or zsh, setup asks before adding `ANDROID_HOME` and the SDK's tool folders to `~/.bashrc` or `~/.zshrc`; for another shell it prints the lines to add by hand.

On a Windows PC, `tapflow setup android` installs the SDK at `%LOCALAPPDATA%\Android\Sdk`, or at `ANDROID_HOME` or `ANDROID_SDK_ROOT` when one is set, writes the SDK settings to your user environment instead of a shell file, and checks hardware acceleration at the end. See [Requirements → Windows](/operate/requirements#windows).

## Devices start when a session opens {#booting-is-automatic}

setup prepares devices that can start; it does not start them. When a teammate opens a QA Session on a device, the agent starts it, so you do not need to start one yourself after setup.
