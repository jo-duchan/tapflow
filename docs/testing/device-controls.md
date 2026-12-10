---
title: Device controls
description: "Driving the device in a QA Session with mouse and keyboard: touch and gestures, typing, launching the app, device buttons, the software keyboard, rotation, folding, restarting, and the clipboard."
---

# Device controls

You drive the device in a [QA Session](/testing/qa-session) with your mouse and keyboard. The buttons are in the toolbar to the left of the device, and hovering over one shows its name and, if it has one, its shortcut.

## Touch and gestures {#touch-and-gestures}

- **Tap**: click the device screen.
- **Swipe**: click and drag.
- **Pinch**: hold Option (Alt) and drag. Pressing the key shows where the two fingers are, and dragging moves them apart or together. The pinch ends when you release the key or the mouse button.

## Typing {#typing}

Click the device screen once to send your keystrokes to the device. **Focus** on the info card then reads **On** and turns green. Click anywhere outside the device, the toolbar included, to stop sending keystrokes.

## Launch the app {#launch-the-app}

Once the device is up, the build is installed on it automatically. When the install finishes, a **Launch app** button with a play icon appears at the top of the toolbar. Press it to open the app, and press it again to reopen the app after it closes.

## Device buttons {#device-buttons}

| Platform | Buttons |
|---|---|
| iOS | **Home** in the toolbar (<kbd>⌘</kbd> <kbd>⇧</kbd> <kbd>U</kbd>), and the side buttons drawn on the device frame |
| Android | **Home**, **Back**, **Recent Apps**, **Volume Up**, **Volume Down** and **Power** in the toolbar |

On iOS, click a side button drawn on the device frame (power, volume and so on) to press it. Holding the mouse button down holds the side button down.

## Software keyboard {#software-keyboard}

<Badge type="info" text="iOS only" />

The keyboard button in the toolbar (**Software keyboard**, <kbd>⌘</kbd> <kbd>⇧</kbd> <kbd>K</kbd>) shows or hides the iOS simulator's on-screen keyboard, so you can check a layout the keyboard covers. iOS hides the on-screen keyboard whenever a hardware key is pressed, so a key you type, or **Home**, can close it. If the device does not answer within 8 seconds, **The device did not answer. The software keyboard is where it was, as far as tapflow can tell.** appears.

## Rotate {#rotate}

**Rotate** (<kbd>⌘</kbd> <kbd>⇧</kbd> <kbd>O</kbd>) turns the device. Holding the shortcut down turns it only once. How the device turns depends on the platform and, on Android, on the kind of device.

### Rotate on iOS {#rotate-ios}

<Badge type="info" text="iOS only" />

<a id="rotate-iphone-duo"></a>

Each press of **Rotate** turns an iOS simulator, the iPhone Duo included, a quarter turn clockwise. Four presses bring it back to where it started, so you can check both the left and the right landscape. The frame turns first and the screen follows. As on a phone, an app that supports the new orientation turns its screen to match, and one that does not stays on its side.

The orientation belongs to the device, and everyone looking at it sees the same one. tapflow does not change it when a session starts or ends, so after a page reload, or when a teammate takes the device over, it is turned as it was left. The exception is the device reset before a flow is replayed, by [Flow Capture](/testing/flow-capture) or `tapflow flow run`, which stands the device upright first.

If someone turns the simulator in Xcode's DeviceHub or in Simulator.app, tapflow picks up the new orientation when a session starts or when you next press **Rotate**, and turns it from there. An iPhone Duo shows the change within about 6 seconds.

### Rotate on Android {#rotate-android}

<Badge type="info" text="Android only" />

