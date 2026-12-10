---
title: QA Session
description: "Use a simulator or emulator from your browser: pick a Mac and a device, launch the build, and leave or return to a session. Lists everything a session offers, with a link to each feature's page."
---

# QA Session

A QA Session lets you test a build on an iOS simulator or Android emulator from your browser. The device runs on a Mac your team set up for tapflow, and you see its screen and control it with your mouse and keyboard. A session starts when you click **Start QA** on a build in [App Center](/testing/app-center). You pick a Mac, then a device, and tapflow installs the build on that device.

## Start a session {#start-a-session}

### Pick a Mac {#select-mac}

**Select Mac** shows a card for each Mac that has devices for the build's platform. Each card shows the Mac's name, a status dot for its load, how many of its devices are not running (such as `2/4 slots`), and its CPU and RAM usage. When you can, pick a Mac with a green dot.

| Status dot | Meaning |
|---|---|
| Green | CPU and RAM under 70% |
| Yellow | CPU or RAM from 70% to 80% |
| Red | CPU or RAM over 80% |
| Grey | No recent usage report. When reports stopped, the card shows **Stale** |

A Mac whose CPU or RAM is over the limit, 80% unless your operator changed it, cannot be picked. Its card is disabled, and hovering over it shows **This Mac is currently overloaded. Try again later.** Pick another Mac or try again shortly. A card that shows **Starting a device** can still be picked, and so can a Mac over the limit on RAM alone while one of its devices is running.

If the device you pick has to start from off, it may wait for its turn, because a Mac starts one device at a time. The info card then shows **Another device is starting on this Mac. Yours starts next…**, or **This Mac is low on memory. Yours starts when it frees up…** when the Mac is critically short of memory. Your device waits at most 60 seconds and then starts anyway.

### Pick a device {#select-device}

Click a device under **Select device** to start the session. The label on each device tells you whether you can pick it.

- **Booted**: running and free.
- **Available**: shut down and free. Picking it starts it.
- **In use**: a teammate is using it, so you cannot pick it. A device used by an AI agent or a flow run reads **AI agent is driving it** or **Flow runner is driving it**.
- **Your session is waiting for you**: your own session on this device dropped. Pick it to carry on with the app as you left it.
- **Waiting for … to return**: a teammate's connection dropped and the device is waiting for them. The label shows about how many minutes are left. You can take it over after confirming, but their session ends and the app state they were testing is lost. If you take it over and your teammate returns within that time, they are told who is using the device.
- **Not enough memory to start**: the Mac's RAM is over the limit, so this device cannot start. A device tapflow already started can still be picked.

To find a device, type into **Search device…**. You can search by the name an Admin gave the device or by its original name. The OS version filter (default **Any version**) narrows the list. With **Any version**, devices are grouped under one heading per OS version, newest first, and devices with an unknown version are under **Other** at the bottom.

Each new session installs the build fresh, clearing the app's data. Other apps on the device keep theirs. To erase the whole device first, other apps included, turn on **Full reset** before you pick the device. **Full reset** applies to one session and turns itself off when you pick a device. It appears only when the Mac supports resetting.

A running device marked **Most services off** was started by an automated run with most background services turned off. It stays that way until it restarts. If you need those services, pick the device and restart it from the toolbar.

### Launch the app {#launch}

