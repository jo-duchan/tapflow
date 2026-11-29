---
title: Troubleshooting
description: Find a tapflow problem by its symptom, check the Mac with tapflow doctor, and read the relay's logs. Fixes are grouped by area — install and agents, iOS simulator, Android emulator, builds, streaming, and sign-in.
---

# Troubleshooting

Find the symptom below, or start with `tapflow doctor` on the Mac where it happens.

## Start with `tapflow doctor` {#start-with-doctor}

On the agent Mac, `tapflow doctor` checks Node.js, the port, Xcode and the simulator, the Android SDK and an AVD, and prints what to fix for each failure. Pass `ios` or `android` to check one platform. The checks are listed in the [CLI reference](/reference/cli#tapflow-doctor), and each failure is explained under [`tapflow doctor` failures](/troubleshooting/install-and-agents#tapflow-doctor-failures).

```sh
tapflow doctor
tapflow doctor ios
```

## Find your symptom {#symptoms}

| Symptom | See |
|---|---|
| An agent does not appear in the dashboard, or cannot connect | [Agent cannot connect to the relay](/troubleshooting/install-and-agents#agent-cannot-connect-to-the-relay) |
| `tapflow agent start` says an agent is already running | [It says an agent is already running](/troubleshooting/install-and-agents#agent-already-running) |
| The relay reads a configuration or database you did not expect | [Unexpected configuration or database](/troubleshooting/install-and-agents#the-relay-is-using-a-configuration-or-database-you-did-not-expect) |
| Opening an iOS build fails with `spawn unknown error` | [iOS simulator](/troubleshooting/ios-simulator#spawn-unknown-error) |
| The iOS simulator does not boot | [Service version mismatch](/troubleshooting/ios-simulator#ios-simulator-service-version-mismatch), [cannot be located on disk](/troubleshooting/ios-simulator#simulator-data-missing) |
| The Android stream does not start | [Android emulator](/troubleshooting/android-emulator#stream-does-not-start-or-encoder-crashes) |
| An upload fails with `400` | [Builds & uploads](/troubleshooting/builds#_400-error-on-upload) |
| An APK does not install on an Apple Silicon Mac (`INSTALL_FAILED_NO_MATCHING_ABIS`) | [Builds & uploads](/troubleshooting/builds#install-failed-no-matching-abis-—-apk-not-compatible-with-apple-silicon-emulator) |
| The stream lags, stutters or looks blurry | [Stream & sessions](/troubleshooting/streaming#stream-lag) |
| A session ends by itself | [Session ends automatically](/troubleshooting/streaming#session-ends-automatically) |
| A device will not go offline | [Network control](/testing/network-control#troubleshooting) |
| An invitation or password reset link does not work | [Sign-in & accounts](/troubleshooting/accounts) |
| Everyone was signed out after an upgrade | [Signed out after upgrading](/troubleshooting/accounts#signed-out-after-upgrading) |

## View the relay's logs {#viewing-logs}

On the relay host, inspect its activity with the commands below. The relay does not show its logs to other machines.

```sh
tapflow logs
tapflow logs --lines 200
```

Running under Docker, a CLI outside the container counts as remote; use `docker compose logs` instead.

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
