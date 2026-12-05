---
title: Android emulator
description: "An emulator stream that does not start or stops, colors that look less saturated than in the emulator window, and an emulator that slows down when nobody is at the Mac."
---

# Android emulator

Fixes for an Android emulator whose stream does not start or stops, whose colors look different from the emulator window, or that slows down when nobody is at the Mac.

## The stream does not start or stops {#stream-does-not-start-or-encoder-crashes}

If the emulator boots but its screen never appears in the browser, check the system image of the AVD (Android Virtual Device). tapflow works with AVDs on a Google APIs image without the Play Store (`google_apis`), which is what `tapflow setup android` creates. On an image with the Play Store (`google_apis_playstore`), the emulator can crash. If your AVD uses one, create an AVD on the `google_apis` image:

```sh
sdkmanager "system-images;android-35;google_apis;arm64-v8a"
avdmanager create avd -n Pixel_8 -k "system-images;android-35;google_apis;arm64-v8a"
```

On an Intel Mac, use `x86_64` in place of `arm64-v8a`. tapflow is not tested with Android on an Intel Mac.

If a running stream closes or ends with an error, the agent restarts it by itself. A stream whose connection stays open but sends no frames is not restarted. When a restart fails, the device shows **Boot failed:** followed by one of these:

- `adb no longer lists the emulator`: adb no longer finds the emulator, usually because it stopped. Open the device again to boot it.
- `scrcpy failed to restart`: open the device again. If it keeps happening, restart the agent.

## Colors look less saturated than in the emulator window {#colors-look-different-from-the-emulator-less-saturated}

Colors in tapflow can look slightly less saturated than in the Android emulator's own window. This is expected and does not mean the stream is damaged. In the measurement below, tapflow was the closer of the two to the design source.

::: details Measured example
A flat orange swatch, measured with a color picker:

| Source (Figma) | tapflow | Emulator window |
|----------------|---------|----------|
| `#FF8000` (G=128) | `#FF7700` (G=119) | `#FF6C00` (G=108) |

Black, white and pure red, green and blue matched in all three. Only the orange's green value differed.
:::

## The emulator slows down when nobody is at the Mac {#emulator-is-slow-when-the-mac-is-unattended}

Unless `TAPFLOW_ALLOW_DISPLAY_SLEEP` is set, the agent keeps the Mac awake and its display on ([The display went to sleep](/troubleshooting/streaming#display-sleep)). If the emulator is still slow when nobody is at the Mac, check the following:

| Check | Why |
|-------|-----|
| **The power adapter is connected** | On battery, macOS can lower CPU performance, and keeping the Mac awake does not change that. |
| **The laptop lid is open** | Closing the lid usually puts a laptop to sleep, and the agent cannot prevent it. |
