---
title: For teammates
description: For a teammate who received a tapflow invite link. Accept it in the browser, pick a build in App Center and drive the device in a QA Session. Also covers what each role may do and your settings (profile, password and more).
---

# For teammates

If someone on your team sent you a tapflow invite link, follow this page. The app runs on iOS simulators and Android emulators, which are virtual iPhones and Android phones on a Mac the operator set up. You see and drive their screens in your browser, so you install none of them. By the end you will have picked a build in App Center and tapped its screen yourself.

::: info Before you begin
- **A current browser**: a current version of a common browser. To show an Android emulator, the browser must support WebGL2, as current versions of common browsers do.
- **An invite link**: an Admin on your team creates it in the dashboard and sends it to you. It is valid for 7 days from when it was created.
- **The Tailscale app** (only if the operator uses Tailscale): install Tailscale on your computer and join the operator's Tailscale network (tailnet), or the dashboard will not open. See [Tailscale](/operate/external-access#tailscale-recommended).
:::

<a id="_6-share-access-with-your-team"></a>

## 1. Accept the invite {#accept-the-invite}

1. Open the invite link in your browser. The **Set up your account** page shows the role the inviting Admin chose after **You're joining as**.
2. **Nickname** and **Avatar** are optional. Your nickname is the name shown on your comments; an avatar is a PNG or JPEG image of 2 MB or less.
3. Enter **Password** (at least 8 characters) and **Confirm password**, then click **Create account**. You are signed in and App Center opens.

If the invite page does not load, check your case in the [address table](#bookmark-the-address) below, or ask the operator.

If the link shows **Invitation expired**, it has expired, has already been used, or was not copied whole. Ask an Admin for a new one. If your email already has an account, clicking **Create account** says so and offers **Go to sign in**. See [Sign-in & accounts](/troubleshooting/accounts).

## 2. Save the dashboard address {#bookmark-the-address}

The dashboard address is the part of the invite link before `/invite`. If the link is `http://192.168.0.10:4000/invite?token=…`, the address is `http://192.168.0.10:4000`. Bookmark it; next time, open it, enter **Email** and **Password**, and click **Sign in**. A sign-in lasts 7 days.

What the address looks like depends on how the operator set tapflow up.

| Operator's setup | Address you open |
|---|---|
| Same office network | The office-network address of the computer tapflow runs on, e.g. `http://192.168.0.10:4000` |
| Tailscale | An address on the operator's Tailscale network. Tailscale must be running on your computer too |
| VPS + rathole | A public address, e.g. `https://your-vps.com` |

An address with `localhost` in it opens only on the computer tapflow runs on. If that is what you received, ask the operator for a link with an address you can reach.

## 3. Test a build {#test-a-build}

1. In App Center, pick the app in the **Apps** list on the left. The first app in the list is selected when the page opens, so check it when there are several.
2. Find the build to test. The **Search version or label…** box and the status filter narrow the list.
3. Click **Start QA** on the build's row. The button is off for a build whose review status is **Done**.
4. Pick a Mac on the **Select Mac** page, then click a device on the **Select device** page.
5. Once the device is up and the build has installed, click the **Launch app** button (a play icon) in the toolbar to open the app.

If a device shows **In use**, or says that an AI agent or a flow run is driving it, pick another device. If it shows **Waiting for** and a teammate's name, its session is waiting for that teammate to return. You can take it over after confirming in a dialog, but their session ends. See [Pick a device](/testing/qa-session#select-device).

A click on the device screen is a tap, and a drag is a swipe. To type, click the device screen once and then type. See [Device controls](/testing/device-controls) for the rest.

## 4. Leave what you found {#leave-feedback}

Write what you found as a [comment](/testing/comments) on the build; everyone who opens the same build sees it. A comment can carry an image, and you can also keep the screen as a [screenshot or recording](/testing/screenshots-and-recordings).

## What each role can do {#roles}

When you join through an invitation, you get the role the inviting Admin chose. Only an Admin can change it.

| Role | What it can do |
|---|---|
| Viewer | Views builds, tests them in a QA Session, and leaves comments and recordings. Apart from comments and recordings it is read-only: no uploading builds, changing review status or managing apps. |
| QA, Developer | Everything a Viewer does, plus uploading builds, changing review status, scheduling build deletion, adding, editing and deleting apps, recording flow runs, managing webhooks, and creating their own API-type tokens (`view, builds:write`) in **Settings**. The two roles have the same permissions. |
| Admin | Everything. Inviting members, changing their roles, removing them, resetting passwords, workspace settings, renaming and hiding devices, and Agent-type tokens (`agent`) are Admin-only. |

When a Viewer clicks **Upload build** or **Add App**, a notice says QA or Developer access is needed. For roles and member management in full, see [Team, roles & tokens](/operate/team-and-roles).

<a id="default"></a>

## Your settings {#profile}

Click your name at the bottom of the sidebar. The menu has **Settings** and **Log out**. **Settings** opens **Settings → Default**, where you change your profile, Flow Capture and password.

- **Profile**: change **Nickname** and **Avatar**, then click **Save changes**.
- **Flow Capture**: turn **Capture my steps** on or off. While it is on, you can [save what you did in a QA Session as a flow](/testing/flow-capture). The change applies at once.
- **Password**: enter **Current password**, **New password** and **Confirm new password**, then click **Change password**.

If you forget your password, ask an Admin. The Admin clicks **Reset pwd** in **Settings → Team** and sends you the reset link it shows. When tapflow can send email (SMTP is set up), the link also arrives by email. The link works once, for 2 hours. After the reset you are signed out everywhere, so sign in again with the new password. Any tokens you created also stop working, so a script or tool that used one needs a new token.

## Next steps {#next-steps}

- [Manual QA](/testing): pick a build, test it on a device and share what you find.
- [QA Session](/testing/qa-session): starting, leaving and returning to a session, and the info card.
- [App Center](/testing/app-center): finding and uploading builds, and review status.
- [AI Agent QA](/ai-agents): if someone sent you a link to watch an AI agent test on a device, this explains what it is.
- [Flow Capture](/testing/flow-capture): save what you tested in a QA Session as a flow, and what the replay checks.
- [Sign-in & accounts](/troubleshooting/accounts): what to do when an invite or password-reset link has expired.
- [Ask an AI about tapflow](/get-started/ask-ai): get answers from your own AI tool instead of searching the docs.