After the device starts, the build is installed automatically, and the info card to the right of the device shows progress such as **Starting device…** and **Installing app…**. When the install finishes, a play button (**Launch app**) appears in the toolbar. Click it to open the app. See [Device controls](/testing/device-controls#launch-the-app).

## Leave a session {#leave-a-session}

<a id="limits"></a>

The breadcrumb at the top reads `app name › build › Mac › device`. To leave, click an earlier part of it. Leaving the device screen shuts the device down, so a teammate can use it right away. It also discards the steps [Flow Capture](/testing/flow-capture) kept on that device, so export a flow before you leave.

Closing the browser tab or losing your connection does not shut the device down at once. See the next section.

## Return to a session {#return-to-a-session}

After you pick a device, the URL in the address bar points to your session. While the session lasts, reload or reopen that URL to return to the same device without picking it again. If the same build is still on the device, it is not reinstalled, so app state such as a login carries over. A connection that drops briefly and comes back works the same way.

If your connection drops or you close the tab, the device waits 5 minutes for you, then shuts down. Your operator can change the wait. Until then you can return in two ways:

- Open the same URL.
- Click **Resume** on the **Your session on … was interrupted** notice above App Center or the device list. This works from another browser too, if you are signed in to the same account. Click **End** instead to shut the device down now.

When you return through the URL, the dashboard tells you what it found:

| Situation | What you see |
|---|---|
| You reloaded while your connection was down. | A **Returning to your session on …** notice. The session continues once the earlier connection is cleared, within about 45 seconds. You can pick another device while you wait. |
| The session is still open in another of your tabs. | The same notice. The session continues here once that tab is closed. If it is still open after about 45 seconds, you are told so. |
| Your earlier session has ended: the device shut down, or it is no longer waiting for you. | A **Start … again?** dialog. Starting again installs the build from scratch. |
| A teammate started using the device. | A notice saying who is using it, and the device list. |
| An AI agent is using your device while it waits for you. | A notice saying so. You can continue your session when it is done, but your Flow Capture steps are cleared. |
| The Mac running your device is not connected. | **Waiting for the Mac running your device to come back.** If it does not return within about 45 seconds, you are told the device is not available any more. |

If the device was shut down outside tapflow, for example by quitting Simulator.app, tapflow starts it again when you return and reinstalls the build. If it was already started again outside tapflow, tapflow cannot tell, and the build is not reinstalled. Returning also does not reinstall an app you deleted on the device yourself. In both of these cases, restart the device from the toolbar to install the build fresh. A restart clears your [Flow Capture](/testing/flow-capture) steps, so export a flow first.

## Organize the device list {#organize-devices}

The device list updates on its own when your operator adds or deletes a device. A deleted device that someone is using disappears when that session ends. A change shows within about a minute. If the list does not change, ask your operator.

- **Favourites**: click the star on a device card to move the device into the **Favourites** group at the top. Each person has their own favourites.
- **Rename** (Admin): choose **Rename** from the card's **⋯** menu. Everyone's list shows the new name, with the original name in small type underneath. Save an empty name to go back to the original.
- **Hide** (Admin): choose **Hide** from the **⋯** menu to remove the device from everyone's list. To bring it back, turn on **Show hidden** and choose **Show** from the **⋯** menu.

Renaming and hiding change only the dashboard's list. The simulators and emulators on the Mac stay as they are, and AI agents and flow runs still use a hidden device under its original name.

## What you can do in a session {#features}

| Feature | What it does |
|---|---|
| [Touch and gestures](/testing/device-controls#touch-and-gestures) | Click to tap, drag to swipe. Hold Option (Alt) and drag to pinch. |
| [Typing](/testing/device-controls#typing) | Click the device screen once, then type. |
| [Launch the app](/testing/device-controls#launch-the-app) | Run the installed build with **Launch app**. |
| [Device buttons](/testing/device-controls#device-buttons) | On iOS, press **Home** in the toolbar or the side buttons on the device frame. On Android, press **Home**, **Back**, **Recent Apps**, **Volume Up**, **Volume Down** and **Power**. |
| [Software keyboard](/testing/device-controls#software-keyboard) | Show or hide the iOS on-screen keyboard. |
| [Rotate](/testing/device-controls#rotate) | Turn the device a quarter turn clockwise. A real Android device, or an emulator tapflow drives without gRPC, switches only between portrait and landscape. |
| [Fold and unfold](/testing/device-controls#fold) | Fold or unfold a foldable Android emulator with two postures, or an iPhone Duo (Xcode 27.1 or later, Apple silicon Mac). |
| [Restart the device](/testing/device-controls#restart) | Restart the device. The build under test is reinstalled, and other apps keep their data. |
| [Clipboard](/testing/device-controls#clipboard) | Copy and paste text between the device and your computer. On Android, emulators over gRPC only. Copying to your computer needs HTTPS or a loopback address such as `localhost`. |
| [Deep links](/testing/deep-links) | Open a specific screen of the app from a URL. |
| [Network control](/testing/network-control) | Take the device offline and bring it back. iOS needs a network extension the operator installs once. |
| [Audio](/testing/audio) | Hear the device in your browser. On Android, emulators over gRPC only. |
| [Screenshots](/testing/screenshots-and-recordings#screenshots) | Download the device screen as a PNG. |
| [Recordings](/testing/screenshots-and-recordings#recordings) | Record the device screen as a video and share it with the team. |
| [Comments](/testing/comments) | Leave notes and images on the build. |
| [Flow Capture](/testing/flow-capture) | Save the taps, swipes and typing you did in the session as a flow YAML. |
| [Keyboard shortcuts](#keyboard-shortcuts) | Run common actions with one key combination. |

The buttons sit in the toolbar to the left of the device, grouped by purpose. A button for a feature the Mac does not support is not shown.

## Info card {#info-card}

The info card to the right of the device shows the session's state.

- **Focus**: reads **On** and turns green while your keystrokes go to the device.
- **fps**: frames per second arriving, with **Active** or **Idle**. A low number is normal while the screen is still.
- **Steps**: **On** when your [Flow Capture](/testing/flow-capture) setting keeps your steps, **Off** when it does not. Change it in the **Flow Capture** card in **Settings → Default**.
- **Smooth** / **Standard**: the stream profile this browser gets. Click **Standard** for a dialog on what it takes to switch to Smooth. See [Stream quality](/operate/streaming-quality) for the profiles.

The panel on the right of the page has two tabs, [Comments](/testing/comments) (**Comments**) and [Recordings](/testing/screenshots-and-recordings#recordings) (**Recordings**).

## Keyboard shortcuts {#keyboard-shortcuts}

Common actions have shortcuts: <kbd>⌘</kbd> <kbd>K</kbd> opens the [deep link](/testing/deep-links) box, <kbd>⌘</kbd> <kbd>S</kbd> takes a [screenshot](/testing/screenshots-and-recordings#screenshots), and <kbd>⌘</kbd> <kbd>⇧</kbd> <kbd>Y</kbd> starts or stops a [recording](/testing/screenshots-and-recordings#recordings). They do not work while the cursor is in one of the dashboard's text fields, or while the **Capture flow** dialog is open. Every shortcut is in [Keyboard shortcuts](/reference/keyboard-shortcuts#qa-session).

Any other key goes to the device once you have clicked its screen.

## Troubleshooting {#troubleshooting}

When a session ends and cannot be returned to, the dashboard says why in a notice and returns to the Mac list. For a tab you closed or a connection that dropped for a while, see [Return to a session](#return-to-a-session).

| Notice | Cause and what to do |
|---|---|
| **`The agent disconnected — this session ended.`** | The Mac's connection dropped. Pick the Mac again to start a new session. |
| **This device is already open in another browser session.** | Another browser session holds the device: a teammate's, or your own. If it is your own earlier tab, see [Return to a session](#return-to-a-session). |
| **That Mac is too busy to start a session.** | The Mac's CPU or RAM is over the limit. Pick another Mac or wait a moment. |

If the stream stalls or lags, see [Stream & sessions troubleshooting](/troubleshooting/streaming).

## Related {#related}

- [App Center](/testing/app-center): picking a build and changing its review status
- [Device controls](/testing/device-controls): touch, buttons, rotation, the clipboard and the rest
- [Stream quality](/operate/streaming-quality): the stream profiles and how they differ
