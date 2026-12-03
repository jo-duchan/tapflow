---
title: Audio
description: "Hear the device's sound in the browser during a QA Session, on iOS simulators and Android emulators. The Mac that runs the device stays silent (for Android, emulators over gRPC on macOS 14.2 or later)."
---

# Audio

You can hear the device's sound in your browser tab while you test in a [QA Session](/testing/qa-session), so you can check the app's sounds as well as its screen. App sound, web audio (such as a video playing in an in-app browser) and system sounds all come through.

## On by default {#on-by-default}

Audio is on by default on iOS and on Android emulators tapflow drives over gRPC. A real Android device, or an emulator without gRPC, has no sound in the browser ([how to tell which you have](/testing/device-controls#rotate-android)). The sound plays only in the browser tab of the person using the device.

<a id="volume"></a>

The dashboard has no volume or mute control. To silence it, mute the browser tab. On iOS, the sound in the browser follows the simulator's volume.

<a id="requirements"></a>

## Platform support {#platform-support}

| | iOS | Android |
|---|---|---|
| Supported | Yes | Emulators over gRPC |
| How the sound is captured | From the simulator's processes on the Mac (Core Audio process taps) | From the emulator's audio stream |
| The Mac's own speakers | Silent | Silent on macOS 14.2 or later, audible below that |

## The Mac stays quiet {#the-agent-mac-stays-quiet}

While audio is on, an iOS simulator is always silent on the Mac that runs it, and an Android emulator over gRPC is silent on macOS 14.2 or later. On earlier versions, and for an emulator without gRPC, the emulator also plays on the Mac's speakers, so lower the Mac's volume. A shared or unattended Mac then makes no noise. tapflow silences only the device's sound, and other apps on the Mac play as usual.

## Limits {#limits}

- When the network is busy, tapflow drops sound before picture on purpose, so the sound can break up while the screen keeps moving.
- [Recordings](/testing/screenshots-and-recordings#recordings) have no sound.

## Setup (operator) {#setup-operator}

Audio needs no setup beyond a one-time macOS permission. To turn it off for one tapflow agent, start that agent with `TAPFLOW_AUDIO=off`:

```bash
TAPFLOW_AUDIO=off tapflow agent start
```

This turns off audio on both platforms for that agent, and the video does not change. It also changes what the Mac plays: an iOS simulator is no longer silenced, so its sound plays on the Mac's speakers, and an Android emulator tapflow starts runs with no sound at all.

### Permission (one-time) {#permission-one-time}

macOS's audio recording permission is used for iOS audio, and for keeping the Mac silent on Android. The first time it is needed, macOS asks for it on the Mac that runs the devices, so the person at that Mac allows it, not the person using the dashboard.

`tapflow start` and `tapflow agent start` ask for it when they start, so you can allow it while you are at the Mac rather than miss it at the first boot. When run in a terminal, `tapflow setup ios` asks whether to request it, and then requests it.

## Troubleshooting {#troubleshooting}

**No sound in the browser**

- Check that the browser tab is not muted, and on iOS that the simulator's volume is up. On Android, a device that **Rotate** only switches between portrait and landscape has no sound in the browser.
- If it is still silent, ask your operator to check that `TAPFLOW_AUDIO` is not set to `off`, and that the audio recording permission was allowed on the Mac that runs the device. After allowing it, restart the tapflow agent with `tapflow agent start`.

**The Mac plays the emulator's sound (Android)**

- This is expected below macOS 14.2. Lower the Mac's volume.

## Related {#related}

- [QA Session](/testing/qa-session#features): what you can do in a session
- [Streaming Quality](/operate/streaming-quality): the stream profiles and how the video is tuned