Press **Rotate** a few times to see which kind of Android device you have. Some turn a quarter turn at a time, as on iOS. Others switch only between portrait and landscape: these are real devices, and emulators tapflow drives without gRPC (the emulator's control connection). Your operator can tell you which kind a device is.

**Emulators over gRPC.** Each press turns the emulator a quarter turn clockwise, frame first, and apps respond as on iOS. tapflow does not change the orientation when a session starts or ends, except when tapflow starts the emulator itself and in the device reset before a flow is replayed. Both stand the emulator upright first. The dashboard's screenshots and recordings show the emulator turned as it is on the page.

**Real devices and emulators without gRPC.** Each press switches between portrait and landscape. The device is stood upright when a session starts, and one you leave in landscape is turned back to portrait when you leave the session.

The first time tapflow sees an Android Virtual Device (AVD), it turns off that AVD's rotation lock once. A lock you set after that is left alone.

## Fold and unfold {#fold}

A foldable Android emulator with two postures, and the iPhone Duo simulator, have a fold button in the toolbar. Each press switches between **Folded** and **Unfolded**, and hovering over the button shows what it will do, such as **Unfold: Folded to Unfolded**. While the device changes, the button shows a spinner. A foldable Android emulator starts each session unfolded.

### Fold an iPhone Duo {#fold-iphone-duo}

<Badge type="info" text="iOS only" />

An iPhone Duo takes 4 to 6 seconds to fold or unfold. Meanwhile the device screen shows **Folding...** or **Unfolding...**, and the new screen fades in once it lights up. Unfolding opens the device all the way (180°).

A fold made in Xcode's DeviceHub shows in tapflow too, usually 4 to 6 seconds later, and up to about 10 seconds later if the device had been left alone for more than 30 seconds.

The iPhone Duo simulator comes with Xcode 27.1 or later, and needs a Mac with Apple silicon that can run tapflow's input helper inside the simulator. Otherwise the iPhone Duo is left out of the device list, or picking it fails with an error.

## Restart the device {#restart}

**Restart the device** opens a confirmation (**Restart this device?**). A restart does the following, so export a flow from [Flow Capture](/testing/flow-capture) first if you need one:

- Anything open on the device closes, and whatever you had set up on screen is gone.
- The build under test is installed again once the device is back, which clears that app's data.
- Other apps and their data stay.
- The steps Flow Capture kept on this device are cleared.
- A device you took offline with [network control](/testing/network-control) comes back online.

Press **Restart**, and the device shuts down and boots again.

To erase all of the device's data, turn on **Full reset** before you pick the device (see [QA Session](/testing/qa-session#select-device)).

## Clipboard {#clipboard}

The clipboard works between your computer and the device while **Focus** reads **On**.

- **Device to your computer**: select text on the device and press <kbd>⌘</kbd> <kbd>C</kbd> (or <kbd>Ctrl</kbd> <kbd>C</kbd>) to copy it to your computer's clipboard. <kbd>X</kbd> instead of <kbd>C</kbd> cuts it.
- **Your computer to the device**: press <kbd>⌘</kbd> <kbd>V</kbd> (or <kbd>Ctrl</kbd> <kbd>V</kbd>) in a field on the device to paste text you copied on your computer.

On Android this works only on an emulator tapflow drives over gRPC. On a real device, or an emulator without gRPC, copy and paste happen on the device only, and **Clipboard needs the emulator gRPC backend — this device pastes on-device only** appears.

If the dashboard is open over plain HTTP at an address other than a loopback address such as `localhost`, text copied on the device stays on the device, and **Copied on the device. Serving the dashboard over HTTPS also brings it to your clipboard.** appears. Browsers allow a page to write to your clipboard only over a secure connection: HTTPS, or a loopback address such as `localhost` or `127.0.0.1`. Ask your operator to set up HTTPS.

## Platform support {#platform-support}

| Feature | iOS | Android |
|---|---|---|
| Tap, swipe, pinch, typing | Yes | Yes |
| Device buttons | Home, side buttons on the device frame | Home, Back, Recent Apps, Volume Up, Volume Down, Power |
| Software keyboard button | Yes | No |
| Rotate | A quarter turn clockwise, all four ways | Emulators over gRPC: a quarter turn clockwise. Real devices and emulators without gRPC: portrait and landscape |
| Fold and unfold | iPhone Duo (Xcode 27.1 or later, Apple silicon Mac) | Foldable emulators with two postures |
| Restart | Yes | Yes |
| Clipboard with your computer | Yes | Emulators over gRPC |

## Limits {#limits}

- Shortcuts use <kbd>⌘</kbd> (Command). Only the clipboard also accepts <kbd>Ctrl</kbd>.
- Shortcuts do not work while the cursor is in one of the dashboard's text fields, or while the **Capture flow** dialog is open.
- If text is selected in the dashboard, <kbd>⌘</kbd> <kbd>C</kbd> is the browser's own copy, not the device's.
- Text pasted into the device is limited to 1 MB. Anything larger shows **That text is too large to send to the device**.

## Troubleshooting {#troubleshooting}

- **Keys do not reach the device.** Click the device screen once and check that **Focus** reads **On**.
- **Text copied on the device is not on your clipboard.** If the dashboard is open over `http://` at an address other than a loopback address such as `localhost`, the copy stays on the device, as described under [Clipboard](#clipboard). On Android, check that the device is an emulator over gRPC. If **The device did not copy anything — is something selected?** appears, check that text is selected on the device.
- **The device is taking too long — try again** appears after a copy or paste. The device did not answer within 5 seconds. Try again.
- **The device was not restarted.** appears, followed by the reason. Press **Restart** again.
- **The device has not answered the restart yet.** appears. tapflow finishes the restart if the device answers later. If nothing changes, press **Restart** again.
- **The iPhone Duo is not in the device list.** Ask your operator to check that the Mac has Xcode 27.1 or later, and to look in the agent log for a `not offering` line, which gives the reason.
- **Picking an iPhone Duo fails with `cannot be used on this Mac`.** tapflow's input helper could not be used on this Mac: the simulator refused it, or it was not ready within 60 seconds. Pass the reason after the message on to your operator.
- **The stream lags, or inputs arrive late.** See [Stream & sessions](/troubleshooting/streaming#stream-lag).

## Related {#related}

- [QA Session](/testing/qa-session): starting a session, the feature list, and keyboard shortcuts
- [Deep links](/testing/deep-links): opening a specific screen of the app from a URL
- [HTTPS (secure context)](/reference/configuration#https-secure-context): the HTTPS setup the clipboard needs
