---
title: Troubleshooting
description: "Find a tapflow problem by what you see and go to its fix: agents and the Mac, devices, builds, the stream and sessions, and sign-in. Also how to check a Mac with tapflow doctor and read the relay's logs."
---

# Troubleshooting

Find what you see below and go to its fix. When nothing below matches, run [`tapflow doctor`](#start-with-doctor) on the machine that runs the devices, and read the [relay's logs](#viewing-logs) on the relay host.

## Find your symptom {#symptoms}

### Agents and the Mac {#symptoms-agents}

| What you see | Where to go |
|---|---|
| The relay stops with `Could not locate the bindings file` after an install or update | [The relay does not start after an install](/troubleshooting/install-and-agents#install-scripts-blocked) |
| The relay stops with `Could not load the database module` | [The relay cannot load its database module](/troubleshooting/install-and-agents#database-module) |
| `tapflow agent start` stops with **AGENT ALREADY RUNNING**, **CLAIM LEFT BY ANOTHER ACCOUNT** or **NO PLATFORM AVAILABLE** | [The agent stops when it starts](/troubleshooting/install-and-agents#agent-connection-issues) |
| An agent does not appear in the dashboard, or prints **CONNECTION FAILED** | [The agent cannot connect to the relay](/troubleshooting/install-and-agents#agent-cannot-connect-to-the-relay) |
| An agent keeps logging `reconnecting in …` | [It connected, then keeps reconnecting](/troubleshooting/install-and-agents#agent-keeps-reconnecting) |
| A `tapflow doctor` line fails | [`tapflow doctor` failures](/troubleshooting/install-and-agents#tapflow-doctor-failures) |
| `tapflow init` says **CONFIG KEPT** | [`tapflow init` says CONFIG KEPT](/troubleshooting/install-and-agents#tapflow-init-says-config-kept) |
| The relay uses a configuration or database you did not expect | [The relay uses a configuration or database you did not expect](/troubleshooting/install-and-agents#the-relay-is-using-a-configuration-or-database-you-did-not-expect) |
| The Mac lost its network while the iOS network extension was being installed or replaced | [The Mac lost its network while the filter was being replaced](/operate/network-extension#network-lost-on-replace) |

### Devices {#symptoms-devices}

| What you see | Where to go |
|---|---|
| Opening an iOS device fails with `spawn unknown error` | [Opening a device fails with `spawn unknown error`](/troubleshooting/ios-simulator#spawn-unknown-error) |
| An iOS simulator does not boot after an Xcode or macOS update | [CoreSimulator service version mismatch](/troubleshooting/ios-simulator#ios-simulator-service-version-mismatch), [The simulator "cannot be located on disk"](/troubleshooting/ios-simulator#simulator-data-missing) |
| Korean input splits into letters on an iOS simulator | [Korean input splits into letters on iOS 17 and earlier](/troubleshooting/ios-simulator#ios-17-and-earlier-—-korean-text-splits-into-individual-characters) |
| An Android emulator's stream does not start or stops | [The stream does not start or stops](/troubleshooting/android-emulator#stream-does-not-start-or-encoder-crashes) |
| An Android emulator's colors look less saturated than in its own window | [Colors look less saturated than in the emulator window](/troubleshooting/android-emulator#colors-look-different-from-the-emulator-less-saturated) |
| An emulator slows down when nobody is at the Mac | [The emulator slows down when nobody is at the Mac](/troubleshooting/android-emulator#emulator-is-slow-when-the-mac-is-unattended) |
| A device will not go offline | [Network Control troubleshooting](/testing/network-control#troubleshooting) |

### Builds {#symptoms-builds}

| What you see | Where to go |
|---|---|
| The relay refuses an upload | [The relay refused the upload](/troubleshooting/builds#ios-build-upload-errors) |
| An iOS build uploads but does not open on a simulator | [An iOS build uploads but does not open](/troubleshooting/builds#ios-build-does-not-open) |
| An Android build shows **Install failed: INSTALL_FAILED_NO_MATCHING_ABIS** | [The app fails to install](/troubleshooting/builds#install-failed-no-matching-abis-—-apk-not-compatible-with-apple-silicon-emulator) |
| An APK shows as **Unversioned** | [An APK shows as Unversioned](/troubleshooting/builds#an-apk-upload-shows-as-unversioned-or-merges-into-the-wrong-app) |

### Stream and sessions {#symptoms-stream}

| What you see | Where to go |
|---|---|
| The stream lags or stutters | [The stream lags or stutters](/troubleshooting/streaming#stream-lag) |
| The stream looks blurry | [The stream looks blurry](/troubleshooting/streaming#blurry-or-low-resolution-stream-on-lan) |
| A device shuts down by itself, or a notice says the session ended or cannot start | [A session ends by itself or does not start](/troubleshooting/streaming#session-issues) |

### Sign-in and tokens {#symptoms-sign-in}

| What you see | Where to go |
|---|---|
| `tapflow admin init` says **Already initialized** | [`tapflow admin init` says Already initialized](/troubleshooting/accounts#tapflow-admin-init-fails-already-initialized) |
| Sign-in fails with **Invalid email or password** | [Sign-in fails](/troubleshooting/accounts#sign-in-fails) |
| An invitation link says **Invitation expired** | [An invitation link has expired](/troubleshooting/accounts#invitation-link-expired) |
| A password reset link says **Link expired** | [A password reset link has expired](/troubleshooting/accounts#password-reset-link-expired) |
| An invitation says the email is already a member | [The invitation says the email is already a member](/troubleshooting/accounts#invite-already-a-member) |
| Everyone was signed out after an upgrade | [Everyone was signed out after upgrading](/troubleshooting/accounts#signed-out-after-upgrading) |
| Tokens stopped working after a password reset | [Tokens stopped working after a password reset](/troubleshooting/accounts#tokens-revoked-by-reset) |
| The relay's log warns that accounts differ only in letter case | [Two accounts differ only in letter case](/troubleshooting/accounts#accounts-differ-in-case) |

## Start with `tapflow doctor` {#start-with-doctor}

`tapflow doctor` checks what a machine needs to run devices, for each platform, and prints what to do for each line that fails or warns. Add `ios` or `android` to check one platform.

```sh
tapflow doctor
tapflow doctor ios
```

Some lines need more than the printed hint, such as `Port 4000` on a Mac that also runs the relay ([`tapflow doctor` failures](/troubleshooting/install-and-agents#tapflow-doctor-failures)). Every check is listed in the [CLI reference](/reference/cli#tapflow-doctor).

## Read the relay's logs {#viewing-logs}

`tapflow logs` reads the relay's recent activity log, and only on the relay host. There, it prints the latest 100 lines, and `--lines` sets how many, up to 500. It is not the relay's full output: warnings printed at start, for example, are only in the output of the terminal, service manager or container that runs the relay.

```sh
tapflow logs
tapflow logs --lines 200
```

When the relay runs in Docker, run `docker compose logs relay` on the Docker host instead.

<!-- Old ids of sections that moved to other pages. Not shown; a visit to one is sent on to its
     data-moved-to (theme/MovedAnchors.vue), and docsMoves checks every target exists. -->
<div class="moved-anchors" hidden>
<a id="moved-sections"></a>
<a id="agent-connection-issues" data-moved-to="/troubleshooting/install-and-agents#agent-connection-issues"></a>
<a id="agent-already-running" data-moved-to="/troubleshooting/install-and-agents#agent-already-running"></a>
<a id="agent-cannot-connect-to-the-relay" data-moved-to="/troubleshooting/install-and-agents#agent-cannot-connect-to-the-relay"></a>
<a id="tapflow-doctor-failures" data-moved-to="/troubleshooting/install-and-agents#tapflow-doctor-failures"></a>
<a id="all-ios-checks-fail" data-moved-to="/troubleshooting/install-and-agents#all-ios-checks-fail"></a>
<a id="xcode-not-found-—-xcode-is-not-installed" data-moved-to="/troubleshooting/install-and-agents#xcode-not-found-—-xcode-is-not-installed"></a>
<a id="xcode-not-found-—-xcode-is-installed-but-xcode-select-is-not-configured" data-moved-to="/troubleshooting/install-and-agents#xcode-not-found-—-xcode-is-installed-but-xcode-select-is-not-configured"></a>
<a id="no-simulator-is-running" data-moved-to="/troubleshooting/install-and-agents#no-simulator-is-running"></a>
<a id="adb-not-found" data-moved-to="/troubleshooting/install-and-agents#adb-not-found"></a>
<a id="tapflow-init-says-config-kept" data-moved-to="/troubleshooting/install-and-agents#tapflow-init-says-config-kept"></a>
<a id="the-relay-is-using-a-configuration-or-database-you-did-not-expect" data-moved-to="/troubleshooting/install-and-agents#the-relay-is-using-a-configuration-or-database-you-did-not-expect"></a>
<a id="spawn-unknown-error" data-moved-to="/troubleshooting/ios-simulator#spawn-unknown-error"></a>
<a id="ios-simulator-service-version-mismatch" data-moved-to="/troubleshooting/ios-simulator#ios-simulator-service-version-mismatch"></a>
<a id="simulator-data-missing" data-moved-to="/troubleshooting/ios-simulator#simulator-data-missing"></a>
<a id="ios-17-and-earlier-—-korean-text-splits-into-individual-characters" data-moved-to="/troubleshooting/ios-simulator#ios-17-and-earlier-—-korean-text-splits-into-individual-characters"></a>
<a id="ios-build-upload-errors" data-moved-to="/troubleshooting/builds#ios-build-upload-errors"></a>
<a id="_400-error-on-upload" data-moved-to="/troubleshooting/builds#_400-error-on-upload"></a>
<a id="install-failed-no-matching-abis-—-apk-not-compatible-with-apple-silicon-emulator" data-moved-to="/troubleshooting/builds#install-failed-no-matching-abis-—-apk-not-compatible-with-apple-silicon-emulator"></a>
<a id="an-apk-upload-shows-as-unversioned-or-merges-into-the-wrong-app" data-moved-to="/troubleshooting/builds#an-apk-upload-shows-as-unversioned-or-merges-into-the-wrong-app"></a>
<a id="android-emulator-issues" data-moved-to="/troubleshooting/android-emulator"></a>
<a id="stream-does-not-start-or-encoder-crashes" data-moved-to="/troubleshooting/android-emulator#stream-does-not-start-or-encoder-crashes"></a>
<a id="colors-look-different-from-the-emulator-less-saturated" data-moved-to="/troubleshooting/android-emulator#colors-look-different-from-the-emulator-less-saturated"></a>
<a id="emulator-is-slow-when-the-mac-is-unattended" data-moved-to="/troubleshooting/android-emulator#emulator-is-slow-when-the-mac-is-unattended"></a>
<a id="network-not-set-up" data-moved-to="/operate/network-extension#network-not-set-up"></a>
<a id="_1-install-it" data-moved-to="/operate/network-extension#_1-install-it"></a>
<a id="_2-approve-it" data-moved-to="/operate/network-extension#_2-approve-it"></a>
<a id="_3-when-a-restart-is-needed" data-moved-to="/operate/network-extension#_3-when-a-restart-is-needed"></a>
<a id="checking-what-the-mac-has" data-moved-to="/operate/network-extension#checking-what-the-mac-has"></a>
<a id="if-it-still-does-not-work" data-moved-to="/operate/network-extension#if-it-still-does-not-work"></a>
<a id="network-lost-on-replace" data-moved-to="/operate/network-extension#network-lost-on-replace"></a>
<a id="network-stopped" data-moved-to="/operate/network-extension#network-stopped"></a>
<a id="session-issues" data-moved-to="/troubleshooting/streaming#session-issues"></a>
<a id="session-ends-automatically" data-moved-to="/troubleshooting/streaming#session-ends-automatically"></a>
<a id="stream-lag" data-moved-to="/troubleshooting/streaming#stream-lag"></a>
<a id="prefer-a-wired-lan" data-moved-to="/troubleshooting/streaming#prefer-a-wired-lan"></a>
<a id="periodic-hitching-every-0-5s-on-wi-fi-awdl" data-moved-to="/troubleshooting/streaming#periodic-hitching-every-0-5s-on-wi-fi-awdl"></a>
<a id="host-cpu-ram-pressure" data-moved-to="/troubleshooting/streaming#host-cpu-ram-pressure"></a>
<a id="display-sleep" data-moved-to="/troubleshooting/streaming#display-sleep"></a>
<a id="blurry-or-low-resolution-stream-on-lan" data-moved-to="/troubleshooting/streaming#blurry-or-low-resolution-stream-on-lan"></a>
<a id="auth-issues" data-moved-to="/troubleshooting/accounts"></a>
<a id="tapflow-admin-init-fails-already-initialized" data-moved-to="/troubleshooting/accounts#tapflow-admin-init-fails-already-initialized"></a>
<a id="invitation-link-expired" data-moved-to="/troubleshooting/accounts#invitation-link-expired"></a>
<a id="password-reset-link-expired" data-moved-to="/troubleshooting/accounts#password-reset-link-expired"></a>
</div>
