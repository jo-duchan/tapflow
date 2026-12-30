---
title: Network control
description: "Take the QA Session device offline and back online to check offline banners and retries; iOS needs a one-time network extension on the Mac that runs the device."
---
# Network control

You can take the device in a [QA Session](/testing/qa-session) offline and bring it back online from the browser, to check offline banners, retries and anything else that appears only with no connection. Only that device goes offline. Other devices on the same Mac, and the Mac's own network, keep working.

**If tapflow cannot block the device's new connections, it does not take the device offline at all.** An app told it is offline while its requests still go through would show an offline screen over working requests, and nothing checked in that state would tell you how the app behaves offline. So tapflow refuses, and the button's tooltip says why. What still goes through while a device is offline is listed [below](#what-is-cut-and-what-is-not).

## How to use {#how-to-use}

On iOS, this needs a network extension the operator installs once on the Mac ([Setup](#setup-operator)).

1. On iOS, open the app with **Launch app**. tapflow tells the app it is offline, and closes the app's open connections, only in an app it launched.
2. In a [QA Session](/testing/qa-session), press **Take device offline** in the toolbar.
3. Make the app send a new request to a server, for example by opening a screen or pulling to refresh, and check how it behaves offline.
4. Press **Bring device online** to restore the network.

When you finish, press **Bring device online**. On iOS, leaving the session also brings the device back online. On Android it does not: the emulator stays offline until it next starts in a session, a restart included, or until `tapflow flow run` resets it before a run.

To repeat the check automatically, turn the steps you took into a flow with [Flow Capture](/testing/flow-capture#switching-the-network), or write the [`setNetwork`](/automation/flows#going-offline) step yourself. An AI agent switches the network with the MCP server's [`set_network`](/ai-agents/mcp-server#tools-input) tool.

## What is cut, and what is not {#what-is-cut-and-what-is-not}

While the device is offline, the new connections it tries to open fail. On iOS, three kinds still go through: connections to the Mac's own loopback address ([Localhost is not cut](#localhost-is-not-cut)), DNS lookups over UDP (port 53), and the rare connection the Mac cannot tie to the simulator.

Connections that were already open when you pressed the button are handled differently on each platform.

- **iOS**: tapflow closes them only inside the app it launched. Other apps, such as the simulator's Safari, keep the connections they already have and can go on using them.
- **Android**: the emulator is switched to airplane mode, which cuts them for the whole device.

So check offline behaviour with a request made after you pressed the button. A short request that was already in flight can finish before it is cut, and on iOS a request from a WebView or another app is not cut at all, which makes it look as though the device is still online.

## Localhost is not cut {#localhost-is-not-cut}

<Badge type="info" text="iOS only" />

On iOS, an app in the simulator can still reach a dev server on the Mac's loopback address, such as Metro, while the device is offline. You can check offline behaviour with a debug build still attached.

## Platform support {#platform-support}

| | iOS | Android |
|---|---|---|
| How the device goes offline | The tapflow network extension on the Mac blocks the simulator's new connections | The emulator is switched to airplane mode |
| Setup | The operator installs the network extension once on the Mac ([below](#setup-operator)) | None |

## Limits {#limits}

::: warning A WebView is not told it is offline on iOS
On iOS, screens inside a WebView are not told the device is offline, so a banner in them that waits for that notice does not appear. Connections the WebView already had open are not cut either, because tapflow cuts open connections only inside the app it launched, and a WebView's network runs in separate processes. A new request can use one of them and succeed, even though a new connection fails.

To check a WebView screen, close the app, take the device offline, and then open the app with **Launch app**. The WebView then has no open connection to use, and its requests fail, except those to the Mac itself ([Localhost is not cut](#localhost-is-not-cut)).
:::

::: tip Error codes can differ from a real device
The error an app sees can differ from the one a real device in airplane mode gives. On an iOS simulator, `URLSession` has been seen to report `NSURLErrorNetworkConnectionLost` (`-1005`) rather than `NSURLErrorNotConnectedToInternet` (`-1009`), and a low-level socket `connect()` to fail with `EBADF`. These are examples, not a full list. If your app shows something different for a specific error code, check that behaviour in airplane mode on a real device as well.
:::

## Setup (operator) {#setup-operator}

### iOS needs the network extension {#ios-needs-the-network-extension}

On iOS, network control needs the tapflow network extension, installed once on the Mac that runs the simulators. It goes on the Mac, not in the simulator, because a simulator shares the Mac's network and has no radio of its own to switch off. The extension comes with tapflow. Installing and approving it, what it can see on the Mac, and how to remove it are in [iOS network extension](/operate/network-extension).

## Troubleshooting {#troubleshooting}

### When the button says why {#when-the-button-says-why}

When tapflow cannot change the device's network, the button's name changes, and hovering over the button shows the reason. A name that starts with **Retry:** means pressing again can help. A name that ends with **— unavailable** means pressing again gives the same answer.

| What the tooltip says | What to do |
|---|---|
| **Launch an app through tapflow so it is told too.** | Open the app with **Launch app**. The device's traffic is already cut, but the app is told it is offline only when tapflow launched it |
| **Restart the device so tapflow can set it up.** | [Restart the device](/testing/device-controls#restart). Network control was not set up when this device booted |
| **tapflow could not confirm the change — try again.** | Press the button again. This happens while a device is booting, or when the connection to it drops for a moment |
| **tapflow could not read the network state — try again.** | Press the button again. tapflow has not read this Android device's network state yet, which happens while it boots or when the connection to it drops |
| **The device did not change when tapflow asked — try again, or use another device.** | Press the button again. If it keeps happening, use another device |
| **tapflow cannot tell this app it is off the network.** | Pressing again gives the same answer. Try another app, and ask your operator to check the `Network hook` lines of `tapflow doctor ios` on the Mac |
| **This Mac is not set up to take devices off the network — see the network control guide.** | Ask your operator to install the network extension ([Setup](#setup-operator)) |
| **It went back on the network on its own.** | Check again from the start. See the notice below |

If the device does not answer within 8 seconds, the notice **The device did not answer. Its network state is unchanged as far as tapflow can tell.** appears. Press the button again.

If the notice **The device went back on the network before you took it off. Anything checked while it was offline needs checking again.** appears, the device came back online by itself while you were checking, so check again from the start. [A device that was offline came back on the network by itself](/operate/network-extension#network-stopped) covers the cause.

## Related {#related}

- [QA Session](/testing/qa-session#features): what you can do in a session
- [iOS network extension](/operate/network-extension): installing, approving, removing and troubleshooting the extension

<!-- Old ids of sections that moved to another page. Not shown; a visit to one of these ids is sent on to
     data-moved-to (theme/MovedAnchors.vue). docsMoves checks that every target exists. -->
<div class="moved-anchors" hidden>
<a id="what-you-are-trusting" data-moved-to="/operate/network-extension#what-you-are-trusting"></a>
</div>
