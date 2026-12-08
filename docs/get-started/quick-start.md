---
title: Quick Start
description: The operator's tutorial. Install tapflow on one Mac, create the admin account, upload the build you already have and tap its screen for the first time. Ends with inviting a teammate and sending them the dashboard address.
---

<a id="first-time-setup"></a>

# Quick Start

Install tapflow on one Mac and tap your own build's screen in the browser. The last step invites a teammate to test the same build. If someone on your team sent you an invite link, go to [For teammates](/get-started/teammates) instead.

::: info Before you begin
- **An Apple silicon (M-series) Mac**: required for iOS simulators, because tapflow's iOS components are built for Apple silicon only. Android emulators also run on an Intel Mac, but tapflow is not tested there. See [Requirements](/operate/requirements) for the macOS and Xcode versions tapflow is tested on.
- **Node.js 22 or later**
- **The Mac's administrator password**: `tapflow setup` asks for your sudo password when it installs Homebrew and the JDK, and while it finishes setting up Xcode.
- **An Apple account (iOS only)**: you sign in with one to download Xcode, from the App Store or from Apple's developer site.
- **A build to test**: a simulator `.app.zip` or `.tar.gz`/`.tgz` for iOS, an `.apk` for Android. A device `.ipa` cannot be uploaded. An APK with native code needs `arm64-v8a` among its ABIs to install on an emulator on an Apple silicon Mac ([details](/troubleshooting/builds#install-failed-no-matching-abis-—-apk-not-compatible-with-apple-silicon-emulator)). If you have no build yet, ask your app's developers for a simulator or emulator build.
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

## 2. Set up the environment {#_2-set-up-the-environment}

On the Mac that will run the simulators and emulators, install what they need in one step. To set up one platform only, run `tapflow setup ios` or `tapflow setup android` instead.

Without an argument, setup prepares iOS, and asks **Also set up Android? (adb not found)** when the Android tools are not installed yet. It asks before installing Homebrew, the JDK, an iOS simulator runtime and the network filter, before the Xcode steps that need sudo, before requesting audio permission, and before creating Android emulators. When adb is already installed, Android is included without the question. Once Android is included, the Android SDK tools and packages are installed without asking, and their licenses are accepted for you.

```sh
tapflow setup
```

Setup cannot install Xcode itself. When it gets there, press Enter to open the App Store, install Xcode, then press Enter again and setup carries on. Xcode is also available from [Apple's developer site](https://developer.apple.com/xcode/). During the iOS steps, macOS may show two prompts:

- **Audio recording permission**: needed to send the device's sound to the browser. Click **Allow**.
- **System extension approval**: the network filter used for iOS network control is a system extension, and macOS asks you to approve it. Without the approval setup ends with `SETUP INCOMPLETE` and names what is left. Everything except network control works without it.

When setup finishes, run `tapflow doctor` to confirm. If setup tells you to open a new terminal, do that first. See [Environment setup](/operate/environment-setup) for what each step does.

## 3. Configure tapflow (optional) {#_3-configure-tapflow-optional}

You can skip this step when every teammate is on the same network as this Mac. `tapflow start` then runs with the defaults and no configuration file: no tunnel for access from outside, plain HTTP, and Lean mode off. Lean mode makes each simulator and emulator use less memory, so the Mac holds more of them. Plain HTTP sends sign-ins unencrypted, so on a network you do not fully trust, choose **Smooth** (HTTPS) when `init` asks about streaming performance. It needs a domain you control or an existing certificate (see [Security](/reference/security#lan-first-architecture)).

```sh
tapflow init
```

`tapflow init` asks about a tunnel, streaming performance and Lean mode, and writes the answers to `tapflow.config.json`. It asks about streaming performance (plain HTTP or HTTPS) only when you choose no tunnel, and about Lean mode only on a machine that can run devices. If `tapflow.config.json` already exists, it is kept and nothing is asked. Other settings, such as the port and SMTP, also go in `tapflow.config.json` or in environment variables, and secrets in the data directory's `.env`. See [Configure tapflow](/operate/configure).

## 4. Start the relay and agent {#_4-start-the-relay-agent}

On the same Mac, run:

```sh
tapflow start
```

It prints the install, config and data paths first, then a banner like the one below once the relay and the agents are ready. The `ios` agent starts first and needs Xcode, and the `android` agent starts too when `adb` is on `PATH`. If you set up Android only, run `tapflow start --platform android`: without Xcode the `ios` agent fails, and `start` ends before the `android` agent connects.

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

Now a click on the device screen is a tap, and a drag is a swipe. To type, click the device screen once and then type. If your app responds, the setup is done. See [Device controls](/testing/device-controls) for everything else you can do.

## 9. Invite a teammate {#invite-a-teammate}

With one invite link, a teammate can sign up and test in their browser. Teammates need only a browser. If your team reaches tapflow through Tailscale, their computers need Tailscale too.

1. In the dashboard sidebar, open **Team** under **Settings**. Only Admins see it.
2. Click **Invite member**, then enter **Email** and choose **Role**. The role defaults to **QA**.
3. Click **Generate invite link**. The link appears in the dialog. Check that your teammate can open the address before `/invite` (see below).
4. Send the link from the dialog to your teammate over chat or email. It is valid for 7 days and works once. If tapflow can send email ([SMTP](/reference/configuration#smtp) is set up), the invitation is also emailed, but that link can use a different address (see below).

The part before `/invite` (for example `http://192.168.0.10:4000`) is also the dashboard address your teammate uses from then on. The link in the dialog takes it from the first of these that applies:

1. The tunnel address on the banner's `Public :` line, when you set up a tunnel with `tapflow init`.
2. `relay.url` in the configuration file, unless it is a loopback address such as `localhost`.
3. This Mac's LAN address, when you opened the dashboard on this Mac at `localhost`.
4. Otherwise, the address you opened the dashboard at.

If you chose HTTPS in step 3, the link must use your domain, because the certificate is for the domain and usually does not cover this Mac's LAN address. Set `relay.url` to the domain with its port (for example `wss://tapflow.example.com:4000`, see [Configuration](/reference/configuration)) and restart `tapflow start` before you click **Generate invite link**.

The emailed invitation can use a different address from the dialog's (see [Deployment options](/operate/deployment#internal-access-same-network)). If its link points at `localhost`, your teammate cannot open it, so send them the link from the dialog instead.

A teammate outside your network needs a tunnel to reach the relay; see [External access](/operate/external-access). What each role may do, and managing members, is in [Team, roles & tokens](/operate/team-and-roles).

## Next steps {#next-steps}

- [For teammates](/get-started/teammates): how an invited teammate signs up and tests. Send it along with the link.
- [Manual QA](/testing): pick a build, test it on a device and share what you find.
- [AI Agent QA](/ai-agents): let an AI agent test by driving a device over MCP.
- [Automation QA](/automation): replay saved flows in CI with no AI model.
- [Upload from CI](/operate/ci-distribution): let CI upload builds instead of doing it by hand.
- [Deployment options](/operate/deployment): run the relay on its own host, or add more Macs.
- [Troubleshooting](/troubleshooting): when an install or a connection gets stuck, find the symptom here, along with your `tapflow doctor` output.

<!-- Old ids of sections that moved to other pages. Not shown; a visit to one is sent on to its
     data-moved-to (theme/MovedAnchors.vue), and docsMoves checks every target exists. -->
<div class="moved-anchors" hidden>
<a id="moved-sections"></a>
<a id="_3-invite-your-team" data-moved-to="/operate/team-and-roles#_3-invite-your-team"></a>
<a id="_6-share-access-with-your-team" data-moved-to="/get-started/teammates#_6-share-access-with-your-team"></a>
</div>
