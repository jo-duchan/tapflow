---
title: Deep links
description: "Open a specific screen of the app on the QA Session device from a URL, through the toolbar button or ⌘K."
---

# Deep links

A deep link is a URL that opens a specific screen of an app, such as `myapp://settings`. Enter one in a QA Session and you land on the screen you want to check instead of tapping your way there from the first screen.

<!-- Video slot: once the clip is in docs/public/media/, replace this comment with <VideoPlayer src="/media/FILE.mp4" poster="/media/FILE.png" />. -->

## How to use {#how-to-use}

Before you start, the app that handles the URL must be installed on the device and set up to handle that URL. A custom scheme such as `myapp://` must be registered by the app. On iOS an `https` link opens the app only if it is set up as a universal link. On Android an app with an intent filter for the link can receive it, and an App Link that Android has verified opens the app without asking which app to use. tapflow checks neither the install nor the setup. [Launch the app](/testing/device-controls#launch-the-app) once to make sure the install has finished.

1. Press the link icon in the toolbar (**Deeplink**), or press <kbd>⌘</kbd> <kbd>K</kbd>.
2. Type the URL into the box (**Deeplink URL**). The box is empty each time it opens.
3. Press <kbd>Enter</kbd> or **Open**.

**Deeplink opened** appears when the device accepts the URL. tapflow does not check which screen opened, so check the device screen yourself. Which screen opens is up to the app that handles the URL, and on Android the notice can appear even when no app handles it. If the device could not open the URL, the notice shows the error message it sent back.

## Platform support {#platform-support}

| | iOS | Android |
|---|---|---|
| Supported | Yes | Yes |

On both platforms the device picks the app that handles the URL, as it would for a link tapped on a phone.

## Limits {#limits}

- <kbd>⌘</kbd> <kbd>K</kbd> does not work while the cursor is in one of the dashboard's text fields, or while the **Capture flow** dialog is open.

## Troubleshooting {#troubleshooting}

- **Deeplink opened appeared, but the screen you wanted did not open.** The app reads the URL, so check with its developers that it handles that path. On Android, **Deeplink opened** appears even when no app handles the URL, so also check that the app is installed and set up to handle that URL.
- **A `no booted device` or `No booted device` error appears.** If the device is still booting, try again once the progress message on the info card is gone. If the session has dropped, see [Return to a session](/testing/qa-session#return-to-a-session).
- **The session keeps dropping.** See [Stream & sessions](/troubleshooting/streaming).

## Related {#related}

- [QA Session](/testing/qa-session): everything a session offers, and keyboard shortcuts
- [Device controls](/testing/device-controls): launching the app and device buttons
