---
title: Quick Start
description: The operator's tutorial. Install tapflow on one Mac, create the admin account, upload the build you already have and tap its screen for the first time. Ends with inviting a teammate and sending them the dashboard address.
---

<a id="first-time-setup"></a>

# Quick Start

Install tapflow on one Mac and test your app in the browser. In the last step, you can invite teammates to test the same build.

If someone on your team has already sent you an invite link, go to [For teammates](/get-started/teammates) instead.

::: info Before you begin
- **An Apple silicon (M-series) Mac** — required for iOS. An Intel Mac cannot run iOS simulators with tapflow. Android emulators also run on an Intel Mac, but tapflow is not tested there.
- **A macOS version tapflow is tested on** — tapflow does not check the version, but only the macOS and Xcode versions in [Requirements](/operate/requirements) are tested.
- **[Node.js](https://nodejs.org/) 22.14 or later** — install it before you install tapflow.
- **An Apple account (iOS only)** — needed to download Xcode from the App Store or from Apple's developer site. If Xcode isn't installed, `tapflow setup` offers to open the App Store in step 2.
- **Your Mac's administrator password** — `tapflow setup` asks for it when it installs Homebrew and the JDK, and while it finishes setting up Xcode.
- **An app build to test** — a simulator `.app.zip`, `.tar.gz` or `.tgz` for iOS, or an `.apk` for Android. Device `.ipa` files cannot be uploaded. An APK with native code needs `arm64-v8a` among its ABIs to install on an emulator on an Apple silicon Mac ([details](/troubleshooting/builds#install-failed-no-matching-abis-—-apk-not-compatible-with-apple-silicon-emulator)). If you don't have a build yet, ask your app's developers for a simulator or emulator build.
:::

## 1. Install tapflow {#_1-install-tapflow}

::: code-group

```sh [npm]
npm install -g tapflow
```

```sh [yarn]
yarn global add tapflow
```

```sh [pnpm]
pnpm add -g tapflow
```

:::

::: warning npm 12 or later, pnpm 10 or later
These versions block install scripts that tapflow needs, and the relay does not start without them. Install with [the command that allows them](/troubleshooting/install-and-agents#install-scripts-blocked) instead. `npm --version` or `pnpm --version` prints yours.
:::

## 2. Set up the environment {#_2-set-up-the-environment}

On the Mac that will run your simulators and emulators, run:

```sh
tapflow setup
```

Without an argument, setup prepares iOS. It also includes Android when the Android tools are already installed, and asks **Also set up Android? (adb not found)** when they are missing. To set up one platform only, run `tapflow setup ios` or `tapflow setup android` instead.

When Android is included, the Android SDK tools and packages are installed and their licenses accepted for you. Setup asks before it installs Homebrew, the JDK, an iOS simulator runtime and the network filter, before the Xcode steps that need administrator access, before it requests audio permission, and before it creates Android emulators.

**Install Xcode:** setup cannot install Xcode itself. When prompted, press Enter to open the App Store, install Xcode, then press Enter again to continue. You can also download Xcode from [Apple's developer site](https://developer.apple.com/xcode/).

**Approve macOS permissions:** during the iOS steps, macOS may ask you to allow audio recording, which lets tapflow send the device's sound to the browser. Click **Allow**. It may also ask you to approve the network filter, a system extension that iOS network control needs. If you don't approve it, setup ends with `SETUP INCOMPLETE` and tells you what is missing. Everything else still works, but network control is unavailable.

When setup finishes, run `tapflow doctor` to check your environment. If setup tells you to open a new terminal, do that first. For details on each step, see [Environment setup](/operate/environment-setup).

## 3. Configure tapflow (optional) {#_3-configure-tapflow-optional}

You can skip this step when every teammate is on the same network as this Mac and you trust that network. `tapflow start` then runs with the defaults and no configuration file: no tunnel for access from outside, plain HTTP, and Lean mode off. Lean mode makes each simulator and emulator use less memory, so the Mac holds more of them. Plain HTTP sends sign-ins unencrypted, so on a network you do not fully trust, choose **Smooth** (HTTPS) when `init` asks about streaming performance. It needs a domain you control or an existing certificate (see [Security](/reference/security#lan-first-architecture)).

```sh
tapflow init
```

`tapflow init` asks about a tunnel, streaming performance and Lean mode, and writes the answers to `tapflow.config.json`. It asks about streaming performance (plain HTTP or HTTPS) only when you choose no tunnel, and about Lean mode only on a machine that can run devices. If `tapflow.config.json` already exists, it is kept and nothing is asked. Other settings, such as the port and SMTP, also go in `tapflow.config.json` or in environment variables, and secrets in the data directory's `.env`. See [Configure tapflow](/operate/configure).

`tapflow init` also writes instructions for coding agents, so you can [ask one about your install](/get-started/ask-ai#ask-from-your-install).

## 4. Start the relay and agent {#_4-start-the-relay-agent}

On the same Mac, run:

```sh
tapflow start
```

If you set up Android only, run `tapflow start --platform android` instead: without Xcode the `ios` agent fails, and `start` ends before the `android` agent connects.

It prints the install, config and data paths first, then a banner like the one below once the relay and the agents are ready. The `ios` agent starts first and needs Xcode, and the `android` agent starts too when `adb` is on `PATH`.

```text
  →  Relay started on http://localhost:4000

  ✓  Connecting ios agent…

  ┌─────────────────────────────────────────────┐
  │  ✓  TAPFLOW READY                           │
  └─────────────────────────────────────────────┘
     Relay  : http://localhost:4000
     Open http://localhost:4000 in your browser.
     Press Ctrl+C to stop.
```

Leave this terminal open. `Ctrl+C` stops the relay and the agents together.

If `start` ends with an error banner instead, or prints a line starting with ⚠ that names an agent, run `tapflow doctor` and see [Troubleshooting](/troubleshooting). After a ⚠ line, the relay and the other agent keep running.

::: tip Running the relay on another server
Use `tapflow relay start` and `tapflow agent start`. See [Deployment options](/operate/deployment).
:::

<a id="_1-create-the-admin-account"></a>

## 5. Create the admin account {#_5-create-the-admin-account}

tapflow has no default account. The first account gets the Admin role, and you create it in a browser on this Mac.

1. On this Mac, open `http://localhost:4000` in a browser. If you chose HTTPS in step 3, open `https://localhost:4000` instead: the browser warns because the certificate is for your domain, not `localhost`. On this Mac you can continue past the warning. With no accounts yet, you land on the **Set up tapflow** page (`/setup`).
2. Enter **Admin email**, **Password** (at least 8 characters) and **Confirm password**.
3. Click **Create admin account**. You are taken to the sign-in page.

<a id="_2-sign-in"></a>
<a id="_6-open-the-dashboard"></a>

On the sign-in page, enter the email and password you just created and click **Sign in**. App Center opens.

::: warning The first account can only be created on this Mac
Opened from another computer, the page shows no form and tells you to run `tapflow admin init` on this Mac instead. The setup page appears only while no account exists; every later account comes from an invitation.
:::

::: tip A server without a browser
Run `tapflow admin init` in a terminal; it asks for an email and a password and creates the admin account. The relay must be running first. If `relay.url` is set, add `--relay http://localhost:4000` so the request comes from this machine. It cannot create the account on a relay that serves HTTPS, so on such a server run it before you set up HTTPS. The Docker image has no CLI: set `TAPFLOW_ADMIN_EMAIL` and `TAPFLOW_ADMIN_PASSWORD` on the container instead, and the relay creates the account as it starts. See [Configuration](/reference/configuration#create-the-first-admin-account-in-a-docker-container-tapflow-admin-email).
:::

<a id="_4-add-your-first-app"></a>

## 6. Upload your build {#upload-your-build}

1. In App Center, click **Upload build** at the top right.
2. Click the **File** area to choose your build, or drop the file onto it.
3. Click **Upload**. A **Build uploaded** notice appears and the build is listed in App Center.

tapflow reads the bundle ID, version and build number from the file and adds the build to its app, creating the app if it does not exist yet. For adding an app before its first build, see [App Center](/testing/app-center#upload-a-build). To have CI upload builds instead, see [Upload from CI](/operate/ci-distribution).

<a id="_5-start-a-session"></a>

## 7. Start a QA Session {#start-a-session}

1. On the build you just uploaded, click **Start QA**.
2. On the **Select Mac** page, pick this Mac's card.
3. On the **Select device** page, click a device. An **Available** device boots when you pick it.

Once the device is up, the build installs on its own. The info card beside the device shows **Starting device…**, then **Installing app…**. See [QA Session](/testing/qa-session) for each page in detail.

## 8. Tap the device {#first-tap}

When the install finishes, the **Launch app** button (a play icon) appears in the toolbar. Click it to open your app.

Click the device screen to tap, or click and drag to swipe. To type, click the screen once and start typing. If your app responds to these actions, you're all set. For more controls, see [Device controls](/testing/device-controls).

## 9. Invite a teammate {#invite-a-teammate}

With an invite link, teammates can sign up and test app builds directly in their browser. They need nothing installed, unless your team connects through Tailscale. Then each teammate must also install Tailscale on their computer.

If you chose HTTPS in step 3, set `relay.url` to your domain with its port (for example `wss://tapflow.example.com:4000`, see [Configuration](/reference/configuration)) and restart `tapflow start` before you create the link. The link must use your domain, because the certificate is for the domain and usually does not cover this Mac's LAN address.

1. In the dashboard sidebar, open **Team** under **Settings**. Only Admins see it.
2. Click **Invite member**, then enter **Email** and choose **Role**. The role defaults to **QA**.
3. Click **Generate invite link**. The link appears in the dialog. Check that your teammate can open the address before `/invite` (see below).
4. Send the link from the dialog to your teammate over chat or email. It is valid for 7 days and works once. If tapflow can send email ([SMTP](/reference/configuration#smtp) is set up), the invitation is also emailed, but that link can use a different address (see below).

The part before `/invite` (for example `http://192.168.0.10:4000`) is also the dashboard address your teammate uses from then on. The link in the dialog takes it from the first of these that applies:

1. The tunnel address on the banner's `Public :` line, when you set up a tunnel with `tapflow init`.
2. `relay.url` in the configuration file, unless it is a loopback address such as `localhost`.
3. This Mac's LAN address, when you opened the dashboard on this Mac at `localhost`.
4. Otherwise, the address you opened the dashboard at.

The emailed invitation can use a different address from the dialog's (see [Deployment options](/operate/deployment#internal-access-same-network)). If its link points at `localhost`, your teammate cannot open it, so send them the link from the dialog instead.

A teammate outside your network needs a tunnel to reach the relay; see [External access](/operate/external-access). What each role may do, and managing members, is in [Team, roles & tokens](/operate/team-and-roles).

## Next steps {#next-steps}

- [For teammates](/get-started/teammates): how an invited teammate signs up and tests. Send it along with the link.
- [Manual QA](/testing): pick a build, test it on a device and share what you find.
- [AI Agent QA](/ai-agents): let an AI agent test by driving a device over MCP.
- [Automation QA](/automation): replay saved flows in CI with no AI model.
- [Upload from CI](/operate/ci-distribution): let CI upload builds instead of doing it by hand.
- [Deployment options](/operate/deployment): run the relay on its own host, or add more Macs.
- [Troubleshooting](/troubleshooting): when an install or a connection gets stuck, find the symptom there and compare it with your `tapflow doctor` output.

<!-- Old ids of sections that moved to other pages. Not shown; a visit to one is sent on to its
     data-moved-to (theme/MovedAnchors.vue), and docsMoves checks every target exists. -->
<div class="moved-anchors" hidden>
<a id="moved-sections"></a>
<a id="_3-invite-your-team" data-moved-to="/operate/team-and-roles#_3-invite-your-team"></a>
<a id="_6-share-access-with-your-team" data-moved-to="/get-started/teammates#_6-share-access-with-your-team"></a>
</div>
