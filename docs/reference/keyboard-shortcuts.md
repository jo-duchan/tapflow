---
title: Keyboard shortcuts
description: "Every keyboard shortcut in the tapflow dashboard: QA Session actions (deep link, screenshot, recording, rotate, Home, software keyboard, pinch, clipboard), typing on the device, the sidebar, and the Mac Resources charts."
---

# Keyboard shortcuts

The dashboard's shortcuts, by where they work. <kbd>⌘</kbd> is Command, <kbd>⇧</kbd> Shift and <kbd>⌥</kbd> Option. <kbd>Ctrl</kbd> can replace <kbd>⌘</kbd> only for the clipboard and the sidebar.

## QA Session {#qa-session}

These do not work while the cursor is in one of the dashboard's text fields, or while the **Capture flow** dialog is open.

| Shortcut | Action | Platform |
|---|---|---|
| <kbd>⌘</kbd> <kbd>K</kbd> | Open the [deep link](/testing/deep-links) box | iOS, Android |
| <kbd>⌘</kbd> <kbd>S</kbd> | Take a [screenshot](/testing/screenshots-and-recordings#screenshots) | iOS, Android |
| <kbd>⌘</kbd> <kbd>⇧</kbd> <kbd>Y</kbd> | Start or stop a [recording](/testing/screenshots-and-recordings#recordings) | iOS, Android |
| <kbd>⌘</kbd> <kbd>⇧</kbd> <kbd>O</kbd> | [Rotate](/testing/device-controls#rotate) | iOS, Android |
| <kbd>⌘</kbd> <kbd>⇧</kbd> <kbd>U</kbd> | Press the [Home button](/testing/device-controls#device-buttons) | iOS |
| <kbd>⌘</kbd> <kbd>⇧</kbd> <kbd>K</kbd> | Show or hide the [software keyboard](/testing/device-controls#software-keyboard) | iOS |
| <kbd>⌥</kbd> + drag | [Pinch](/testing/device-controls#touch-and-gestures) | iOS, Android |
| <kbd>⌘</kbd>/<kbd>Ctrl</kbd> <kbd>C</kbd>·<kbd>X</kbd>·<kbd>V</kbd> | [Clipboard](/testing/device-controls#clipboard): <kbd>C</kbd> and <kbd>X</kbd> copy or cut text selected on the device to your computer; <kbd>V</kbd> pastes your computer's clipboard on the device. Only while the device screen has focus ([Typing on the device](#typing-on-the-device)). Copying from the device to your computer also needs HTTPS or `localhost` ([Clipboard](/testing/device-controls#clipboard)). | iOS, Android emulators over gRPC |

## Typing on the device {#typing-on-the-device}

Click the device's screen to give it focus. While it has focus, every key that is not one of the shortcuts above goes to the device, with <kbd>⇧</kbd>, <kbd>Ctrl</kbd> and <kbd>⌘</kbd> held as modifiers, and the **Focus** indicator in the info card turns green. Clicking anywhere outside the device removes the focus.

## Dashboard {#dashboard}

| Shortcut | Action |
|---|---|
| <kbd>⌘</kbd>/<kbd>Ctrl</kbd> <kbd>B</kbd> | Show or hide the sidebar. Works in text fields too. While the device screen has focus, the device gets the key as well. |

## Mac Resources charts {#mac-resources-charts}

These keys work while a chart on the [Mac Resources](/operate/scaling#mac-resources) page has focus. <kbd>Esc</kbd> works without it too.

| Key | Action |
|---|---|
| <kbd>←</kbd> <kbd>→</kbd> (or <kbd>↓</kbd> <kbd>↑</kbd>) | Move to the previous or next reading |
| <kbd>Home</kbd> / <kbd>End</kbd> | Jump to the oldest or the latest reading |
| <kbd>Esc</kbd> | Hide the reading |

## Related {#related}

- [Device controls](/testing/device-controls): touch, gestures, device buttons and the clipboard in detail
- [QA Session](/testing/qa-session): what you can do in a session
