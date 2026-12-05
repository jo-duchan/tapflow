---
title: Builds & uploads
description: "Why the relay refused an upload and what to change, an iOS build that uploads but does not open, an app that fails to install with INSTALL_FAILED_NO_MATCHING_ABIS, and an APK that shows as Unversioned."
---

# Builds & uploads

Fixes for a build upload the relay refuses, a build that uploads but does not install, and an APK that shows as **Unversioned**. How to upload from CI is in [Upload from CI](/operate/ci-distribution).

## The relay refused the upload {#ios-build-upload-errors}

<a id="_400-error-on-upload"></a>

The relay answers a refused upload with an error message. The dashboard shows it in a notice. In CI, `curl -sSf` fails without printing the response body. To see the message, use `--fail-with-body` (curl 7.76 or later) in place of `-f`, or run the request once without `-f` while you diagnose. Without `-f`, `curl` exits with `0` even when the upload is refused. Find the message below.

| Message | What to do |
|---|---|
| `iOS simulator builds must be in .app.zip or .tar.gz format.` | You uploaded an `.ipa`, which is built for real devices. Build for the simulator with `xcodebuild -sdk iphonesimulator`, then zip the `.app` folder. A simulator build's `.tar.gz` from a cloud build service works too. |
| `Android emulator installs require an .apk.` | You uploaded an `.aab`. Build an `.apk`. |
| `Only .app.zip / .tar.gz (iOS) or .apk (Android) files allowed` | The file name does not end in `.zip`, `.tar.gz`, `.tgz` or `.apk`. |
| `No .app directory found in the archive.` | The `.app` folder must be at the top of the archive: unzipping it must produce `MyApp.app`, not a folder that contains it. |
| `This build contains device-only slices.` | The app has no code a simulator can run, such as a build for older 32-bit devices only. Build with `-sdk iphonesimulator`. |
| `Corrupt or invalid .tar.gz archive.`, or one that starts with `Archive` | The `.tar.gz` is damaged, holds links or paths that leave the archive, or unpacks to more than the relay allows. Create it again from the `.app` folder, without links. If it is too large unpacked, ask the operator about the limit. |
| `File exceeds the upload size limit` | The file is over the limit, 500 MB unless the operator set `TAPFLOW_MAX_BUILD_BYTES`. Upload a smaller build, or ask the operator to raise the limit. |
| `Not enough free disk space for this upload` | The relay host does not have room for this file. Free up space there, for example by deleting old builds. |
| `version_name and build_number are at most 100 characters` | Shorten the values you send in those fields. |
| `Unauthorized` (401) | The token is missing, wrong, expired or revoked. Check that the CI step passes the token. If the token expired, or its owner reset their password ([Tokens stopped working after a password reset](/troubleshooting/accounts#tokens-revoked-by-reset)), create a new API-type token ([Create a token](/operate/ci-distribution#_1-generate-a-token)) and replace the CI secret. |
| `Insufficient scope` (403) | The token is not an API-type token. Create one with the type **API** (scope `view, builds:write`). |
| `Viewers have read-only access` (403) | The token's owner, or the signed-in member, is a Viewer. Uploading needs the QA, Developer or Admin role. |

## An iOS build uploads but does not open {#ios-build-does-not-open}

The relay's upload check catches only builds with no code a simulator can run. The check looks only at the CPU architecture, and a build for current iPhones has the same one as a simulator build (`arm64`), so the check cannot tell the two apart: the build uploads, and opening it on a simulator fails. A relay host without `lipo` (Linux, or Docker) skips this check. If a build uploads but will not open on a simulator, check that it was built with `-sdk iphonesimulator`.

## The app fails to install: `INSTALL_FAILED_NO_MATCHING_ABIS` {#install-failed-no-matching-abis-—-apk-not-compatible-with-apple-silicon-emulator}

When an app fails to install, the device shows **Install failed:** followed by the reason from the emulator or simulator. On Android, `INSTALL_FAILED_NO_MATCHING_ABIS` means the APK's native code is not built for any ABI the emulator supports. An emulator on an Apple Silicon Mac runs an `arm64-v8a` image, so an APK with native code needs `arm64-v8a` among its ABIs (application binary interfaces).

To see which ABIs an APK carries, run `aapt` from the Android build-tools:

```sh
aapt dump badging your-app.apk | grep native-code
```

If there is no `native-code` line, the APK has no native code, and the ABI is not the cause. If the line lists ABIs but not `arm64-v8a`, add `arm64-v8a` to the ABI filters or splits in the app's build and build the APK again.

## An APK shows as Unversioned {#an-apk-upload-shows-as-unversioned-or-merges-into-the-wrong-app}

The relay reads an APK's name, version and package name with `aapt`, from the Android build-tools on the relay host. Without build-tools it cannot read them:

- An upload without `app_id` is stored with no version, as **Unversioned**, in the one app that collects builds whose package name could not be read.
- An upload with `app_id` is refused with `Android build-tools (aapt) not found on the relay host`, so the build cannot be filed under the wrong app.

To check, run `tapflow doctor android` on the relay host and read the `aapt (build-tools)` line. To fix it on a relay that does not run in Docker, install build-tools on the relay host and upload again. On a Mac, `tapflow setup android` installs them with the rest of the Android SDK. With the SDK already there, `sdkmanager` adds only build-tools:

```sh
sdkmanager --sdk_root="$ANDROID_HOME" "build-tools;35.0.0"
```

A relay in Docker has no Android SDK, and build-tools installed on the Docker host do not reach the container, so it cannot read an APK's name, version or package name. There, upload without `app_id`: the build is stored as **Unversioned** in that app. An upload with `app_id` is refused.

If build-tools is installed and an upload with `app_id` is refused with `Could not read the package name from the APK`, either the APK is damaged or the relay cannot run `aapt`. On the relay host, run the `aapt` that the `aapt (build-tools)` line of `tapflow doctor android` names, as `aapt dump badging your-app.apk`. A valid APK prints a `package: name=` line; then the relay could not run that `aapt`, so check that the relay's user can execute it. If it reports an error about the file, build the APK again.
